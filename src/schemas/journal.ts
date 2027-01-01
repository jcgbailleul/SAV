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

/** Une ligne de validations.jsonl : la décision humaine (simulée) sur une entrée acceptée. */
export const ValidationSchema = z.discriminatedUnion('statut', [
  z.strictObject({
    statut: z.literal('APPROVED'),
    ...communValidation,
    /** Fichiers autorisés par cette approbation, relatifs au dossier de sortie. */
    fichiers: z.array(z.string().regex(/^(emails|logistique)\/cas-\d{2}\.json$/)).min(1),
    /** Décision finale, présente seulement si l'humain a changé celle de decisions.jsonl. */
    decision_modifiee: DecisionSchema.optional(),
  }),
  z.strictObject({ statut: z.literal('REJECTED'), ...communValidation, motif: MotifRefusSchema.optional() }),
]);
export type Validation = z.infer<typeof ValidationSchema>;
