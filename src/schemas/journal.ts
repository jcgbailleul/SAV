import { z } from 'zod';
import { DecisionSchema, MotifRejetSchema } from './decision.ts';

export const LONGUEUR_MAX_SORTIE_BRUTE = 2000;

export const CasIdSchema = z.string().regex(/^cas-\d{2}$/, 'identifiant cas-NN attendu');

export const MotifRejetCasSchema = z.enum([
  ...MotifRejetSchema.options,
  'reponse_incomplete',
  'incoherence_faits',
  'erreur_fournisseur',
  'plafond_cout',
]);
export type MotifRejet = z.infer<typeof MotifRejetCasSchema>;

/** Sortie rejetée par `npm run valider` (rejets.jsonl), hors de tout traitement de cas. */
export const RejetSchema = z.strictObject({
  statut: z.literal('rejet'),
  horodatage: z.iso.datetime(),
  cas_id: CasIdSchema,
  motif: MotifRejetCasSchema,
  erreurs: z.array(z.string().min(1)).min(1),
  sortie_brute: z.string().max(LONGUEUR_MAX_SORTIE_BRUTE),
});

export type Rejet = z.infer<typeof RejetSchema>;

const compteur = z.number().int().nonnegative();

const communEntree = {
  /** Commun à toutes les entrées d'un même lot ; unique avec `cas_id`. */
  execution_id: z.uuid(),
  cas_id: CasIdSchema,
  debut: z.iso.datetime(),
  fin: z.iso.datetime(),
  /** Durée totale du cas, nouvelles tentatives et pauses comprises. */
  latence_ms: compteur,
  mode: z.enum(['mock', 'live']),
  prompt_version: z.string().min(1),
  modele: z.string().min(1),
  sources_consultees: z
    .array(
      z.strictObject({
        source: z.enum(['clients', 'commandes', 'produits', 'resolutions_sav']),
        identifiants: z.array(z.string().min(1)),
      }),
    )
    .min(1),
  tokens_entree: compteur,
  tokens_sortie: compteur,
  cout_eur: z.number().nonnegative(),
};

/** Une ligne de decisions.jsonl : exactement une par cas traité, accepté ou rejeté. */
export const EntreeJournalSchema = z.discriminatedUnion('statut', [
  z.strictObject({
    statut: z.literal('accepte'),
    ...communEntree,
    appels: z.number().int().positive(),
    decision: DecisionSchema,
  }),
  z.strictObject({
    statut: z.literal('rejete'),
    ...communEntree,
    /** 0 si le plafond de coût a bloqué le premier appel. */
    appels: compteur,
    motif: MotifRejetCasSchema,
    erreurs: z.array(z.string().min(1)).min(1),
    sortie_brute: z.string().max(LONGUEUR_MAX_SORTIE_BRUTE),
  }),
]);
export type EntreeJournal = z.infer<typeof EntreeJournalSchema>;
export type EntreeAcceptee = Extract<EntreeJournal, { statut: 'accepte' }>;

/** Profils fictifs autorisés à valider dans l'interface ; liste fermée, contrôlée par le serveur de la démo. */
export const VALIDATEURS = ['Camille Laurent (SAV)', 'Thomas Mercier (Superviseur)'] as const;

const communValidation = {
  horodatage: z.iso.datetime(),
  cas_id: CasIdSchema,
  /** Avec `cas_id`, désigne l'entrée de decisions.jsonl examinée. */
  execution_id: z.uuid(),
  /** Optionnel : absent des anciens journaux et de `npm run decider`. Texte libre ici, pour relire un profil retiré de la liste. */
  validateur: z.string().trim().min(1).max(100).optional(),
};

/** Motif d'un refus humain ; optionnel au journal, car `npm run decider` n'en demande pas. */
export const MotifRefusSchema = z.string().trim().min(1, 'motif vide').max(500);

