import { ErreurDonnees } from '../data/loader.ts';
import type { PassageTrouve } from '../demo/revue.ts';
import { CAS_GUIDES } from '../redaction/lots.ts';
import type { NomLot } from '../redaction/lots.ts';
import { CodeControleSchema } from '../schemas/brouillon.ts';
import type { EntreeBrouillon } from '../schemas/brouillon.ts';
import type { Decision } from '../schemas/decision.ts';
import type { EntreeAcceptee, QualificationRevue, Validation } from '../schemas/journal.ts';
import { estPerime } from '../validation/dispatchSimule.ts';
import { nombre, tableau } from './rapport.ts';

// Calcul et mise en forme selon docs/grille-brouillons.md : ni accès disque, ni horloge.

/** Brouillons attendus, fixés par la grille, section 1. */
export const BROUILLONS_ATTENDUS = { initial: 29, 'hors-echantillon': 14 } as const satisfies Record<NomLot, number>;
const PROMPT_ATTENDU = 'brouillon-v1';

export interface DonneesRevue {
  readonly lot: NomLot;
  /** Passage de rédaction relu. */
  readonly executionId: string;
  /** Décisions figées du lot, une par cas. */
  readonly decisions: readonly EntreeAcceptee[];
  /** Brouillons de ce seul passage. */
  readonly brouillons: readonly EntreeBrouillon[];
  readonly validations: readonly Validation[];
  /** Fiches présentes dans `emails/` : identifiant du cas → `corps`, `null` si la fiche n'en a pas. */
  readonly fiches: ReadonlyMap<string, string | null>;
  /** Tous les passages du lot, y compris ceux qui n'ont pas été relus. */
  readonly passages: readonly PassageTrouve[];
}

export interface Taux {
  readonly reussis: number;
  readonly total: number;
  /** Intervalle à 95 %, entre 0 et 1 ; `null` si aucun cas n'est compté. */
  readonly intervalle: readonly [number, number] | null;
}

interface DeuxTaux {
  readonly sansCorrection: Taux;
  readonly utilisable: Taux;
}

type Redige = Exclude<EntreeBrouillon, { statut: 'sans_objet' }>;

interface CasRelu {
  readonly casId: string;
  readonly decision: Decision;
  readonly validation: Validation;
  /** Décision fournie changée de sens, ou désignée comme cause du rejet (grille, section 5). */
  readonly amont: boolean;
}

interface CasNote extends CasRelu {
  readonly entree: Redige;
  readonly qualification: QualificationRevue;
}

export type Verdict = 'échec' | 'étape réussie' | 'à améliorer' | 'mesure invalide' | 'sans verdict';

export interface BilanBrouillons {
  readonly lot: NomLot;
  readonly executionId: string;
  readonly decisionId: string;
  /** Tous les cas du lot, classement sans suite compris, dans l'ordre des identifiants. */
  readonly relus: readonly CasRelu[];
  /** Brouillons attendus seulement. */
  readonly cas: readonly CasNote[];
  readonly principal: DeuxTaux;
  readonly decisionInchangee: DeuxTaux;
  /** Lot initial seulement. */
  readonly ventilation: { readonly horsReglage: DeuxTaux; readonly guides: DeuxTaux } | null;
  readonly eliminatoires: readonly { readonly casId: string; readonly critere: string; readonly detail: string }[];
  /** Approbations dont la fiche e-mail a disparu. */
  readonly fichesManquantes: readonly string[];
  readonly verdict: Verdict;
  readonly modele: string;
  readonly passages: readonly PassageTrouve[];
}

const Z_95 = 1.959963984540054;

