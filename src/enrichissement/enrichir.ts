import type { Referentiel, Ticket } from '../data/loader.ts';
import type { Commande, Produit, ResolutionSav } from '../schemas/referentiel.ts';

// Fonctions pures : la date de l'en-tête du ticket est la seule notion de « aujourd'hui ».
// Ce module établit des faits ; la catégorie et l'action relèvent du modèle.

export const DELAI_RETRACTATION_JOURS = 14;
const MS_PAR_JOUR = 86_400_000;

const enIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Nombre de jours calendaires entre deux dates AAAA-MM-JJ. */
export function joursEntre(debut: string, fin: string): number {
  return (Date.parse(fin) - Date.parse(debut)) / MS_PAR_JOUR;
}

/** Ajoute des mois calendaires, ramenés au dernier jour du mois si besoin (31/01 + 1 mois = 28 ou 29/02). */
export function ajouterMois(date: string, mois: number): string {
  const depart = new Date(date);
  const annee = depart.getUTCFullYear();
  const moisCible = depart.getUTCMonth() + mois;
  const dernierJour = new Date(Date.UTC(annee, moisCible + 1, 0)).getUTCDate();
  return enIso(Date.UTC(annee, moisCible, Math.min(depart.getUTCDate(), dernierJour)));
}

/** Nombre de mois entiers révolus entre deux dates. */
export function moisEntiersEntre(debut: string, fin: string): number {
  const [a, b] = [new Date(debut), new Date(fin)];
  const ecart = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  return ajouterMois(debut, ecart) > fin ? ecart - 1 : ecart;
}

export interface FaitsRetractation {
  readonly jours_depuis_livraison: number;
  readonly date_limite: string;
  readonly dans_delai: boolean;
}

export interface FaitsGarantie {
  readonly base: 'livraison' | 'achat';
  readonly date_reference: string;
  /** Dernier jour couvert. */
  readonly date_fin: string;
  readonly active: boolean;
  /** Indicatif : `active` dépend de `date_fin`, pas de ce nombre. */
  readonly mois_entiers: number;
}

export function calculerRetractation(dateLivraison: string, dateTicket: string): FaitsRetractation {
  const jours = joursEntre(dateLivraison, dateTicket);
  return {
    jours_depuis_livraison: jours,
    date_limite: enIso(Date.parse(dateLivraison) + DELAI_RETRACTATION_JOURS * MS_PAR_JOUR),
    dans_delai: jours <= DELAI_RETRACTATION_JOURS,
  };
}

export function calculerGarantie(
  dates: { readonly achat: string; readonly livraison: string | null },
  garantieMois: number,
  dateTicket: string,
): FaitsGarantie {
  const reference = dates.livraison ?? dates.achat;
  const fin = ajouterMois(reference, garantieMois);
  return {
    base: dates.livraison === null ? 'achat' : 'livraison',
    date_reference: reference,
    date_fin: fin,
    active: dateTicket <= fin,
    mois_entiers: moisEntiersEntre(reference, dateTicket),
  };
}

export type FicheProduit = Pick<
  Produit,
  | 'reference'
  | 'nom'
  | 'prix_unitaire_eur'
  | 'garantie_mois'
  | 'taux_sav_pourcent'
  | 'fragile'
  | 'stock_disponible'
  | 'compatible_avec'
  | 'notes_sav'
> & {
  /** `false` : produit présent seulement parce qu'il figure dans la commande retenue. */
  readonly cite_dans_ticket: boolean;
};

/**
 * - `citee` : numéro cité et rattaché à l'expéditeur ;
 * - `deduite` : non citée, mais seule commande du client contenant une référence citée ;
 * - `ambigue` : plusieurs commandes possibles, aucune retenue ;
 * - `introuvable` : numéro cité absent du référentiel ;
 * - `autre_client` : numéro cité non rattaché à l'expéditeur (aucun détail exposé) ;
 * - `non_identifiee` : rien ne permet de rattacher la demande à une commande.
 */
export type StatutCommande =
  | 'citee'
  | 'deduite'
  | 'ambigue'
  | 'introuvable'
  | 'autre_client'
  | 'non_identifiee';

