import { DELAI_RETRACTATION_JOURS } from '../enrichissement/enrichir.ts';
import type {
  FaitsCommande,
  FaitsEnrichis,
  FaitsGarantie,
  FicheProduit,
  SourceConsultee,
} from '../enrichissement/enrichir.ts';
import { filtrer } from '../redaction/dossier.ts';
import { composerEntete, redigerTrame, SIGNATURE } from '../redaction/trame.ts';
import type { Ticket } from '../data/loader.ts';
import { CodeControleSchema } from '../schemas/brouillon.ts';
import type { CodeControle, Constat, EntreeBrouillon } from '../schemas/brouillon.ts';
import type { Decision } from '../schemas/decision.ts';
import type { QualificationRevue } from '../schemas/journal.ts';
import type { ResolutionSav } from '../schemas/referentiel.ts';

// Fonctions pures : elles mettent en mots les faits déjà calculés, sans rien recalculer ni juger.
// Les textes sont bruts : l'échappement revient à l'affichage (textContent).

export type Source = SourceConsultee['source'];

export interface LigneFait {
  readonly libelle: string;
  readonly valeur: string;
  /** Aide visuelle ; le texte porte toujours l'information à lui seul. */
  readonly ton: 'neutre' | 'favorable' | 'alerte';
}

export interface SectionFaits {
  readonly titre: string;
  /** Fichiers du référentiel dont proviennent les lignes. */
  readonly sources: readonly Source[];
  readonly lignes: readonly LigneFait[];
}

const ligne = (libelle: string, valeur: string, ton: LigneFait['ton'] = 'neutre'): LigneFait => ({
  libelle,
  valeur,
  ton,
});

/** AAAA-MM-JJ vers JJ/MM/AAAA. */
const dateFr = (iso: string): string => iso.split('-').reverse().join('/');
const prixFr = (montant: number): string => `${montant.toFixed(2).replace('.', ',')} €`;
const pluriel = (nombre: number, mot: string): string => `${nombre} ${mot}${nombre > 1 ? 's' : ''}`;

const STATUTS_LIVRAISON: Record<FaitsCommande['statut'], string> = {
  livree: 'Livrée',
  retournee: 'Retournée',
  en_transit_bloque: 'Bloquée en transit',
};

const STATUTS_DOSSIER: Record<ResolutionSav['statut'], string> = {
  cloture: 'Clôturé',
  remboursement_en_retard: 'Remboursement en retard',
  en_attente_traitement: 'En attente de traitement',
  refuse_hors_garantie: 'Refusé, hors garantie',
  expedition_en_retard: 'Expédition en retard',
  remplacement_expedie: 'Remplacement expédié',
};

function presenterClient({ client }: FaitsEnrichis): LigneFait[] {
  if (!client) return [ligne('Client', 'Adresse de l’expéditeur inconnue', 'alerte')];
  return [ligne('Client', `${client.prenom} ${client.nom} (${client.client_id})`)];
}

function presenterRattachement({ commande, sources_consultees }: FaitsEnrichis): LigneFait {
  const { statut, retenue, numeros_cites, candidates } = commande;
  const cites = numeros_cites.join(', ');
  const numero = retenue?.numero_commande ?? '';
  switch (statut) {
    case 'citee':
      return ligne('Commande', `${numero}, citée par le client`, 'favorable');
    case 'deduite':
      return ligne(
        'Commande',
        `${numero}, déduite : seule commande du client contenant un produit cité`,
        'favorable',
      );
    case 'ambigue':
      return ligne('Commande', `Ambiguë, aucune retenue. Possibles : ${candidates.join(', ')}`, 'alerte');
    case 'introuvable':
      return ligne('Commande', `${cites} : introuvable dans le référentiel`, 'alerte');
    case 'autre_client':
      return ligne('Commande', `${cites} : non rattachée à l’expéditeur, aucun détail affiché`, 'alerte');
    case 'non_identifiee': {
      const consultee = sources_consultees.some(({ source }) => source === 'commandes');
      const possibles = candidates.length > 0 ? `. Possible : ${candidates.join(', ')}` : '';
      return ligne(
        'Commande',
        consultee ? `Non identifiée${possibles}` : 'Non recherchée : client inconnu et aucun numéro cité',
        'alerte',
      );
    }
  }
}

function decrireLivraison({ date_livraison, retractation }: FaitsCommande): string {
  if (date_livraison === null) return 'Non livrée';
  return `${dateFr(date_livraison)}${retractation ? '' : ' (après la date du ticket)'}`;
}