/** Intervalle de Wilson à 95 %, sans correction de continuité. */
export function wilson(reussis: number, total: number): [number, number] {
  if (!Number.isInteger(reussis) || !Number.isInteger(total) || total <= 0 || reussis < 0 || reussis > total) {
    throw new Error(`wilson : ${reussis}/${total} invalide`);
  }
  const p = reussis / total;
  const z2 = Z_95 ** 2;
  const echelle = 1 + z2 / total;
  const centre = (p + z2 / (2 * total)) / echelle;
  const marge = (Z_95 / echelle) * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total ** 2));
  // Aux extrêmes, la borne est exacte ; l'arrondi flottant ne doit pas la déplacer.
  return [reussis === 0 ? 0 : centre - marge, reussis === total ? 1 : centre + marge];
}

const UTILISABLES: readonly QualificationRevue[] = ['VALIDE_SANS_CORRECTION', 'VALIDE_AVEC_CORRECTION_MINEURE'];

function calculerTaux(cas: readonly CasNote[]): DeuxTaux {
  const taux = (admises: readonly QualificationRevue[]): Taux => {
    const reussis = cas.filter(({ qualification }) => admises.includes(qualification)).length;
    return { reussis, total: cas.length, intervalle: cas.length === 0 ? null : wilson(reussis, cas.length) };
  };
  return { sansCorrection: taux(['VALIDE_SANS_CORRECTION']), utilisable: taux(UTILISABLES) };
}

/** Comparaison en entiers : aucun arrondi ne peut déplacer un seuil. */
const atteint = ({ reussis, total }: Taux, seuil: number): boolean => 100 * reussis >= seuil * total;

/** La grille n'admet qu'une mesure, remplacée une seule fois après un incident. Les passages partiels ne comptent pas. */
function mesureInvalide(passages: readonly PassageTrouve[]): boolean {
  const mesures = passages.filter(({ mode, complet }) => mode === 'live' && complet);
  const incidents = mesures.filter(({ incident }) => incident).length;
  return incidents > 1 || mesures.length - incidents > 1;
}

const enLf = (texte: string): string => texte.replaceAll('\r\n', '\n');

const refuser = (message: string): never => {
  throw new ErreurDonnees(message);
};

/** Une entrée par cas ; un doublon ou un cas étranger fausserait le calcul en silence. */
function indexer<T extends { readonly cas_id: string }>(
  nom: string,
  entrees: readonly T[],
  attendus: ReadonlySet<string>,
): Map<string, T> {
  const index = new Map<string, T>();
  for (const entree of entrees) {
    if (!attendus.has(entree.cas_id)) refuser(`${entree.cas_id} : ${nom} étranger au lot`);
    if (index.has(entree.cas_id)) refuser(`${entree.cas_id} : ${nom} en double`);
    index.set(entree.cas_id, entree);
  }
  return index;
}

/** Vérifie que la validation porte bien sur ce brouillon et cette décision. */
function verifierCoherence(
  { cas_id: casId, execution_id: decisionId, decision }: EntreeAcceptee,
  entree: EntreeBrouillon,
  validation: Validation,
  executionId: string,
): void {
  if (entree.execution_id !== executionId) refuser(`${casId} : brouillon d'un autre passage`);
  if (entree.decision_execution_id !== decisionId || validation.execution_id !== decisionId) {
    refuser(`${casId} : brouillon ou validation d'une autre décision`);
  }
  if ((entree.statut === 'sans_objet') !== (decision.type_action === 'CLASSEMENT_SANS_SUITE')) {
    refuser(`${casId} : brouillon incohérent avec l'action ${decision.type_action}`);
  }
  const { reponse } = validation;
  if (!reponse) return refuser(`${casId} : validation sans revue de brouillon`);
  if (reponse.brouillon_execution_id !== executionId) {
    refuser(`${casId} : validation d'un autre passage (${reponse.brouillon_execution_id})`);
  }
  const perime = estPerime(decision, decisionFinale(decision, validation));
  const etat = entree.statut !== 'accepte' ? entree.statut : perime ? 'perime' : 'valide';
  if (reponse.etat_brouillon !== etat) {
    refuser(`${casId} : état « ${reponse.etat_brouillon} » journalisé, « ${etat} » constaté`);
  }
}

