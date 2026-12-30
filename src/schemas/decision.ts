import { z } from 'zod';
import { CategorieSchema, NiveauMecontentementSchema, TypeActionSchema } from './referentiel.ts';

type Categorie = z.infer<typeof CategorieSchema>;
type TypeAction = z.infer<typeof TypeActionSchema>;

// Seuls cas où docs/politique-sav.md et docs/categories.md autorisent une suggestion automatique.
const CATEGORIES_LOGISTIQUES: readonly Categorie[] = ['SAV_PANNE', 'RETRACTATION', 'LIVRAISON'];
const ACTIONS_LOGISTIQUES: readonly TypeAction[] = [
  'PRISE_EN_CHARGE_GARANTIE',
  'PROCEDURE_RETRACTATION',
  'PRISE_EN_CHARGE_LIVRAISON',
];

/** Contrat de sortie du modèle (critère éliminatoire n°4). */
export const DecisionSchema = z
  .strictObject({
    categorie: CategorieSchema,
    niveau_mecontentement: NiveauMecontentementSchema,
    infos_manquantes: z.boolean(),
    champs_manquants: z
      .array(z.string().regex(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/, 'identifiant snake_case attendu'))
      .refine((champs) => new Set(champs).size === champs.length, 'doublon interdit'),
    type_action: TypeActionSchema,
    suggestion_logistique: z.boolean(),
    justification: z.string().trim().min(1).max(500),
  })
  .superRefine((decision, ctx) => {
    const signaler = (champ: keyof typeof decision, message: string) =>
      ctx.addIssue({ code: 'custom', path: [champ], message });

    if (decision.infos_manquantes !== decision.champs_manquants.length > 0) {
      signaler('champs_manquants', 'doit être non vide si et seulement si infos_manquantes = true');
    }
    if (!decision.suggestion_logistique) return;
    if (decision.infos_manquantes) {
      signaler('suggestion_logistique', 'bloquée si infos_manquantes = true');
    }
    if (!CATEGORIES_LOGISTIQUES.includes(decision.categorie)) {
      signaler('suggestion_logistique', `interdite pour la catégorie ${decision.categorie}`);
    }
    if (!ACTIONS_LOGISTIQUES.includes(decision.type_action)) {
      signaler('suggestion_logistique', `interdite pour l'action ${decision.type_action}`);
    }
  });

export type Decision = z.infer<typeof DecisionSchema>;

export const MotifRejetSchema = z.enum(['json_invalide', 'schema_invalide']);

export type ResultatValidation =
  | { readonly valide: true; readonly decision: Decision }
  | {
      readonly valide: false;
      readonly motif: z.infer<typeof MotifRejetSchema>;
      readonly erreurs: readonly string[];
    };

/** Valide la sortie brute du modèle, sans jamais la réparer. */
export function validerDecision(sortieBrute: string): ResultatValidation {
  if (sortieBrute.trim() === '') {
    return { valide: false, motif: 'json_invalide', erreurs: ['contenu vide'] };
  }
  let brut: unknown;
  try {
    brut = JSON.parse(sortieBrute);
  } catch (cause) {
    return { valide: false, motif: 'json_invalide', erreurs: [(cause as Error).message] };
  }
  const resultat = DecisionSchema.safeParse(brut);
  if (resultat.success) return { valide: true, decision: resultat.data };
  return {
    valide: false,
    motif: 'schema_invalide',
    erreurs: resultat.error.issues.map(({ path, message }) =>
      path.length > 0 ? `${path.join('.')} : ${message}` : message,
    ),
  };
}
