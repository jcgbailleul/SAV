import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { controlerDecision, lignesConcernees } from '../agent/controler.ts';
import { journaliserValidation, lireDecisions, lireValidations } from '../agent/journal.ts';
import type { Referentiel, Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import { DecisionSchema } from '../schemas/decision.ts';
import type { Decision } from '../schemas/decision.ts';
import { MotifRefusSchema } from '../schemas/journal.ts';
import type { EntreeAcceptee, Validation } from '../schemas/journal.ts';

export const CONSIGNE_RENFORCE = 'Emballage renforcé obligatoire';
export const CONSIGNE_LITHIUM = 'Étiquetage transport lithium-ion requis';

/** Validation humaine impossible en l'état : rien n'est écrit. */
export class ErreurValidation extends Error {
  override name = 'ErreurValidation';
}

/** Décision finale refusée par les contrôles ; `erreurs` liste chaque motif séparément. */
export class ErreurControle extends ErreurValidation {
  override name = 'ErreurControle';
  readonly erreurs: readonly string[];
  constructor(casId: string, erreurs: readonly string[]) {
    super(`${casId} : ${erreurs.join(' ; ')}`);
    this.erreurs = erreurs;
  }
}

/** Contrat de la décision sans ses invariants croisés : vérifie seulement la forme des champs. */
const FormeDecisionSchema = z.strictObject(DecisionSchema.shape);

const forme = DecisionSchema.shape;
/** Les 5 champs qu'un humain peut changer avant d'approuver. */
export const ModificationsSchema = z.strictObject({
  categorie: forme.categorie.optional(),
  niveau_mecontentement: forme.niveau_mecontentement.optional(),
  type_action: forme.type_action.optional(),
  suggestion_logistique: forme.suggestion_logistique.optional(),
  justification: forme.justification.optional(),
});
export type Modifications = z.infer<typeof ModificationsSchema>;

const PRISES_EN_CHARGE: readonly Decision['type_action'][] = [
  'PRISE_EN_CHARGE_GARANTIE',
  'PROCEDURE_RETRACTATION',
  'PRISE_EN_CHARGE_LIVRAISON',
];
export const AVERTISSEMENT_EXCEPTION =
  'Exception à la politique SAV : le refus proposé devient une prise en charge, sous la responsabilité du validateur.';

export interface ControleModification {
  /** Décision finale ; `null` si les modifications sont mal formées. */
  readonly decision: Decision | null;
  /** Vrai si au moins un champ diffère réellement de la proposition initiale. */
  readonly modifiee: boolean;
  /** Motifs bloquants ; vide si la décision peut être approuvée. */
  readonly erreurs: readonly string[];
  /** Exceptions permises à l'humain (docs/mission.md § 4), à signaler sans bloquer. */
  readonly avertissements: readonly string[];
}

const decrireErreurs = ({ issues }: z.ZodError): string[] =>
  issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')} : ${issue.message}` : issue.message));

/** Contrôle une décision, modifiée ou non, sans rien écrire. */
export function controlerModification(
  initiale: Decision,
  modifications: unknown,
  ticket: Ticket,
  faits: FaitsEnrichis,
): ControleModification {
  const malFormee = (erreur: z.ZodError): ControleModification => ({
    decision: null,
    modifiee: false,
    erreurs: decrireErreurs(erreur),
    avertissements: [],
  });
  const saisie = ModificationsSchema.safeParse(modifications);
  if (!saisie.success) return malFormee(saisie.error);

  // Un champ explicitement `undefined` ne doit pas effacer la valeur initiale.
  const fournies = Object.fromEntries(Object.entries(saisie.data).filter(([, valeur]) => valeur !== undefined));
  const candidate = { ...initiale, ...fournies };
  const base = FormeDecisionSchema.safeParse(candidate);
  if (!base.success) return malFormee(base.error);

  // La forme est sûre : les motifs métier s'ajoutent aux invariants du schéma au lieu d'être masqués par eux.
  const decision = base.data;
  const invariants = DecisionSchema.safeParse(candidate);
  const champs = Object.keys(ModificationsSchema.shape) as (keyof Modifications)[];
  return {
    decision,
    modifiee: champs.some((champ) => decision[champ] !== initiale[champ]),
    erreurs: [
      ...(invariants.success ? [] : decrireErreurs(invariants.error)),
      ...controlerDecision(decision, ticket, faits),
    ],
    avertissements:
      initiale.type_action === 'REFUS_HORS_POLITIQUE' && PRISES_EN_CHARGE.includes(decision.type_action)
        ? [AVERTISSEMENT_EXCEPTION]
        : [],
  };
}

export interface OptionsValidation {
  /** Réservé à un refus. */
  readonly motif?: string | undefined;
  /** Réservé à une approbation. */
  readonly modifications?: Modifications | undefined;
  /** Profil qui décide ; tracé au journal, jamais dans les fiches. */
  readonly validateur?: string | undefined;
}

export interface Resultat {
  readonly validation: Validation;
  /** Chemins absolus des fichiers écrits ; vide après un refus. */
  readonly fichiers: readonly string[];
}

/** Consignes imposées par docs/politique-sav.md (§ 3 et 4), calculées depuis les fiches produit. */
function calculerConsignes(decision: Decision, faits: FaitsEnrichis): string[] {
  const enCause = new Set(lignesConcernees(faits).map((ligne) => ligne.reference));
  // Un produit cité hors commande compte aussi : reçu par erreur, il devra être retourné.
  const produits = faits.produits.filter((p) => p.cite_dans_ticket || enCause.has(p.reference));
  const livraison = decision.categorie === 'LIVRAISON' || decision.type_action === 'PRISE_EN_CHARGE_LIVRAISON';

  const consignes: string[] = [];
  if (livraison || produits.some((p) => p.fragile)) consignes.push(CONSIGNE_RENFORCE);
  if (produits.some((p) => /lithium/i.test(`${p.nom} ${p.notes_sav}`))) consignes.push(CONSIGNE_LITHIUM);
  return consignes;
}

function construireFicheLogistique(decision: Decision, faits: FaitsEnrichis, referentiel: Referentiel) {
  const client = referentiel.clients.find((c) => c.client_id === faits.client?.client_id);
  const commande = faits.commande.retenue;
  if (!client || !commande) throw new ErreurValidation(`${faits.cas_id} : client ou commande non identifié`);
  return {
    type_action: decision.type_action,
    numero_commande: commande.numero_commande,
    destinataire: {
      client_id: client.client_id,
      prenom: client.prenom,
      nom: client.nom,
      adresse_livraison: client.adresse_livraison,
    },
    articles: lignesConcernees(faits).map(({ reference, quantite }) => ({
      reference,
      nom: faits.produits.find((p) => p.reference === reference)?.nom ?? null,
      quantite_commandee: quantite,
    })),
    references_hors_commande: faits.references_hors_commande,
    consignes: calculerConsignes(decision, faits),
    justification: decision.justification,
  };
}

/** Dernière entrée du cas, si elle attend encore une décision humaine. */
function trouverEntreeEnAttente(outputDir: string, casId: string): EntreeAcceptee {
  const entree = lireDecisions(outputDir).findLast((e) => e.cas_id === casId);
  if (!entree) throw new ErreurValidation(`${casId} : aucune décision journalisée, lancer d'abord « traiter »`);

  const validations = lireValidations(outputDir).filter((v) => v.cas_id === casId);
  if (validations.some((v) => v.statut === 'APPROVED')) throw new ErreurValidation(`${casId} : déjà approuvé`);
  if (validations.some((v) => v.execution_id === entree.execution_id)) {
    throw new ErreurValidation(`${casId} : décision déjà refusée, retraiter le cas avant de le représenter`);
  }
  if (entree.statut === 'rejete') {
    throw new ErreurValidation(`${casId} : dernière sortie rejetée (${entree.motif}), rien à valider`);
  }
  return entree;
}

/** Applique la décision humaine simulée. Seul point d'écriture vers `emails/` et `logistique/`. */
export function appliquerValidation(
  choix: Validation['statut'],
  ticket: Ticket,
  referentiel: Referentiel,
  outputDir: string,
  { motif, modifications, validateur }: OptionsValidation = {},
): Resultat {
  if (choix === 'APPROVED' && motif !== undefined) {
    throw new ErreurValidation(`${ticket.id} : motif réservé à un refus`);
  }
  if (choix === 'REJECTED' && modifications !== undefined) {
    throw new ErreurValidation(`${ticket.id} : modifications réservées à une approbation`);
  }
  const { execution_id, decision: initiale, mode } = trouverEntreeEnAttente(outputDir, ticket.id);
  // Heure réelle de l'événement : n'intervient dans aucun calcul de délai.
  const commun = { horodatage: new Date().toISOString(), cas_id: ticket.id, execution_id };
  const signature = validateur === undefined ? {} : { validateur };

  if (choix === 'REJECTED') {
    const motifLu = MotifRefusSchema.optional().safeParse(motif);
    if (!motifLu.success) throw new ErreurControle(ticket.id, decrireErreurs(motifLu.error));
    const validation: Validation = {
      statut: choix,
      ...commun,
      ...signature,
      ...(motifLu.data === undefined ? {} : { motif: motifLu.data }),
    };
    journaliserValidation(outputDir, validation);
    return { validation, fichiers: [] };
  }

  // Le journal est un fichier modifiable : la décision est de nouveau confrontée aux faits.
  const faits = enrichir(ticket, referentiel);
  const { decision, modifiee, erreurs } = controlerModification(initiale, modifications ?? {}, ticket, faits);
  if (decision === null || erreurs.length > 0) throw new ErreurControle(ticket.id, erreurs);

  const entete = { statut: choix, ...commun, mode };
  const nom = `${ticket.id}.json`;
  const sorties: { relatif: string; fiche: object }[] = [
    {
      relatif: `emails/${nom}`,
      fiche: {
        ...entete,
        destinataire: ticket.expediteur,
        objet: `Re: ${ticket.objet}`,
        // Pas de texte rédigé en v1 (docs/plan-v1.md § 2).
        decision,
      },
    },
  ];
  if (decision.suggestion_logistique) {
    sorties.push({
      relatif: `logistique/${nom}`,
      fiche: { ...entete, ...construireFicheLogistique(decision, faits, referentiel) },
    });
  }

  const cibles = sorties.map(({ relatif, fiche }) => ({ chemin: path.join(outputDir, relatif), fiche }));
  for (const { chemin } of cibles) {
    if (existsSync(chemin)) throw new ErreurValidation(`${chemin} : existe déjà, écrasement refusé`);
    mkdirSync(path.dirname(chemin), { recursive: true });
  }

  // L'approbation est tracée avant toute écriture : aucun fichier ne peut exister sans elle.
  const validation: Validation = {
    statut: choix,
    ...commun,
    ...signature,
    fichiers: sorties.map((s) => s.relatif),
    ...(modifiee ? { decision_modifiee: decision } : {}),
  };
  journaliserValidation(outputDir, validation);
  for (const { chemin, fiche } of cibles) {
    writeFileSync(chemin, `${JSON.stringify(fiche, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  }
  return { validation, fichiers: cibles.map((c) => c.chemin) };
}
