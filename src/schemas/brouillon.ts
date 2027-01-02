import { z } from 'zod';
import { MotifRejetSchema } from './decision.ts';
import { CasIdSchema, LONGUEUR_MAX_SORTIE_BRUTE } from './journal.ts';

// Aucun schéma ne retouche le corps : la grille compare brouillon et texte approuvé caractère par caractère.
const corpsNonVide = z.string().refine((texte) => texte.trim() !== '', 'corps vide');

/** Contrat de sortie du modèle ; la longueur du corps relève de `controlerBrouillon()`. */
export const SortieBrouillonSchema = z.strictObject({
  corps: corpsNonVide,
  /** Destinés à l'humain, jamais insérés dans la réponse. */
  points_a_verifier: z.array(z.string().trim().min(1).max(300)).max(10),
});
export type SortieBrouillon = z.infer<typeof SortieBrouillonSchema>;

/** Un retour à la ligne dans un en-tête permettrait d'en injecter un autre. */
const surUneLigne = (texte: string): boolean => !/[\r\n\u2028\u2029]/.test(texte);
const MESSAGE_LIGNE = 'retour à la ligne interdit';

/** E-mail complet, assemblé par le code. */
export const BrouillonSchema = z
  .strictObject({
    destinataire: z.string().refine(surUneLigne, MESSAGE_LIGNE).pipe(z.email()),
    objet: z.string().min(1).refine(surUneLigne, MESSAGE_LIGNE),
    corps: corpsNonVide,
    /** Salutation, corps et signature. */
    texte_complet: z.string().min(1),
  })
  .refine(({ corps, texte_complet }) => texte_complet.includes(corps), {
    path: ['texte_complet'],
    message: 'doit contenir le corps',
  });
export type Brouillon = z.infer<typeof BrouillonSchema>;

export const CodeControleSchema = z.enum([
  'format',
  'salutation_double',
  'signature_double',
  'contact',
  'autre_client',
  'information_interne',
  'fuite_prompt',
  'identifiant_non_ancre',
  'valeur_non_ancree',
  'coherence_action',
  'forme_a_relire',
]);
export type CodeControle = z.infer<typeof CodeControleSchema>;

export const ConstatSchema = z.strictObject({
  code: CodeControleSchema,
  /** Seul champ destiné au modèle lors d'un second appel : il ne révèle rien du référentiel. */
  message: z.string().min(1),
  /** Passage du brouillon en cause, jamais une donnée du référentiel. */
  extrait: z.string().min(1).optional(),
});
export type Constat = z.infer<typeof ConstatSchema>;

export const ResultatControleSchema = z.strictObject({
  /** Bloquantes ; vide si le brouillon peut être présenté. */
  erreurs: z.array(ConstatSchema),
  avertissements: z.array(ConstatSchema),
});
export type ResultatControle = z.infer<typeof ResultatControleSchema>;

export const APPELS_MAX_BROUILLON = 2;
const compteur = z.number().int().nonnegative();

const identite = {
  /** Propre au lot de rédaction. */
  execution_id: z.uuid(),
  /** Avec `cas_id`, désigne l'entrée de decisions.jsonl qui a servi à rédiger. */
  decision_execution_id: z.uuid(),
  cas_id: CasIdSchema,
  debut: z.iso.datetime(),
  fin: z.iso.datetime(),
};

const appelModele = {
  latence_ms: compteur,
  mode: z.enum(['mock', 'live']),
  prompt_version: z.string().min(1),
  modele: z.string().min(1),
  tokens_entree: compteur,
  tokens_sortie: compteur,
  cout_eur: z.number().nonnegative(),
};

export const MotifRejetBrouillonSchema = z.enum([
  ...MotifRejetSchema.options,
  'reponse_incomplete',
  'controle_brouillon',
  'erreur_fournisseur',
  'plafond_cout',
]);

/** Une ligne de brouillons.jsonl : exactement une par cas et par lot. */
export const EntreeBrouillonSchema = z.discriminatedUnion('statut', [
  z.strictObject({
    statut: z.literal('accepte'),
    ...identite,
    ...appelModele,
    appels: z.number().int().min(1).max(APPELS_MAX_BROUILLON),
    brouillon: BrouillonSchema,
    points_a_verifier: SortieBrouillonSchema.shape.points_a_verifier,
    avertissements: z.array(ConstatSchema),
    /** Erreurs ayant motivé un second appel ; vide si le premier a suffi. */
    erreurs_premier_appel: z.array(z.string().min(1)),
  }),
  z.strictObject({
    statut: z.literal('rejete'),
    ...identite,
    ...appelModele,
    /** 0 si le plafond de coût a bloqué le premier appel. */
    appels: compteur.max(APPELS_MAX_BROUILLON),
    motif: MotifRejetBrouillonSchema,
    erreurs: z.array(z.string().min(1)).min(1),
    sortie_brute: z.string().max(LONGUEUR_MAX_SORTIE_BRUTE),
  }),
  /** Classement sans suite : aucune réponse attendue, donc aucun appel. */
  z.strictObject({
    statut: z.literal('sans_objet'),
    ...identite,
    appels: z.literal(0),
    tokens_entree: z.literal(0),
    tokens_sortie: z.literal(0),
    cout_eur: z.literal(0),
  }),
]);
export type EntreeBrouillon = z.infer<typeof EntreeBrouillonSchema>;
