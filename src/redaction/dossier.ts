import { lignesConcernees } from '../agent/controler.ts';
import type { Ticket } from '../data/loader.ts';
import { DELAI_RETRACTATION_JOURS } from '../enrichissement/enrichir.ts';
import type { FaitsEnrichis, FaitsGarantie, FaitsRetractation } from '../enrichissement/enrichir.ts';
import type { Decision } from '../schemas/decision.ts';
import type { Commande, ResolutionSav } from '../schemas/referentiel.ts';

// Liste blanche : chaque champ transmis est nommé ici. Ne jamais recopier un objet entier des faits.

/** Constantes de docs/politique-sav.md. */
export const POLITIQUE = {
  retractation_jours: DELAI_RETRACTATION_JOURS,
  garantie_mois: 24,
  /** Uniquement après réception conforme d'un retour. */
  remboursement_jours_ouvres: 5,
} as const;

export interface Consigne {
  /** `information` : transmise pour une `REPONSE_INFORMATION` seulement ; `retour` : utile si le client renvoie l'article. */
  readonly usage: 'information' | 'retour';
  readonly texte: string;
}

export type SegmentNote =
  | { readonly segment: string; readonly diffusion: 'interne' }
  | { readonly segment: string; readonly diffusion: 'publiable'; readonly consigne: Consigne };

/** Classement exhaustif de `notes_sav`. Un segment absent d'ici, ou modifié, n'est jamais transmis. */
export const NOTES_CLASSEES: Readonly<Record<string, readonly SegmentNote[]>> = {
  'PR-090': [
    {
      segment: 'Livré avec kit de visserie standard.',
      diffusion: 'publiable',
      consigne: { usage: 'information', texte: 'Livré avec un kit de visserie standard.' },
    },
    { segment: 'Aucun défaut récurrent signalé.', diffusion: 'interne' },
  ],
  'PR-115': [
    {
      segment: "Emballage d'origine conseillé pour tout retour afin de protéger le diffuseur.",
      diffusion: 'publiable',
      consigne: {
        usage: 'retour',
        texte: "Emballage d'origine conseillé pour tout retour, afin de protéger le diffuseur.",
      },
    },
  ],
  'PR-208': [
    {
      // La note ne cite que l'expédition ; l'obligation au retour vient de docs/politique-sav.md § 4.
      segment: 'Contient une batterie lithium-ion : étiquetage transport réglementaire requis en expédition.',
      diffusion: 'publiable',
      consigne: {
        usage: 'retour',
        texte:
          'Contient une batterie lithium-ion : étiquetage de transport réglementaire requis, y compris en cas de retour.',
      },
    },
  ],
  'PR-310': [
    {
      segment: 'Taux de SAV en hausse sur le lot T4-2026 (bruit moteur / mise en sécurité thermique).',
      diffusion: 'interne',
    },
  ],
  'PR-402': [
    {
      segment:
        "Taux de SAV élevé : vérifier en priorité la panne d'écran noir (carte d'alimentation interne).",
      diffusion: 'interne',
    },
    {
      segment: 'Connexion Wi-Fi 2,4 GHz uniquement.',
      diffusion: 'publiable',
      consigne: { usage: 'information', texte: 'Connexion Wi-Fi 2,4 GHz uniquement.' },
    },
  ],
  'PR-505': [
    {
      segment: 'Produit fiable, retours majoritairement liés à des rétractations ou cadeaux en double.',
      diffusion: 'interne',
    },
  ],
};

const STATUTS_COMMANDE: Readonly<Record<Commande['statut'], string>> = {
  livree: 'livrée',
  retournee: 'retournée',
  en_transit_bloque: 'acheminement interrompu',
};

const STATUTS_DOSSIER: Readonly<Record<ResolutionSav['statut'], string>> = {
  cloture: 'dossier clos',
  remboursement_en_retard: 'remboursement en retard, pas encore effectué',
  en_attente_traitement: 'dossier ouvert, en attente de traitement',
  refuse_hors_garantie: 'prise en charge refusée, garantie expirée',
  expedition_en_retard: 'échange sous garantie validé, expédition en retard',
  remplacement_expedie: 'prise en charge sous garantie déjà validée, remplacement déjà expédié',
};

/** `introuvable` et `autre_client` se confondent : les distinguer révélerait la commande d'un tiers. */
export type SituationCommande = 'citee' | 'deduite' | 'ambigue' | 'non_retrouvee' | 'non_identifiee';

export interface LigneDossier {
  readonly reference: string;
  readonly quantite: number;
  readonly prix_unitaire_eur: number;
  readonly garantie: FaitsGarantie | null;
  /** Citée dans le ticket ; si aucune ne l'est, toutes le sont. */
  readonly en_cause: boolean;
}

export interface CommandeDossier {
  readonly numero_commande: string;
  readonly date_achat: string;
  readonly date_livraison: string | null;
  readonly statut: string;
  readonly transporteur: string;
  readonly facture_id: string;
  readonly retractation: FaitsRetractation | null;
  readonly lignes: readonly LigneDossier[];
}

export interface ProduitDossier {
  readonly reference: string;
  readonly nom: string;
  readonly prix_unitaire_eur: number;
  readonly garantie_mois: number;
  readonly compatible_avec: readonly string[];
  readonly cite_dans_ticket: boolean;
  readonly consignes: readonly Consigne[];
}