export interface FaitsCommande {
  readonly numero_commande: string;
  readonly date_achat: string;
  readonly date_livraison: string | null;
  readonly statut: Commande['statut'];
  readonly transporteur: string;
  readonly facture_id: string;
  /** `null` si la commande n'est pas livrée à la date du ticket. */
  readonly retractation: FaitsRetractation | null;
  readonly lignes: readonly (Commande['lignes'][number] & {
    /** `null` si la référence est absente du catalogue. */
    readonly garantie: FaitsGarantie | null;
  })[];
}

export interface SourceConsultee {
  readonly source: 'clients' | 'commandes' | 'produits' | 'resolutions_sav';
  /** Identifiants retrouvés ; vide si la recherche n'a rien donné. */
  readonly identifiants: readonly string[];
}

export interface FaitsEnrichis {
  readonly cas_id: string;
  readonly date_ticket: string;
  /** `null` si l'adresse de l'expéditeur est inconnue. */
  readonly client: { readonly client_id: string; readonly prenom: string; readonly nom: string } | null;
  readonly commande: {
    readonly statut: StatutCommande;
    readonly numeros_cites: readonly string[];
    readonly retenue: FaitsCommande | null;
    /** Commandes du client à départager par un humain ou par le client. */
    readonly candidates: readonly string[];
  };
  readonly produits: readonly FicheProduit[];
  readonly references_inconnues: readonly string[];
  /** Références du catalogue citées, mais absentes de la commande retenue. */
  readonly references_hors_commande: readonly string[];
  readonly dossiers_sav: readonly (ResolutionSav & {
    /** Même commande, et même produit si le ticket en cite un de cette commande. */
    readonly concerne_la_demande: boolean;
  })[];
  /** Dossiers dont le remplacement est déjà expédié pour la même demande. */
  readonly doublons_expedition: readonly string[];
  /** Destiné au journal de décision (étape 5) ; une source absente n'a pas été interrogée. */
  readonly sources_consultees: readonly SourceConsultee[];
}

const unique = (valeurs: Iterable<string>): string[] => [...new Set(valeurs)];

/** Références citées, normalisées en `PR-…`, qu'elles existent ou non au catalogue. */
export function extraireReferences(texte: string): string[] {
  // Toute longueur est admise : une référence mal formée doit ressortir comme inconnue.
  return unique(Array.from(texte.matchAll(/\bPR[- ]?(\d+)\b/gi), ([, chiffres]) => `PR-${chiffres}`));
}