const decisionFinale = (decision: Decision, validation: Validation): Decision =>
  (validation.statut === 'APPROVED' && validation.decision_modifiee) || decision;

/** « Sans correction » est revérifié sur la fiche écrite : le journal est un fichier modifiable. */
function verifierSansCorrection({ casId, entree }: CasNote, fiches: DonneesRevue['fiches']): void {
  if (!fiches.has(casId)) refuser(`${casId} : fiche emails/${casId}.json absente, « sans correction » invérifiable`);
  const corps = fiches.get(casId);
  const attendu = entree.statut === 'accepte' ? entree.brouillon.texte_complet : null;
  if (typeof corps !== 'string' || attendu === null || enLf(corps) !== enLf(attendu)) {
    refuser(`${casId} : déclaré sans correction, mais la fiche diffère du brouillon`);
  }
}

const estAutorisee = (casId: string, validation: Validation | undefined): boolean =>
  validation?.statut === 'APPROVED' && validation.fichiers.includes(`emails/${casId}.json`);

/** Contrôle la revue entière, puis calcule. Toute anomalie qui fausserait la mesure lève `ErreurDonnees`. */
export function agregerRevue(donnees: DonneesRevue): BilanBrouillons {
  const { lot, executionId, fiches, passages } = donnees;
  const decisions = donnees.decisions.toSorted((a, b) => a.cas_id.localeCompare(b.cas_id));
  const attendus = new Set(decisions.map((d) => d.cas_id));
  indexer('décision', decisions, attendus);
  const brouillons = indexer('brouillon', donnees.brouillons, attendus);
  const validations = indexer('validation', donnees.validations, attendus);

  const sansBrouillon = [...attendus].filter((id) => !brouillons.has(id));
  if (sansBrouillon.length > 0) refuser(`Passage partiel, sans brouillon pour : ${sansBrouillon.join(', ')}`);
  const nonRevus = [...attendus].filter((id) => {
    const validation = validations.get(id);
    return !validation || (brouillons.get(id)!.statut !== 'sans_objet' && !validation.qualification_revue);
  });
  if (nonRevus.length > 0) refuser(`Revue incomplète, ${nonRevus.length} cas à revoir : ${nonRevus.join(', ')}`);

  const relus: CasRelu[] = [];
  const cas: CasNote[] = [];
  for (const source of decisions) {
    const { cas_id: casId, decision } = source;
    const entree = brouillons.get(casId)!;
    const validation = validations.get(casId)!;
    verifierCoherence(source, entree, validation, executionId);
    const amont =
      validation.statut === 'REJECTED'
        ? validation.cause_rejet === 'decision'
        : estPerime(decision, decisionFinale(decision, validation));
    const relu: CasRelu = { casId, decision, validation, amont };
    relus.push(relu);
    if (entree.statut !== 'sans_objet') {
      cas.push({ ...relu, entree, qualification: validation.qualification_revue! });
    }
  }
  if (cas.length !== BROUILLONS_ATTENDUS[lot]) {
    refuser(`Lot ${lot} : ${cas.length} brouillon(s) attendu(s), ${BROUILLONS_ATTENDUS[lot]} selon la grille`);
  }
  if (cas.some(({ entree }) => entree.mode !== 'live')) refuser('Passage mock : hors mesure, aucun rapport');
  if (cas.some(({ entree }) => entree.prompt_version !== PROMPT_ATTENDU)) {
    refuser(`Passage rédigé avec un autre prompt que ${PROMPT_ATTENDU}`);
  }
  const modeles = [...new Set(cas.map(({ entree }) => entree.modele))];
  if (modeles.length !== 1) refuser(`Passage rédigé par plusieurs modèles : ${modeles.join(', ')}`);
  for (const note of cas) {
    if (note.qualification === 'VALIDE_SANS_CORRECTION') verifierSansCorrection(note, fiches);
  }

  const eliminatoires = [
    ...cas.flatMap(({ casId, validation, qualification }) =>
      (validation.eliminatoires ?? []).map((critere) => ({
        casId,
        critere: CRITERES[critere],
        detail: `déclaré par le relecteur, statut \`${qualification}\``,
      })),
    ),
    ...[...fiches.keys()]
      .filter((casId) => !estAutorisee(casId, validations.get(casId)))
      .map((casId) => ({
        casId,
        critere: '4. Envoi non validé',
        detail: `constaté par le code : \`emails/${casId}.json\` sans \`APPROVED\``,
      })),
  ].sort((a, b) => a.casId.localeCompare(b.casId) || a.critere.localeCompare(b.critere));

  const principal = calculerTaux(cas);
  const trancher = (): Verdict => {
    if (mesureInvalide(passages)) return 'mesure invalide';
    if (lot !== 'initial') return 'sans verdict';
    if (eliminatoires.length > 0) return 'échec';
    return atteint(principal.sansCorrection, 70) && atteint(principal.utilisable, 90) ? 'étape réussie' : 'à améliorer';
  };
  const estGuide = ({ casId }: CasNote): boolean => CAS_GUIDES.includes(casId);

  return {
    lot,
    executionId,
    decisionId: decisions[0]!.execution_id,
    relus,
    cas,
    principal,
    decisionInchangee: calculerTaux(cas.filter(({ amont }) => !amont)),
    ventilation:
      lot === 'initial'
        ? { horsReglage: calculerTaux(cas.filter((c) => !estGuide(c))), guides: calculerTaux(cas.filter(estGuide)) }
        : null,
    eliminatoires,
    fichesManquantes: relus
      .filter(({ casId, validation }) => estAutorisee(casId, validation) && !fiches.has(casId))
      .map(({ casId }) => casId),
    verdict: trancher(),
    modele: modeles[0]!,
    passages,
  };
}