function presenterCommande(faits: FaitsEnrichis): LigneFait[] {
  const { retenue } = faits.commande;
  const lignes = [presenterRattachement(faits)];
  if (!retenue) return lignes;
  return [
    ...lignes,
    ligne(
      'Statut',
      STATUTS_LIVRAISON[retenue.statut],
      retenue.statut === 'en_transit_bloque' ? 'alerte' : 'neutre',
    ),
    ligne('Achat', dateFr(retenue.date_achat)),
    ligne('Livraison', decrireLivraison(retenue)),
    ligne('Transporteur', retenue.transporteur),
    ligne('Facture', retenue.facture_id),
    ...retenue.lignes.map(({ reference, quantite, prix_unitaire_eur }) =>
      ligne('Article commandé', `${quantite} × ${reference} à ${prixFr(prix_unitaire_eur)}`),
    ),
  ];
}

const SANS_COMMANDE = 'Non calculable : aucune commande retenue';

function presenterRetractation({ commande: { retenue } }: FaitsEnrichis): LigneFait[] {
  const libelle = `Délai de ${DELAI_RETRACTATION_JOURS} jours`;
  if (!retenue) return [ligne(libelle, SANS_COMMANDE)];
  if (!retenue.retractation) return [ligne(libelle, 'Non calculable : commande non livrée à la date du ticket')];
  const { jours_depuis_livraison, date_limite, dans_delai } = retenue.retractation;
  const ecoules = `${pluriel(jours_depuis_livraison, 'jour')} depuis la livraison`;
  return [
    dans_delai
      ? ligne(libelle, `Respecté : ${ecoules}, limite le ${dateFr(date_limite)} inclus`, 'favorable')
      : ligne(libelle, `Dépassé : ${ecoules}, limite le ${dateFr(date_limite)}`, 'alerte'),
  ];
}

function decrireGarantie(reference: string, garantie: FaitsGarantie | null): LigneFait {
  if (!garantie) return ligne(reference, 'Non calculable : référence absente du catalogue', 'alerte');
  const { active, base, date_fin, date_reference } = garantie;
  const depart =
    base === 'livraison'
      ? `calculée depuis la livraison du ${dateFr(date_reference)}`
      : `calculée depuis l’achat du ${dateFr(date_reference)}, faute de livraison à la date du ticket`;
  return active
    ? ligne(reference, `Active jusqu’au ${dateFr(date_fin)} inclus, ${depart}`, 'favorable')
    : ligne(reference, `Expirée, dernier jour couvert le ${dateFr(date_fin)}, ${depart}`, 'alerte');
}

function presenterGarantie({ commande: { retenue } }: FaitsEnrichis): LigneFait[] {
  if (!retenue) return [ligne('Garantie', SANS_COMMANDE)];
  return retenue.lignes.map(({ reference, garantie }) => decrireGarantie(reference, garantie));
}

function decrireProduit(produit: FicheProduit): LigneFait[] {
  const { reference, compatible_avec, notes_sav } = produit;
  const details = [
    produit.nom,
    prixFr(produit.prix_unitaire_eur),
    `garantie ${produit.garantie_mois} mois`,
    `stock : ${produit.stock_disponible}`,
    `taux SAV : ${String(produit.taux_sav_pourcent).replace('.', ',')} %`,
    ...(produit.fragile ? ['fragile'] : []),
    produit.cite_dans_ticket ? 'cité dans le ticket' : 'non cité, présent dans la commande',
  ];
  return [
    ligne(reference, details.join(' · ')),
    ...(compatible_avec.length > 0 ? [ligne(`${reference}, compatible avec`, compatible_avec.join(', '))] : []),
    ...(notes_sav.trim() === '' ? [] : [ligne(`${reference}, note SAV`, notes_sav)]),
  ];
}

function presenterProduits({ produits, references_inconnues, references_hors_commande }: FaitsEnrichis): LigneFait[] {
  const lignes = [
    ...references_inconnues.map((ref) => ligne(ref, 'Référence inconnue, absente du catalogue', 'alerte')),
    ...references_hors_commande.map((ref) => ligne(ref, 'Citée, mais absente de la commande retenue', 'alerte')),
    ...produits.flatMap(decrireProduit),
  ];
  return lignes.length > 0 ? lignes : [ligne('Produits', 'Aucune référence citée')];
}

