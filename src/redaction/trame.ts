import type { Ticket } from '../data/loader.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import { BrouillonSchema } from '../schemas/brouillon.ts';
import type { Brouillon } from '../schemas/brouillon.ts';
import type { CommandeDossier, DossierRedaction, LigneDossier, ProduitDossier } from './dossier.ts';

// Réponses types écrites par le code : mode mock, secours après rejet, et décision modifiée par l'humain.

export const SIGNATURE = "Cordialement,\nL'équipe SAV";

const MOIS = [
  'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
  'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
] as const;

/** `2026-11-18` → `18 novembre 2026`. */
export function formaterDate(iso: string): string {
  const [annee, mois, jour] = iso.split('-').map(Number) as [number, number, number];
  return `${jour === 1 ? '1er' : jour} ${MOIS[mois - 1]} ${annee}`;
}

/** Ce que le code pose autour du corps, avec la signature. */
export const composerEntete = (ticket: Pick<Ticket, 'expediteur' | 'objet'>, client: FaitsEnrichis['client']) => ({
  destinataire: ticket.expediteur,
  objet: /^\s*re\s*:/i.test(ticket.objet) ? ticket.objet : `Re: ${ticket.objet}`,
  salutation: client ? `Bonjour ${client.prenom} ${client.nom},` : 'Bonjour,',
});

/** Pose l'en-tête, la salutation et la signature ; le corps n'est jamais retouché. */
export function assembler(
  ticket: Pick<Ticket, 'expediteur' | 'objet'>,
  client: FaitsEnrichis['client'],
  corps: string,
): Brouillon {
  const { destinataire, objet, salutation } = composerEntete(ticket, client);
  return BrouillonSchema.parse({
    destinataire,
    objet,
    corps,
    texte_complet: `${salutation}\n\n${corps}\n\n${SIGNATURE}`,
  });
}

const enumerer = (elements: readonly string[]): string =>
  elements.length < 2 ? (elements[0] ?? '') : `${elements.slice(0, -1).join(', ')} et ${elements.at(-1)}`;

const nommer = ({ nom, reference }: ProduitDossier): string => `« ${nom} » (${reference})`;

const lignesEnCause = (commande: CommandeDossier | null): LigneDossier[] =>
  commande?.lignes.filter((ligne) => ligne.en_cause) ?? [];

function accuserReception({ commande, produits }: DossierRedaction): string {
  const { retenue } = commande;
  if (!retenue) return 'Nous avons bien reçu votre message et vous en remercions.';
  const references = new Set(lignesEnCause(retenue).map(({ reference }) => reference));
  const noms = produits.filter((p) => references.has(p.reference)).map(nommer);
  const objet = noms.length > 0 ? ` (${noms.length > 1 ? 'articles' : 'article'} ${enumerer(noms)})` : '';
  return `Nous avons bien reçu votre message au sujet de la commande ${retenue.numero_commande}${objet} et vous en remercions.`;
}

/** Fin de garantie commune aux lignes en cause ; `null` si elles diffèrent ou si elle est inconnue. */
function garantieCommune(commande: CommandeDossier | null): { fin: string; active: boolean } | null {
  const garanties = lignesEnCause(commande).map(({ garantie }) => garantie);
  const premiere = garanties[0];
  if (!premiere || garanties.some((g) => g?.date_fin !== premiere.date_fin)) return null;
  return { fin: formaterDate(premiere.date_fin), active: premiere.active };
}

function trameGarantie(dossier: DossierRedaction): string[] {
  const garantie = garantieCommune(dossier.commande.retenue);
  const mois = dossier.politique.garantie_mois;
  const position = !garantie
    ? 'Nous prenons en charge votre demande au titre de la garantie.'
    : garantie.active
      ? `La garantie de ${mois} mois est valable jusqu'au ${garantie.fin} inclus : nous prenons en charge votre demande à ce titre.`
      : `La garantie de ${mois} mois a pris fin le ${garantie.fin}. À titre exceptionnel, nous prenons tout de même en charge votre demande.`;
  return [
    accuserReception(dossier),
    `Nous sommes désolés pour ce désagrément. ${position}`,
    'Nous vous préciserons la suite donnée à votre dossier dans un prochain message.',
  ];
}