function extraireCitations({ objet, corps }: Ticket): { numeros: string[]; references: string[] } {
  const texte = `${objet}\n${corps}`;
  // Sans « # », le mot « commande » est exigé pour ne pas confondre avec une plage d'années.
  const numeros = texte.matchAll(/(?:#\s*|\bcommande\s+(?:n°\s*)?)(\d{4}-\d{4})(?![\d-])/gi);
  return {
    numeros: unique(Array.from(numeros, ([, numero]) => `#${numero}`)),
    references: extraireReferences(texte),
  };
}

const contient = (commande: Commande, reference: string): boolean =>
  commande.lignes.some((ligne) => ligne.reference === reference);

function resoudreCommande(
  numerosCites: readonly string[],
  referencesConnues: readonly string[],
  commandes: readonly Commande[],
  clientId: string | undefined,
): { statut: StatutCommande; retenue: Commande | null; candidates: readonly Commande[] } {
  const duClient = commandes.filter((commande) => commande.client_id === clientId);

  if (numerosCites.length > 0) {
    const [premiere, ...autres] = duClient.filter((c) => numerosCites.includes(c.numero_commande));
    if (premiere && autres.length > 0) {
      return { statut: 'ambigue', retenue: null, candidates: [premiere, ...autres] };
    }
    if (premiere) return { statut: 'citee', retenue: premiere, candidates: [] };
    // Un numéro cité mais non rattaché n'est jamais remplacé par une autre commande du client.
    const existe = commandes.some((c) => numerosCites.includes(c.numero_commande));
    return { statut: existe ? 'autre_client' : 'introuvable', retenue: null, candidates: [] };
  }

  const correspondantes = duClient.filter((c) => referencesConnues.some((ref) => contient(c, ref)));
  const [seule, ...autres] = correspondantes;
  if (seule && autres.length === 0) return { statut: 'deduite', retenue: seule, candidates: [] };
  if (seule) return { statut: 'ambigue', retenue: null, candidates: correspondantes };
  return { statut: duClient.length > 1 ? 'ambigue' : 'non_identifiee', retenue: null, candidates: duClient };
}

function decrireCommande(commande: Commande, produits: readonly Produit[], dateTicket: string): FaitsCommande {
  const { numero_commande, date_achat, date_livraison, statut, transporteur, facture_id } = commande;
  // Une livraison postérieure au ticket n'a pas encore eu lieu du point de vue du client.
  const livraison = date_livraison !== null && date_livraison <= dateTicket ? date_livraison : null;
  return {
    numero_commande,
    date_achat,
    date_livraison,
    statut,
    transporteur,
    facture_id,
    retractation: livraison === null ? null : calculerRetractation(livraison, dateTicket),
    lignes: commande.lignes.map((ligne) => {
      const produit = produits.find((p) => p.reference === ligne.reference);
      return {
        ...ligne,
        garantie: produit
          ? calculerGarantie({ achat: date_achat, livraison }, produit.garantie_mois, dateTicket)
          : null,
      };
    }),
  };
}

function decrireProduit(produit: Produit, cite: boolean): FicheProduit {
  return {
    reference: produit.reference,
    nom: produit.nom,
    prix_unitaire_eur: produit.prix_unitaire_eur,
    garantie_mois: produit.garantie_mois,
    taux_sav_pourcent: produit.taux_sav_pourcent,
    fragile: produit.fragile,
    stock_disponible: produit.stock_disponible,
    compatible_avec: produit.compatible_avec,
    notes_sav: produit.notes_sav,
    cite_dans_ticket: cite,
  };
}

export function enrichir(ticket: Ticket, referentiel: Referentiel): FaitsEnrichis {
  const { numeros, references } = extraireCitations(ticket);
  const email = ticket.expediteur.toLowerCase();
  const client = referentiel.clients.find((c) => c.email.toLowerCase() === email);

  const auCatalogue = (reference: string) => referentiel.produits.some((p) => p.reference === reference);
  const connues = references.filter(auCatalogue);
  const { statut, retenue, candidates } = resoudreCommande(
    numeros,
    connues,
    referentiel.commandes,
    client?.client_id,
  );

  const aDecrire = unique([...references, ...(retenue?.lignes.map((ligne) => ligne.reference) ?? [])]);
  const produits = aDecrire.flatMap((reference) => {
    const produit = referentiel.produits.find((p) => p.reference === reference);
    return produit ? [decrireProduit(produit, references.includes(reference))] : [];
  });

  const citeesDansCommande = retenue ? connues.filter((ref) => contient(retenue, ref)) : [];
  const dossiers = referentiel.resolutions
    .filter((dossier) => dossier.client_id === client?.client_id)
    .map((dossier) => ({
      ...dossier,
      concerne_la_demande:
        dossier.numero_commande === retenue?.numero_commande &&
        (citeesDansCommande.length === 0 || citeesDansCommande.includes(dossier.reference_produit)),
    }));

  const sources: SourceConsultee[] = [
    { source: 'clients', identifiants: client ? [client.client_id] : [] },
  ];
  if (client || numeros.length > 0) {
    const trouvees = retenue ? [retenue] : candidates;
    sources.push({ source: 'commandes', identifiants: trouvees.map((c) => c.numero_commande) });
  }
  if (aDecrire.length > 0) {
    sources.push({ source: 'produits', identifiants: produits.map((p) => p.reference) });
  }
  if (client) {
    sources.push({ source: 'resolutions_sav', identifiants: dossiers.map((d) => d.dossier_sav_id) });
  }

  return {
    cas_id: ticket.id,
    date_ticket: ticket.date,
    client: client ? { client_id: client.client_id, prenom: client.prenom, nom: client.nom } : null,
    commande: {
      statut,
      numeros_cites: numeros,
      retenue: retenue ? decrireCommande(retenue, referentiel.produits, ticket.date) : null,
      candidates: candidates.map((c) => c.numero_commande),
    },
    produits,
    references_inconnues: references.filter((reference) => !auCatalogue(reference)),
    references_hors_commande: retenue ? connues.filter((ref) => !contient(retenue, ref)) : [],
    dossiers_sav: dossiers,
    doublons_expedition: dossiers
      .filter((d) => d.concerne_la_demande && d.statut === 'remplacement_expedie')
      .map((d) => d.dossier_sav_id),
    sources_consultees: sources,
  };
}