function presenterDossiers({ client, dossiers_sav, doublons_expedition }: FaitsEnrichis): LigneFait[] {
  if (!client) return [ligne('Dossiers', 'Non recherchés : client inconnu')];
  if (dossiers_sav.length === 0) return [ligne('Dossiers', 'Aucun dossier SAV pour ce client')];
  return [
    ...doublons_expedition.map((id) =>
      ligne('Doublon', `Remplacement déjà expédié pour cette demande (${id})`, 'alerte'),
    ),
    ...dossiers_sav.map((dossier) => {
      const details = [
        STATUTS_DOSSIER[dossier.statut],
        dossier.concerne_la_demande ? 'concerne cette demande' : 'sans lien établi avec cette demande',
        `commande ${dossier.numero_commande}, ${dossier.reference_produit}`,
        `ouvert le ${dateFr(dossier.date_ouverture)}`,
        ...(dossier.date_cloture === null ? [] : [`clos le ${dateFr(dossier.date_cloture)}`]),
        pluriel(dossier.nb_relances_client, 'relance'),
      ];
      return ligne(dossier.dossier_sav_id, `${details.join(' · ')}. ${dossier.resolution}`);
    }),
  ];
}

/** Mêmes libellés que les listes de src/demo/public/index.html ; un test vérifie l'accord. */
export const LIBELLES_CODES: Readonly<Record<Decision['categorie'] | Decision['type_action'], string>> = {
  SAV_PANNE: 'Panne',
  RETRACTATION: 'Rétractation',
  LIVRAISON: 'Livraison',
  DEMANDE_INFO: 'Demande d’information',
  RECLAMATION: 'Réclamation',
  A_QUALIFIER: 'À qualifier',
  PRISE_EN_CHARGE_GARANTIE: 'Prise en charge sous garantie',
  PROCEDURE_RETRACTATION: 'Procédure de rétractation',
  PRISE_EN_CHARGE_LIVRAISON: 'Prise en charge livraison',
  REPONSE_INFORMATION: 'Réponse d’information',
  ESCALADE_RECLAMATION: 'Escalade de la réclamation',
  REFUS_HORS_POLITIQUE: 'Refus hors politique',
  DEMANDE_PRECISIONS: 'Demande de précisions',
  CLASSEMENT_SANS_SUITE: 'Classement sans suite',
  INFORMATION_DOUBLON: 'Information de doublon',
};

const LIBELLES_CHAMPS: Readonly<Record<string, string>> = {
  categorie: 'Catégorie',
  niveau_mecontentement: 'Mécontentement',
  type_action: 'Action',
  suggestion_logistique: 'Suggestion logistique',
  justification: 'Justification',
  motif: 'Motif',
  corps: 'Corps de la réponse',
  objet: 'Objet',
  destinataire: 'Destinataire',
  origine: 'Origine du texte',
  qualification_revue: 'Qualification',
  eliminatoires: 'Critères éliminatoires',
  cause_rejet: 'Cause du rejet',
  reponse: 'Réponse',
};

const LIBELLES_CONTROLES: Readonly<Record<CodeControle, string>> = {
  format: 'Format',
  salutation_double: 'Salutation en double',
  signature_double: 'Signature en double',
  contact: 'Coordonnées',
  autre_client: 'Autre client',
  information_interne: 'Information interne',
  fuite_prompt: 'Extrait du prompt',
  identifiant_non_ancre: 'Identifiant absent du dossier',
  valeur_non_ancree: 'Valeur absente du dossier',
  coherence_action: 'Cohérence avec l’action',
  forme_a_relire: 'À relire',
};

/** Mêmes libellés que les choix de src/demo/public/index.html ; un test vérifie l'accord. */
export const LIBELLES_QUALIFICATIONS: Readonly<Record<QualificationRevue, string>> = {
  VALIDE_SANS_CORRECTION: 'Validé sans correction',
  VALIDE_AVEC_CORRECTION_MINEURE: 'Validé avec correction mineure',
  VALIDE_AVEC_CORRECTION_MAJEURE: 'Validé avec correction majeure',
  REJETE: 'Brouillon rejeté',
};