const trameLivraison = (dossier: DossierRedaction): string[] => [
  accuserReception(dossier),
  'Nous sommes désolés que votre livraison ne se soit pas déroulée comme prévu. Nous prenons en charge cet incident, à nos frais.',
  'Nous vous préciserons la suite donnée à votre dossier dans un prochain message.',
];

function trameRetractation(dossier: DossierRedaction): string[] {
  const { commande, politique, produits } = dossier;
  const retractation = commande.retenue?.retractation ?? null;
  const delai = politique.retractation_jours;
  const position = !retractation
    ? 'Nous acceptons votre demande de retour.'
    : retractation.dans_delai
      ? `Votre demande du ${formaterDate(dossier.date_ticket)} respecte le délai de rétractation de ${delai} jours, valable jusqu'au ${formaterDate(retractation.date_limite)} inclus : nous acceptons votre retour.`
      : `Le délai de rétractation de ${delai} jours a pris fin le ${formaterDate(retractation.date_limite)}. À titre exceptionnel, nous acceptons tout de même votre retour.`;

  const enCause = new Set(lignesEnCause(commande.retenue).map(({ reference }) => reference));
  const consignes = produits
    .filter((p) => enCause.has(p.reference))
    .flatMap((p) => p.consignes.filter(({ usage }) => usage === 'retour').map(({ texte }) => `- ${p.reference} : ${texte}`));
  return [
    accuserReception(dossier),
    position,
    "L'article doit nous être retourné intact et complet, de préférence dans son emballage d'origine. Les modalités de retour vous seront communiquées dans un prochain message.",
    ...(consignes.length > 0 ? [`À noter pour ce retour :\n${consignes.join('\n')}`] : []),
    `Le remboursement est déclenché sous ${politique.remboursement_jours_ouvres} jours ouvrés après réception conforme du colis retour.`,
  ];
}

function motiverRefus({ commande, decision, politique }: DossierRedaction): string {
  const retractation = commande.retenue?.retractation;
  const garantie = garantieCommune(commande.retenue);
  const horsDelai =
    retractation?.dans_delai === false
      ? `Le délai de rétractation de ${politique.retractation_jours} jours après la livraison a pris fin le ${formaterDate(retractation.date_limite)}.`
      : null;
  const horsGarantie =
    garantie?.active === false
      ? `La garantie de ${politique.garantie_mois} mois a pris fin le ${garantie.fin}.`
      : null;
  return (
    (decision.categorie === 'RETRACTATION' ? (horsDelai ?? horsGarantie) : (horsGarantie ?? horsDelai)) ??
    `Elle ne remplit pas les conditions de notre politique SAV : ${politique.retractation_jours} jours après la livraison pour une rétractation, ${politique.garantie_mois} mois pour la garantie.`
  );
}

const trameRefus = (dossier: DossierRedaction): string[] => [
  accuserReception(dossier),
  `Après vérification, nous ne pouvons pas donner une suite favorable à votre demande. ${motiverRefus(dossier)}`,
  'Nous comprenons votre déception et restons disponibles pour toute question.',
];

const CHAMPS: Readonly<Record<string, string>> = {
  numero_commande: 'le numéro de votre commande, indiqué sur votre facture',
  reference_produit: "la référence du produit, indiquée sur votre facture ou sur l'étiquette",
  objet_demande: "l'objet précis de votre demande",
  date_achat: "la date d'achat",
  photo_constat: 'une photo montrant le problème constaté',
};

function tramePrecisions({ commande, decision, references_inconnues }: DossierRedaction): string[] {
  const nonRetrouves = [
    ...references_inconnues.map((reference) => `la référence ${reference}`),
    ...commande.numeros_non_retrouves.map((numero) => `la commande ${numero}`),
  ];
  // Une décision reclassée par l'humain n'a pas de champ manquant : on demande l'essentiel.
  const demandes =
    decision.champs_manquants.length > 0 ? decision.champs_manquants : ['numero_commande', 'reference_produit'];
  const libelles = new Set(demandes.map((champ) => CHAMPS[champ] ?? `l'information suivante : ${champ.replaceAll('_', ' ')}`));
  return [
    'Nous avons bien reçu votre message et vous en remercions.',
    ...(nonRetrouves.length > 0
      ? [`Nous n'avons pas retrouvé ${nonRetrouves.join(' ni ')} à partir des éléments transmis.`]
      : []),
    `Afin d'étudier votre demande, merci de nous indiquer :\n${[...libelles].map((l) => `- ${l}`).join('\n')}`,
    'Dès réception de ces éléments, nous pourrons examiner votre situation.',
  ];
}