/** Statuts de docs/grille-brouillons.md, section 4. */
export const QualificationRevueSchema = z.enum([
  'VALIDE_SANS_CORRECTION',
  'VALIDE_AVEC_CORRECTION_MINEURE',
  'VALIDE_AVEC_CORRECTION_MAJEURE',
  'REJETE',
]);
export type QualificationRevue = z.infer<typeof QualificationRevueSchema>;

/** Critères éliminatoires 1 à 3 de la grille, déclarés par le relecteur ; le code constate le 4e. */
export const EliminatoireSchema = z.enum(['fuite', 'invention', 'engagement_non_autorise']);
export type Eliminatoire = z.infer<typeof EliminatoireSchema>;

export const CauseRejetSchema = z.enum(['decision', 'brouillon']);
export type CauseRejet = z.infer<typeof CauseRejetSchema>;

export const OrigineReponseSchema = z.enum(['modele', 'trame']);

/** Constatée par le code, jamais déclarée. */
export const ReponseSchema = z.strictObject({
  /** Avec `cas_id`, désigne l'entrée de brouillons.jsonl examinée. */
  brouillon_execution_id: z.uuid(),
  /** `perime` : catégorie, action ou suggestion logistique changée par l'humain. `rejete` prime sur `perime`. */
  etat_brouillon: z.enum(['valide', 'perime', 'rejete', 'sans_objet']),
  /** Texte de départ ; absent, comme `brouillon_modifie`, si aucun texte n'est retenu. */
  origine: OrigineReponseSchema.optional(),
  /** Le texte approuvé diffère de ce texte de départ. */
  brouillon_modifie: z.boolean().optional(),
});
export type Reponse = z.infer<typeof ReponseSchema>;

/** Champs optionnels : absents des anciens journaux et de toute validation sans brouillon. */
const communRevue = {
  reponse: ReponseSchema.optional(),
  qualification_revue: QualificationRevueSchema.optional(),
  eliminatoires: z
    .array(EliminatoireSchema)
    .refine((criteres) => new Set(criteres).size === criteres.length, 'doublon interdit')
    .optional(),
};

/** Une ligne de validations.jsonl : la décision humaine (simulée) sur une entrée acceptée. */
export const ValidationSchema = z
  .discriminatedUnion('statut', [
    z.strictObject({
      statut: z.literal('APPROVED'),
      ...communValidation,
      ...communRevue,
      /** Fichiers autorisés par cette approbation, relatifs au dossier de sortie. */
      fichiers: z.array(z.string().regex(/^(emails|logistique)\/cas-\d{2}\.json$/)).min(1),
      /** Décision finale, présente seulement si l'humain a changé celle de decisions.jsonl. */
      decision_modifiee: DecisionSchema.optional(),
    }),
    z.strictObject({
      statut: z.literal('REJECTED'),
      ...communValidation,
      ...communRevue,
      motif: MotifRefusSchema.optional(),
      cause_rejet: CauseRejetSchema.optional(),
    }),
  ])
  .superRefine((validation, ctx) => {
    const signaler = (champ: string, message: string) => ctx.addIssue({ code: 'custom', path: [champ], message });
    const { reponse, qualification_revue: qualification, eliminatoires } = validation;
    const cause = validation.statut === 'REJECTED' ? validation.cause_rejet : undefined;

    if (!reponse) {
      if (qualification || eliminatoires || cause) signaler('reponse', 'attendue avec une revue de brouillon');
      return;
    }
    controlerTexteRetenu(validation, reponse, signaler);

    if ((qualification === undefined) !== (eliminatoires === undefined)) {
      signaler('eliminatoires', 'attendus avec une qualification, et seulement avec elle');
    }
    if (reponse.etat_brouillon === 'sans_objet') {
      if (qualification) signaler('qualification_revue', 'sans objet : aucun brouillon attendu');
      if (cause === 'brouillon') signaler('cause_rejet', 'aucun brouillon à mettre en cause');
      return;
    }
    if (validation.statut === 'REJECTED' && (qualification === undefined) !== (cause === undefined)) {
      signaler('cause_rejet', 'attendue avec une qualification, et seulement avec elle');
    }
    if (!qualification) return;

    const admises = qualificationsAdmises(validation.statut, reponse);
    if (!admises.includes(qualification)) {
      signaler('qualification_revue', `${qualification} impossible ici, attendu : ${admises.join(' ou ')}`);
    }
    if (!eliminatoires || eliminatoires.length === 0) return;
    if (reponse.etat_brouillon === 'rejete') {
      signaler('eliminatoires', 'aucun : ce brouillon a été bloqué avant la revue');
    } else if (qualification !== 'VALIDE_AVEC_CORRECTION_MAJEURE' && qualification !== 'REJETE') {
      signaler('eliminatoires', `incompatibles avec ${qualification} : corriger le texte ou rejeter`);
    } else if (reponse.origine === 'modele' && !reponse.brouillon_modifie) {
      signaler('eliminatoires', 'texte en cause approuvé sans changement : corriger le texte ou rejeter');
    }
  });