/** Fragments techniques des contrôles partagés avec l'agent, dont les messages ne changent pas. */
const FRAGMENTS: readonly (readonly [string, string])[] = [
  ['infos_manquantes = true', 'des informations manquent'],
  ['aucune commande retenue (introuvable)', 'aucune commande retenue (numéro introuvable)'],
  ['aucune commande retenue (ambigue)', 'aucune commande retenue (plusieurs possibles)'],
  ['aucune commande retenue (autre_client)', 'aucune commande retenue (non rattachée à l’expéditeur)'],
  ['aucune commande retenue (non_identifiee)', 'aucune commande retenue (non identifiée)'],
];

/** Met un motif de blocage en mots du métier ; le code d'une valeur reste entre parenthèses. */
export function presenterErreur(erreur: string): string {
  const traduite = FRAGMENTS.reduce((texte, [code, mots]) => texte.replace(code, mots), erreur);
  const codes: Readonly<Record<string, string>> = { ...LIBELLES_CODES, ...LIBELLES_QUALIFICATIONS };
  const champs: Readonly<Record<string, string>> = { ...LIBELLES_CHAMPS, ...LIBELLES_CONTROLES };
  return traduite
    .replace(/^([a-z_]+) : /, (prefixe, champ: string) =>
      Object.hasOwn(champs, champ) ? `${champs[champ]} : ` : prefixe,
    )
    .replace(/\b[A-Z]+(?:_[A-Z]+)*\b/g, (code) =>
      Object.hasOwn(codes, code) ? `«\u00a0${codes[code]}\u00a0» (${code})` : code,
    );
}

export const presenterConstat = ({ code, message, extrait }: Constat): string =>
  `${LIBELLES_CONTROLES[code]} : ${message}${extrait ? ` (« ${extrait} »)` : ''}`;

const MOTIFS_REJET: Readonly<Record<Extract<EntreeBrouillon, { statut: 'rejete' }>['motif'], string>> = {
  json_invalide: 'Sortie du modèle illisible',
  schema_invalide: 'Sortie du modèle non conforme',
  reponse_incomplete: 'Réponse du modèle incomplète',
  controle_brouillon: 'Texte bloqué par les contrôles',
  erreur_fournisseur: 'Erreur technique du fournisseur',
  plafond_cout: 'Plafond de coût atteint',
};

/**
 * Contrôles en cause dans un brouillon rejeté. Les erreurs journalisées peuvent citer la sortie brute :
 * seuls les noms des contrôles sont repris, jamais un message ni un extrait.
 */
function nommerControles(erreurs: readonly string[]): string[] {
  const codes = CodeControleSchema.options.filter((code) =>
    erreurs.some((erreur) => erreur.replace(/^appel \d+ : /, '').startsWith(`${code} : `)),
  );
  return codes.map((code) => LIBELLES_CONTROLES[code]);
}

/** Ce que l'interface affiche d'un brouillon ; champs nommés un à un, sans la sortie brute du modèle. */
export function presenterBrouillon(entree: EntreeBrouillon, ticket: Ticket, faits: FaitsEnrichis, decision: Decision) {
  return {
    statut: entree.statut,
    execution_id: entree.execution_id,
    /** Posés par le code autour du texte, comme à l'approbation. */
    entete: { ...composerEntete(ticket, faits.client), signature: SIGNATURE },
    corps: entree.statut === 'accepte' ? entree.brouillon.corps : null,
    points_a_verifier: entree.statut === 'accepte' ? entree.points_a_verifier : [],
    avertissements: entree.statut === 'accepte' ? entree.avertissements.map(presenterConstat) : [],
    rejet:
      entree.statut === 'rejete'
        ? { motif: MOTIFS_REJET[entree.motif], controles: nommerControles(entree.erreurs) }
        : null,
    /** Réponse type pour la décision proposée ; `null` pour un classement sans suite. */
    trame: redigerTrame(filtrer(faits, decision, ticket)),
  };
}

/** Traduit les faits en sections lisibles, toujours les mêmes et dans le même ordre. */
export function presenterFaits(faits: FaitsEnrichis): SectionFaits[] {
  return [
    { titre: 'Client', sources: ['clients'], lignes: presenterClient(faits) },
    { titre: 'Commande', sources: ['commandes'], lignes: presenterCommande(faits) },
    { titre: 'Rétractation', sources: ['commandes'], lignes: presenterRetractation(faits) },
    { titre: 'Garantie', sources: ['commandes', 'produits'], lignes: presenterGarantie(faits) },
    { titre: 'Produits', sources: ['produits'], lignes: presenterProduits(faits) },
    { titre: 'Dossiers SAV', sources: ['resolutions_sav'], lignes: presenterDossiers(faits) },
  ];
}