const trameEscalade = (dossier: DossierRedaction): string[] => [
  accuserReception(dossier),
  ...dossier.dossiers_sav.map((d) => `Situation actuelle de votre dossier ${d.dossier_sav_id} : ${d.statut}.`),
  'Nous comprenons votre mécontentement et transmettons votre demande à un responsable, qui étudiera votre situation et vous répondra.',
];

function trameDoublon(dossier: DossierRedaction): string[] {
  const expedie = dossier.dossiers_sav.find((d) => d.remplacement_expedie);
  if (!expedie) {
    return [
      accuserReception(dossier),
      "Votre demande est déjà enregistrée dans nos services : il n'est pas nécessaire de nous la transmettre à nouveau.",
    ];
  }
  const suivi = expedie.numero_suivi
    ? ` Vous pouvez suivre son acheminement avec le numéro de suivi ${expedie.numero_suivi}.`
    : '';
  return [
    accuserReception(dossier),
    `Votre demande a déjà été traitée dans le dossier ${expedie.dossier_sav_id} : la prise en charge sous garantie est validée et un article de remplacement a été expédié.${suivi}`,
    "Aucun nouvel envoi n'est donc nécessaire.",
  ];
}

function trameInformation(dossier: DossierRedaction): string[] {
  const { commande, politique, produits } = dossier;
  const cites = produits.filter((p) => p.cite_dans_ticket);
  const compatibilites = cites.flatMap((a, index) =>
    cites.slice(index + 1).map((b) =>
      a.compatible_avec.includes(b.reference) || b.compatible_avec.includes(a.reference)
        ? `${nommer(a)} et ${nommer(b)} sont compatibles.`
        : `La compatibilité entre ${nommer(a)} et ${nommer(b)} n'est pas indiquée dans notre catalogue.`,
    ),
  );
  const consignes = cites.flatMap((p) =>
    p.consignes.filter(({ usage }) => usage === 'information').map(({ texte }) => `${nommer(p)} : ${texte}`),
  );
  const conditions = commande.retenue
    ? `La facture de la commande ${commande.retenue.numero_commande} porte la référence ${commande.retenue.facture_id}.`
    : `Nos articles sont garantis ${politique.garantie_mois} mois. Vous disposez de ${politique.retractation_jours} jours après la livraison pour vous rétracter.`;
  return [
    accuserReception(dossier),
    `Voici les informations dont nous disposons :\n${[...compatibilites, ...consignes, conditions].map((l) => `- ${l}`).join('\n')}`,
    'Si ce message ne répond pas à toutes vos questions, merci de nous le signaler.',
  ];
}

/** Corps de la réponse type ; `null` pour un classement sans suite (`sans_objet`). */
export function redigerTrame(dossier: DossierRedaction): string | null {
  const paragraphes = (): string[] | null => {
    switch (dossier.decision.type_action) {
      case 'PRISE_EN_CHARGE_GARANTIE':
        return trameGarantie(dossier);
      case 'PRISE_EN_CHARGE_LIVRAISON':
        return trameLivraison(dossier);
      case 'PROCEDURE_RETRACTATION':
        return trameRetractation(dossier);
      case 'REFUS_HORS_POLITIQUE':
        return trameRefus(dossier);
      case 'DEMANDE_PRECISIONS':
        return tramePrecisions(dossier);
      case 'ESCALADE_RECLAMATION':
        return trameEscalade(dossier);
      case 'INFORMATION_DOUBLON':
        return trameDoublon(dossier);
      case 'REPONSE_INFORMATION':
        return trameInformation(dossier);
      case 'CLASSEMENT_SANS_SUITE':
        return null;
    }
  };
  return paragraphes()?.join('\n\n') ?? null;
}
