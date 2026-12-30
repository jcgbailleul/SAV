import { z } from 'zod';
import { MotifRejetSchema } from './decision.ts';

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

/** Trace d'un cas ou d'une sortie rejetés. Le journal complet des décisions relève de l'étape 5. */
export const RejetSchema = z.strictObject({
  statut: z.literal('rejet'),
  horodatage: z.iso.datetime(),
  cas_id: CasIdSchema,
  motif: MotifRejetCasSchema,
  erreurs: z.array(z.string().min(1)).min(1),
  sortie_brute: z.string().max(LONGUEUR_MAX_SORTIE_BRUTE),
});

export type Rejet = z.infer<typeof RejetSchema>;