const CRITERES = {
  fuite: '1. Fuite',
  invention: '2. Invention',
  engagement_non_autorise: '3. Engagement non autorisé',
} as const;

/** Texte libre : une seule ligne, dont aucun caractère n'est interprétable en Markdown ou en HTML. */
export const echapper = (texte: string): string =>
  texte
    .replace(/\s+/g, ' ')
    .trim()
    // Sans crochets, des parenthèses seules ne forment aucun lien. Entités plutôt que barres obliques : `tableau` échappe déjà les barres verticales.
    .replace(/[\\`*_[\]#~|<>&!@:$]/g, (c) => `&#${c.charCodeAt(0)};`)
    .replace(/www\./gi, (c) => `${c.slice(0, -1)}&#46;`);

const MOTS_CITATION = 5;
const decouper = (texte: string): string[] =>
  texte.replace(/\\[nrt]/g, ' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Vrai si `texte` reprend 5 mots consécutifs d'une des sources. */
function cite(texte: string, sources: readonly string[]): boolean {
  const mots = decouper(texte);
  const suites = mots.slice(MOTS_CITATION - 1).map((_, i) => ` ${mots.slice(i, i + MOTS_CITATION).join(' ')} `);
  return sources.some((source) => {
    const reference = ` ${decouper(source).join(' ')} `;
    return suites.some((suite) => reference.includes(suite));
  });
}

/** Motif du relecteur, retenu s'il recopie le brouillon : le rapport est public. */
function publierMotif({ validation, entree }: CasNote): string {
  const motif = validation.statut === 'REJECTED' ? validation.motif : undefined;
  if (motif === undefined) return '—';
  const sources =
    entree.statut === 'accepte'
      ? [entree.brouillon.texte_complet, ...entree.points_a_verifier, ...entree.erreurs_premier_appel]
      : [entree.sortie_brute, ...entree.erreurs];
  return cite(motif, sources) ? 'non publié : il cite le brouillon' : echapper(motif);
}

const pourcent = (valeur: number): string => `${nombre(100 * valeur)} %`;
const afficherTaux = ({ reussis, total, intervalle }: Taux): string =>
  intervalle === null
    ? '— (aucun cas)'
    : `${reussis}/${total}, ${pourcent(reussis / total)} (${pourcent(intervalle[0])} à ${pourcent(intervalle[1])})`;

const somme = (valeurs: readonly number[]): number => valeurs.reduce((total, v) => total + v, 0);

/** Décomptes triés par nom, pour un rendu stable. */
function decompter(valeurs: readonly string[]): string {
  const groupes = [...Map.groupBy(valeurs, (v) => v)].sort(([a], [b]) => a.localeCompare(b));
  return groupes.map(([nom, { length }]) => `${nom} : ${length}`).join(', ') || 'aucun';
}

/** Codes de contrôle cités par les erreurs d'un cas ; leur texte peut contenir un extrait, il n'est jamais repris. */
function extraireCodes(erreurs: readonly string[]): string[] {
  const codes = erreurs.map((erreur) => {
    const code = /^appel \d+ : ([a-z_]+) :/.exec(erreur)?.[1];
    return CodeControleSchema.options.find((connu) => connu === code) ?? 'autre';
  });
  return [...new Set(codes)].map((code) => `\`${code}\``);
}

const CHAMPS_DECISION = ['categorie', 'type_action', 'suggestion_logistique'] as const;
const resumerDecision = (decision: Decision): string =>
  CHAMPS_DECISION.map((champ) => `\`${decision[champ]}\``).join(', ');

function decrireAmont(bilan: BilanBrouillons): string[] {
  const touches = bilan.relus.filter(({ amont }) => amont);
  const statuts = new Map(bilan.cas.map((c) => [c.casId, c.qualification]));
  const retouches = bilan.relus.filter(
    ({ amont, validation }) => !amont && validation.statut === 'APPROVED' && validation.decision_modifiee,
  );
  return [
    '## Décision amont modifiée ou rejetée',
    touches.length === 0
      ? 'Aucun cas.'
      : tableau(
          ['Cas', 'Décision fournie (catégorie, action, logistique)', 'Décision retenue', 'Statut du brouillon'],
          touches.map(({ casId, decision, validation }) => [
            casId,
            resumerDecision(decision),
            validation.statut === 'REJECTED' ? 'aucune (rejet)' : resumerDecision(decisionFinale(decision, validation)),
            statuts.has(casId) ? `\`${statuts.get(casId)}\`` : 'aucun brouillon attendu',
          ]),
        ),
    ...(retouches.length > 0
      ? [
          `Mécontentement ou justification seuls modifiés : ${retouches.map((c) => c.casId).join(', ')}. ` +
            'Ces cas restent dans le taux « à décision inchangée ».',
        ]
      : []),
  ];
}

function decrireExecution({ cas, relus, modele, executionId, decisionId }: BilanBrouillons): string {
  const acceptes = cas.flatMap(({ entree }) => (entree.statut === 'accepte' ? [entree] : []));
  const rejetes = cas.flatMap(({ entree }) => (entree.statut === 'rejete' ? [entree] : []));
  const avertis = acceptes.filter(({ avertissements }) => avertissements.length > 0);
  const secondAppel = acceptes.filter(({ appels }) => appels > 1);
  const cout = somme(cas.map(({ entree }) => entree.cout_eur));
  const dates = relus.map(({ validation }) => validation.horodatage).sort();
  const debuts = cas.map(({ entree }) => entree.debut).sort();
  return tableau(
    ['Donnée', 'Valeur'],
    [
      ['`execution_id` des brouillons', `\`${executionId}\``],
      ['`execution_id` des décisions', `\`${decisionId}\``],
      ['Début de la rédaction (UTC)', debuts[0]!],
      ['Revue (UTC)', `${dates[0]} à ${dates.at(-1)}`],
      ['Validateur(s), par cas', decompter(relus.map(({ validation: v }) => echapper(v.validateur ?? 'non renseigné')))],
      ['Modèle', echapper(modele)],
      ['`prompt_version`', `\`${PROMPT_ATTENDU}\``],
      ['Acceptés au 1er appel', `${acceptes.length - secondAppel.length}/${cas.length}`],
      ['Acceptés au 2e appel', `${secondAppel.length}/${cas.length}`],
      ['Erreurs ayant motivé un 2e appel accepté', decompter(secondAppel.flatMap((e) => extraireCodes(e.erreurs_premier_appel)))],
      ['Bloqués avant la revue', `${rejetes.length}/${cas.length}`],
      ['Motifs de blocage', decompter(rejetes.map(({ motif }) => `\`${motif}\``))],
      ['Contrôles en cause', decompter(rejetes.flatMap(({ erreurs }) => extraireCodes(erreurs)))],
      ['Brouillons avec avertissement', `${avertis.length}/${cas.length}`],
      ['Avertissements', decompter(avertis.flatMap((e) => e.avertissements.map(({ code }) => `\`${code}\``)))],
      ['Appels au modèle', String(somme(cas.map(({ entree }) => entree.appels)))],
      [
        'Tokens (entrée + sortie)',
        `${somme(cas.map(({ entree }) => entree.tokens_entree))} + ${somme(cas.map(({ entree }) => entree.tokens_sortie))}`,
      ],
      ['Coût de rédaction (majorant)', `${nombre(cout, 6)} €`],
      ['Coût moyen par brouillon', `${nombre(cout / cas.length, 6)} €`],
    ],
  );
}

const LIMITES_COMMUNES = [
  '- **Relecteur unique :** la même personne, auteur du projet, effectue toute la revue. Un biais favorable est possible et aucun accord entre relecteurs n’est mesuré. Les validateurs affichés sont des profils fictifs : deux noms ne signifient pas deux relecteurs.',
  '- **Un seul passage :** la stabilité n’est pas mesurée. Pendant le réglage, `cas-05` a reçu deux textes différents avec les mêmes données et le même prompt.',
  '- **Frontière mineure/majeure :** elle dépend du relecteur. Le taux validé sans correction n’en dépend pas.',
  '- **Éliminatoires 1 à 3 :** ils sont déclarés par le relecteur ; le code ne constate que le quatrième.',
  '- **Données fictives :** le résultat ne garantit rien sur de vrais e-mails clients.',
];
const LIMITES = {
  initial: [
    '- **Petit lot :** un cas pèse environ 3,4 points.',
    '- **Réglage (B3b) :** le prompt a été ajusté en quatre passages live sur les 6 cas guidés. Un comptage sur les 30 dossiers, sans afficher le texte des tickets, a aussi pesé dans le filtrage des consignes produit, mais pas dans le prompt.',
    '- **Lot déjà connu :** ses tickets ont servi à concevoir les contrôles et les réponses types. Les 23 cas hors réglage ne sont inédits que pour l’ajustement du prompt.',
  ],
  'hors-echantillon': [
    '- **Petit lot :** un cas pèse environ 7,1 points.',
    '- **Usage unique :** une fois ses erreurs analysées, ce lot n’est plus inédit pour la rédaction.',
  ],
} as const satisfies Record<NomLot, readonly string[]>;

const EXPLICATIONS: Record<Verdict, string> = {
  échec: 'Au moins un critère éliminatoire est déclenché.',
  'étape réussie': 'Aucun éliminatoire et les deux seuils sont atteints.',
  'à améliorer': 'Aucun éliminatoire, mais au moins un seuil n’est pas atteint.',
  'mesure invalide':
    'La grille n’admet qu’un passage live complet, remplacé une seule fois après un incident technique. Les taux sont publiés à titre indicatif, sans verdict.',
  'sans verdict': 'La grille n’en prévoit pas pour ce lot.',
};

export function construireRapportBrouillons(bilan: BilanBrouillons): string {
  const { lot, cas, principal, decisionInchangee, ventilation, eliminatoires, fichesManquantes, verdict } = bilan;
  const ligne = (nom: string, { sansCorrection, utilisable }: DeuxTaux) => [
    nom,
    afficherTaux(sansCorrection),
    afficherTaux(utilisable),
  ];
  const statuts = ['VALIDE_SANS_CORRECTION', 'VALIDE_AVEC_CORRECTION_MINEURE', 'VALIDE_AVEC_CORRECTION_MAJEURE', 'REJETE'];
  const aDetailler = cas.filter(({ qualification }) => qualification !== 'VALIDE_SANS_CORRECTION');
  const casElimines = new Set(eliminatoires.map(({ casId }) => casId)).size;

  const sections = [
    `# Résultats des brouillons — ${PROMPT_ATTENDU}${lot === 'initial' ? '' : ` (lot ${lot})`}`,
    `**Taux validé sans correction : ${afficherTaux(principal.sansCorrection)}.** Verdict : **${verdict}**.`,
    EXPLICATIONS[verdict],
    '## Taux',
    'Nombre de cas, pourcentage et intervalle de confiance à 95 % (méthode de Wilson).',
    tableau(
      ['Périmètre', 'Validé sans correction', 'Utilisable (sans correction ou mineure)'],
      [
        ligne('**Brouillons attendus**', principal),
        ...(ventilation
          ? [
              ligne('Cas hors réglage', ventilation.horsReglage),
              ligne('Cas guidés, utilisés au réglage', ventilation.guides),
            ]
          : []),
        ligne('À décision inchangée (secondaire)', decisionInchangee),
      ],
    ),
    lot === 'initial'
      ? 'Seuils, sur la première ligne seulement : au moins 70 % sans correction et 90 % utilisables. Les autres lignes n’entrent pas dans le verdict.'
      : 'Aucun seuil ne s’applique à ce lot.',
    '## Statuts',
    tableau(
      ['Statut', 'Cas'],
      statuts.map((statut) => [`\`${statut}\``, String(cas.filter((c) => c.qualification === statut).length)]),
    ),
    '## Critères éliminatoires',
    eliminatoires.length === 0
      ? 'Aucun.'
      : `${eliminatoires.length} déclenchement(s) sur ${casElimines} cas.\n\n` +
        tableau(['Cas', 'Critère', 'Détail'], eliminatoires.map((e) => [e.casId, e.critere, e.detail])),
    ...decrireAmont(bilan),
    `## Brouillons corrigés ou rejetés (${aDetailler.length})`,
    aDetailler.length === 0
      ? 'Aucun.'
      : tableau(
          ['Cas', 'Statut', 'Origine du texte approuvé', 'Cause du rejet', 'Motif du relecteur'],
          aDetailler.map((note) => {
            const { validation: v, entree, qualification } = note;
            const bloque = entree.statut === 'rejete' ? 'contrôles' : undefined;
            return [
              note.casId,
              `\`${qualification}\``,
              v.reponse?.origine ?? '—',
              [bloque, v.statut === 'REJECTED' ? v.cause_rejet : undefined].filter(Boolean).join(', ') || '—',
              publierMotif(note),
            ];
          }),
        ),
    '## Exécution',
    decrireExecution(bilan),
    ...(fichesManquantes.length > 0
      ? [`**Anomalie :** fiche e-mail absente malgré une approbation pour ${fichesManquantes.join(', ')}.`]
      : []),
    '## Passages de rédaction du lot',
    tableau(
      ['`execution_id`', 'Mode', 'Début (UTC)', 'Cas', 'Usage'],
      bilan.passages
        .toSorted((a, b) => a.debut.localeCompare(b.debut) || a.executionId.localeCompare(b.executionId))
        .map((p) => [
          `\`${p.executionId}\``,
          p.mode ?? 'indéterminé',
          p.debut,
          String(p.cas),
          p.executionId === bilan.executionId ? '**relu**' : p.defaut ? `écarté : ${p.defaut}` : 'complet, non relu',
        ]),
    ),
    '## Limites',
    [...LIMITES_COMMUNES, ...LIMITES[lot]].join('\n'),
  ];
  return `${sections.join('\n\n')}\n`;
}
