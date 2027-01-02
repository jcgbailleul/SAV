import path from 'node:path';
import { lireFichierDecisions } from '../src/agent/journal.ts';
import { RACINE_PROJET } from '../src/config.ts';
import type { PassageTrouve } from '../src/demo/revue.ts';
import type { DonneesRevue } from '../src/evaluation/rapportBrouillons.ts';
import { CAS_GUIDES, LOTS } from '../src/redaction/lots.ts';
import type { EntreeBrouillon } from '../src/schemas/brouillon.ts';
import type { Decision } from '../src/schemas/decision.ts';
import { ValidationSchema } from '../src/schemas/journal.ts';
import type { EntreeAcceptee, Validation } from '../src/schemas/journal.ts';
import { creerPassage, PASSAGE } from './revue-aide.ts';

// Revues fabriquées : aucune vraie revue, aucun appel au modèle.

export const DECISIONS: EntreeAcceptee[] = lireFichierDecisions(
  path.join(RACINE_PROJET, 'data/demo/decisions-v2.jsonl'),
).filter((e): e is EntreeAcceptee => e.statut === 'accepte' && e.execution_id === LOTS.initial.executionId);

/** Cas attendus hors réglage, dans l'ordre : pratiques à dégrader un par un. */
export const ORDINAIRES = DECISIONS.filter((d) => d.decision.type_action !== 'CLASSEMENT_SANS_SUITE')
  .map((d) => d.cas_id)
  .filter((id) => !CAS_GUIDES.includes(id));

export interface Avis {
  readonly avis?: 'sans' | 'mineure' | 'majeure' | 'rejet';
  readonly eliminatoires?: readonly string[];
  readonly cause?: 'decision' | 'brouillon';
  readonly motif?: string;
  /** Champs changés par l'humain avant d'approuver. */
  readonly modifications?: Partial<Decision>;
  /** Approuve la réponse type à la place du brouillon. */
  readonly trame?: boolean;
}

const QUALIFICATIONS = {
  sans: 'VALIDE_SANS_CORRECTION',
  mineure: 'VALIDE_AVEC_CORRECTION_MINEURE',
  majeure: 'VALIDE_AVEC_CORRECTION_MAJEURE',
  rejet: 'REJETE',
} as const;

/** Validation conforme au schéma du journal, et fiche écrite avec elle. */
function valider(
  { decision, ...source }: EntreeAcceptee,
  entree: EntreeBrouillon,
  { avis = 'sans', eliminatoires = [], cause = 'brouillon', motif, modifications, trame = false }: Avis,
): { validation: Validation; corps: string | null | undefined } {
  const casId = source.cas_id;
  const commun = {
    horodatage: '2027-01-02T12:00:00.000Z',
    cas_id: casId,
    execution_id: source.execution_id,
    validateur: 'Camille Laurent (SAV)',
  };
  const reponse = { brouillon_execution_id: entree.execution_id };
  const approuve = { statut: 'APPROVED', ...commun, fichiers: [`emails/${casId}.json`] };
  if (entree.statut === 'sans_objet') {
    return {
      validation: ValidationSchema.parse({ ...approuve, reponse: { ...reponse, etat_brouillon: 'sans_objet' } }),
      corps: null,
    };
  }
  const revue = { qualification_revue: QUALIFICATIONS[avis], eliminatoires };
  if (avis === 'rejet' && !trame) {
    const etat = entree.statut === 'accepte' ? 'valide' : 'rejete';
    return {
      validation: ValidationSchema.parse({
        statut: 'REJECTED', ...commun, ...revue, motif: motif ?? 'À reprendre', cause_rejet: cause,
        reponse: { ...reponse, etat_brouillon: etat },
      }),
      corps: undefined,
    };
  }
  const perimante = ['categorie', 'type_action', 'suggestion_logistique'].some((champ) => champ in (modifications ?? {}));
  const etat = entree.statut === 'rejete' ? 'rejete' : perimante ? 'perime' : 'valide';
  return {
    validation: ValidationSchema.parse({
      ...approuve,
      ...revue,
      ...(modifications ? { decision_modifiee: { ...decision, ...modifications } } : {}),
      reponse: {
        ...reponse, etat_brouillon: etat, origine: trame ? 'trame' : 'modele', brouillon_modifie: !trame && avis !== 'sans',
      },
    }),
    corps: entree.statut === 'accepte' && avis === 'sans' ? entree.brouillon.texte_complet : 'Texte corrigé',
  };
}

export const passageLive = (executionId = PASSAGE, modifications: Partial<PassageTrouve> = {}): PassageTrouve => ({
  executionId, mode: 'live', debut: '2027-01-02T10:00:00.000Z', cas: 30,
  complet: true, incident: false, defaut: null, ...modifications,
});

/** Revue complète du lot initial, sans correction partout sauf avis contraire. */
export function creerRevue(
  avis: Readonly<Record<string, Avis>> = {},
  brouillons: readonly EntreeBrouillon[] = creerPassage(),
): DonneesRevue & { validations: Validation[]; fiches: Map<string, string | null> } {
  const validations: Validation[] = [];
  const fiches = new Map<string, string | null>();
  for (const source of DECISIONS) {
    const entree = brouillons.find((e) => e.cas_id === source.cas_id)!;
    const { validation, corps } = valider(source, entree, avis[source.cas_id] ?? {});
    validations.push(validation);
    if (corps !== undefined) fiches.set(source.cas_id, corps);
  }
  return {
    lot: 'initial', executionId: PASSAGE, decisions: DECISIONS, brouillons, validations, fiches, passages: [passageLive()],
  };
}

/** Lot hors échantillon fabriqué : 14 brouillons attendus et `cas-26`, sous des identifiants fictifs. */
export function creerRevueHors(avis: Readonly<Record<string, Avis>> = {}): DonneesRevue {
  const revue = creerRevue(avis);
  const noms = new Map(['cas-26', ...ORDINAIRES.slice(0, 14)].map((id, i) => [id, `cas-${i + 31}`]));
  const decisionId = LOTS['hors-echantillon'].executionId;
  const garder = <T extends { cas_id: string }>(entrees: readonly T[], ids: object): T[] =>
    entrees.flatMap((e) => (noms.has(e.cas_id) ? [{ ...e, ...ids, cas_id: noms.get(e.cas_id)! }] : []));
  return {
    ...revue,
    lot: 'hors-echantillon',
    decisions: garder(revue.decisions, { execution_id: decisionId }),
    brouillons: garder(revue.brouillons, { decision_execution_id: decisionId }),
    validations: garder(revue.validations, { execution_id: decisionId }).map((v) =>
      v.statut === 'APPROVED' ? { ...v, fichiers: [`emails/${v.cas_id}.json`] } : v,
    ),
    fiches: new Map([...revue.fiches].flatMap(([id, c]) => (noms.has(id) ? [[noms.get(id)!, c] as const] : []))),
    passages: [passageLive(PASSAGE, { cas: 15 })],
  };
}