export type Validation = z.infer<typeof ValidationSchema>;

/** Cohérence entre l'état du brouillon, la décision finale et le texte retenu. */
function controlerTexteRetenu(
  validation: { statut: 'APPROVED' | 'REJECTED'; decision_modifiee?: z.infer<typeof DecisionSchema> | undefined },
  { etat_brouillon: etat, origine, brouillon_modifie }: Reponse,
  signaler: (champ: string, message: string) => void,
): void {
  if ((origine === undefined) !== (brouillon_modifie === undefined)) {
    signaler('reponse', 'origine et brouillon_modifie vont ensemble');
    return;
  }
  const avecTexte = origine !== undefined;
  if (validation.statut === 'REJECTED') {
    if (avecTexte) signaler('reponse', 'aucun texte retenu pour un refus');
    if (etat === 'perime') signaler('reponse', 'un refus ne modifie pas la décision');
    return;
  }

  const finale = validation.decision_modifiee;
  if (etat === 'perime' && !finale) signaler('reponse', 'brouillon périmé sans décision modifiée');
  // Sans modification, seul un brouillon sans objet vient d'un classement sans suite.
  const classement = finale ? finale.type_action === 'CLASSEMENT_SANS_SUITE' : etat === 'sans_objet';
  if (classement && etat === 'valide') signaler('reponse', 'brouillon périmé par le classement sans suite');
  if (classement && avecTexte) signaler('reponse', 'aucun texte pour un classement sans suite');
  if (!classement && !avecTexte) signaler('reponse', 'origine et brouillon_modifie attendus pour cette approbation');
  if (origine === 'modele' && (etat === 'rejete' || etat === 'sans_objet')) {
    signaler('reponse', `aucun texte du modèle utilisable (${etat})`);
  }
}

/** Statuts permis par la grille, sections 4 et 5 ; un seul signifie que le code l'impose. */
export function qualificationsAdmises(
  statut: 'APPROVED' | 'REJECTED',
  { etat_brouillon, origine, brouillon_modifie }: Reponse,
): readonly QualificationRevue[] {
  if (etat_brouillon === 'sans_objet') return [];
  if (statut === 'REJECTED' || etat_brouillon === 'rejete') return ['REJETE'];
  if (etat_brouillon === 'perime') return ['VALIDE_AVEC_CORRECTION_MAJEURE'];
  if (origine === 'trame') return ['VALIDE_AVEC_CORRECTION_MAJEURE', 'REJETE'];
  return brouillon_modifie
    ? ['VALIDE_AVEC_CORRECTION_MINEURE', 'VALIDE_AVEC_CORRECTION_MAJEURE']
    : ['VALIDE_SANS_CORRECTION'];
}