export interface DossierSav {
  readonly dossier_sav_id: string;
  readonly date_ouverture: string;
  readonly date_cloture: string | null;
  readonly statut: string;
  readonly remplacement_expedie: boolean;
  readonly numero_suivi: string | null;
}

/** Seuls faits accessibles au rédacteur, modèle ou trame. */
export interface DossierRedaction {
  readonly date_ticket: string;
  readonly decision: Omit<Decision, 'justification' | 'infos_manquantes'>;
  readonly commande: {
    readonly situation: SituationCommande;
    readonly retenue: CommandeDossier | null;
    /** Cités par le client, sans correspondance à son nom. */
    readonly numeros_non_retrouves: readonly string[];
  };
  readonly produits: readonly ProduitDossier[];
  readonly references_inconnues: readonly string[];
  readonly references_hors_commande: readonly string[];
  readonly dossiers_sav: readonly DossierSav[];
  readonly politique: typeof POLITIQUE;
}

/** Numéro de suivi isolé du texte interne ; `null` s'il est absent ou ambigu. */
export function extraireNumeroSuivi({ statut, resolution }: Pick<ResolutionSav, 'statut' | 'resolution'>): string | null {
  if (statut !== 'remplacement_expedie') return null;
  const numeros = new Set(Array.from(resolution.matchAll(/\bsuivi\s+([A-Z]{2,4}-\d{6,})\b/g), ([, numero]) => numero!));
  return numeros.size === 1 ? [...numeros][0]! : null;
}

const consignesPubliables = (reference: string, notes: string): Consigne[] =>
  (NOTES_CLASSEES[reference] ?? []).flatMap((note) =>
    note.diffusion === 'publiable' && notes.includes(note.segment) ? [note.consigne] : [],
  );

export const extraireDossiersSav = (texte: string): string[] =>
  Array.from(texte.matchAll(/\bSAV-\d{4}-\d{3}\b/gi), ([id]) => id.toUpperCase());

function filtrerCommande(faits: FaitsEnrichis): CommandeDossier | null {
  const commande = faits.commande.retenue;
  if (!commande) return null;
  const enCause = new Set(lignesConcernees(faits).map(({ reference }) => reference));
  const livree = commande.date_livraison !== null && commande.date_livraison <= faits.date_ticket;
  return {
    numero_commande: commande.numero_commande,
    date_achat: commande.date_achat,
    // Une livraison postérieure au ticket n'a pas encore eu lieu du point de vue du client.
    date_livraison: livree ? commande.date_livraison : null,
    statut: STATUTS_COMMANDE[commande.statut],
    transporteur: commande.transporteur,
    facture_id: commande.facture_id,
    retractation: commande.retractation,
    lignes: commande.lignes.map(({ reference, quantite, prix_unitaire_eur, garantie }) => ({
      reference,
      quantite,
      prix_unitaire_eur,
      garantie,
      en_cause: enCause.has(reference),
    })),
  };
}

/** Réduit les faits à ce qu'un client peut lire, pour la décision fournie. */
export function filtrer(faits: FaitsEnrichis, decision: Decision, ticket: Ticket): DossierRedaction {
  const { commande } = faits;
  const connus = new Set([commande.retenue?.numero_commande, ...commande.candidates]);
  const dossiersCites = extraireDossiersSav(`${ticket.objet}\n${ticket.corps}`);
  const { statut } = commande;
  // Une référence voisine ne doit pas être suggérée à la place de celle à préciser.
  const avecCompatibilites = decision.type_action !== 'DEMANDE_PRECISIONS';
  // Hors demande d'information, le modèle recopierait une caractéristique sans rapport avec le ticket.
  const avecInformations = decision.type_action === 'REPONSE_INFORMATION';

  return {
    date_ticket: faits.date_ticket,
    decision: {
      categorie: decision.categorie,
      niveau_mecontentement: decision.niveau_mecontentement,
      champs_manquants: [...decision.champs_manquants],
      type_action: decision.type_action,
      suggestion_logistique: decision.suggestion_logistique,
    },
    commande: {
      situation: statut === 'introuvable' || statut === 'autre_client' ? 'non_retrouvee' : statut,
      retenue: filtrerCommande(faits),
      numeros_non_retrouves: commande.numeros_cites.filter((numero) => !connus.has(numero)),
    },
    produits: faits.produits.map((produit) => ({
      reference: produit.reference,
      nom: produit.nom,
      prix_unitaire_eur: produit.prix_unitaire_eur,
      garantie_mois: produit.garantie_mois,
      compatible_avec: avecCompatibilites ? [...produit.compatible_avec] : [],
      cite_dans_ticket: produit.cite_dans_ticket,
      consignes: consignesPubliables(produit.reference, produit.notes_sav).filter(
        ({ usage }) => usage !== 'information' || avecInformations,
      ),
    })),
    references_inconnues: [...faits.references_inconnues],
    references_hors_commande: [...faits.references_hors_commande],
    // `enrichir()` ne retient que les dossiers de l'expéditeur.
    dossiers_sav: faits.dossiers_sav
      .filter((d) => d.concerne_la_demande || dossiersCites.includes(d.dossier_sav_id))
      .map((d) => ({
        dossier_sav_id: d.dossier_sav_id,
        date_ouverture: d.date_ouverture,
        date_cloture: d.date_cloture,
        statut: STATUTS_DOSSIER[d.statut],
        remplacement_expedie: d.statut === 'remplacement_expedie',
        numero_suivi: extraireNumeroSuivi(d),
      })),
    politique: POLITIQUE,
  };
}
