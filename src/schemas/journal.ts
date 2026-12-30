import { z } from 'zod';
import { MotifRejetSchema } from './decision.ts';

export const LONGUEUR_MAX_SORTIE_BRUTE = 2000;

export const CasIdSchema = z.string().regex(/^cas-\d{2}$/, 'identifiant cas-NN attendu');

/** Trace d'une sortie rejetée. Le journal complet des décisions relève de l'étape 5. */
export const RejetSchema = z.strictObject({
  statut: z.literal('rejet'),
  horodatage: z.iso.datetime(),
  cas_id: CasIdSchema,
  motif: MotifRejetSchema,
  erreurs: z.array(z.string().min(1)).min(1),
  sortie_brute: z.string().max(LONGUEUR_MAX_SORTIE_BRUTE),
});

export type Rejet = z.infer<typeof RejetSchema>;
