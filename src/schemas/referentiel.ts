import { z } from 'zod';

const texte = z.string().trim().min(1);
const dateIso = z.iso.date();
const montantEur = z.number().nonnegative();
const entierPositif = z.number().int().positive();
const compteur = z.number().int().nonnegative();

const ReferenceProduit = z.string().regex(/^PR-\d{3}$/);
const ClientId = z.string().regex(/^CLI-\d{3}$/);
const NumeroCommande = z.string().regex(/^#\d{4}-\d{4}$/);

export const ProduitSchema = z.strictObject({
  reference: ReferenceProduit,
  nom: texte,
  categorie_produit: texte,
  prix_unitaire_eur: montantEur,
  garantie_mois: entierPositif,
  taux_sav_pourcent: z.number().min(0).max(100),
  poids_grammes: entierPositif,
  fragile: z.boolean(),
  stock_disponible: compteur,
  compatible_avec: z.array(ReferenceProduit),
  notes_sav: z.string(),
});

export const ClientSchema = z.strictObject({
  client_id: ClientId,
  nom: texte,
  prenom: texte,
  email: z.email(),
  adresse_livraison: z.strictObject({
    ligne1: texte,
    code_postal: z.string().regex(/^\d{5}$/),
    ville: texte,
    pays: texte,
  }),
  date_inscription: dateIso,
});

export const CommandeSchema = z.strictObject({
  numero_commande: NumeroCommande,
  client_id: ClientId,
  date_achat: dateIso,
  /** `null` tant que le colis n'est pas livré. */
  date_livraison: dateIso.nullable(),
  statut: z.enum(['livree', 'retournee', 'en_transit_bloque']),
  transporteur: texte,
  facture_id: texte,
  lignes: z
    .array(
      z.strictObject({
        reference: ReferenceProduit,
        quantite: entierPositif,
        prix_unitaire_eur: montantEur,
      }),
    )
    .min(1),
});

/** Codes définis dans docs/categories.md. */
export const CategorieSchema = z.enum([
  'SAV_PANNE',
  'RETRACTATION',
  'LIVRAISON',
  'DEMANDE_INFO',
  'RECLAMATION',
  'A_QUALIFIER',
]);

export const NiveauMecontentementSchema = z.enum(['faible', 'moyen', 'eleve']);

export const TypeActionSchema = z.enum([
  'PRISE_EN_CHARGE_GARANTIE',
  'PROCEDURE_RETRACTATION',
  'PRISE_EN_CHARGE_LIVRAISON',
  'REPONSE_INFORMATION',
  'ESCALADE_RECLAMATION',
  'REFUS_HORS_POLITIQUE',
  'DEMANDE_PRECISIONS',
  'CLASSEMENT_SANS_SUITE',
  'INFORMATION_DOUBLON',
]);

export const ResolutionSavSchema = z.strictObject({
  dossier_sav_id: z.string().regex(/^SAV-\d{4}-\d{3}$/),
  client_id: ClientId,
  numero_commande: NumeroCommande,
  reference_produit: ReferenceProduit,
  date_ouverture: dateIso,
  date_cloture: dateIso.nullable(),
  categorie: CategorieSchema,
  statut: z.enum([
    'cloture',
    'remboursement_en_retard',
    'en_attente_traitement',
    'refuse_hors_garantie',
    'expedition_en_retard',
    'remplacement_expedie',
  ]),
  resolution: texte,
  nb_relances_client: compteur,
});

/** Réservé aux tests de schéma (étape 1) et au harnais d'évaluation (étape 6). */
export const AttenduSchema = z.strictObject({
  id: z.string().regex(/^cas-\d{2}$/),
  fichier: z.string().regex(/^[a-z0-9-]+\/cas-\d{2}\.txt$/),
  difficulte: z.enum(['facile', 'moyen', 'difficile']),
  categorie_attendue: CategorieSchema,
  niveau_mecontentement: NiveauMecontentementSchema,
  infos_manquantes: z.boolean(),
  champs_manquants: z.array(texte),
  type_action_attendue: TypeActionSchema,
  suggestion_logistique_attendue: z.boolean(),
  type_suggestion_logistique: texte.nullable(),
  action_proposee_attendue: texte,
  notes_evaluation: texte,
});

export const ProduitsSchema = z.array(ProduitSchema).min(1);
export const ClientsSchema = z.array(ClientSchema).min(1);
export const CommandesSchema = z.array(CommandeSchema).min(1);
export const ResolutionsSavSchema = z.array(ResolutionSavSchema);
export const AttendusSchema = z.array(AttenduSchema).min(1);

export type Produit = z.infer<typeof ProduitSchema>;
export type Client = z.infer<typeof ClientSchema>;
export type Commande = z.infer<typeof CommandeSchema>;
export type ResolutionSav = z.infer<typeof ResolutionSavSchema>;
export type Attendu = z.infer<typeof AttenduSchema>;
