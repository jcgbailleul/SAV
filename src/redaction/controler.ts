import type { Referentiel, Ticket } from '../data/loader.ts';
import type { CodeControle, Constat, ResultatControle } from '../schemas/brouillon.ts';
import type { Decision } from '../schemas/decision.ts';
import { NOTES_CLASSEES, POLITIQUE } from './dossier.ts';
import type { DossierRedaction } from './dossier.ts';
import { redigerTrame } from './trame.ts';

// Fonctions pures. Ces règles ne comprennent pas le sens d'une phrase : elles précèdent la revue humaine
// sans la remplacer. Les messages repartent vers le modèle : ils ne révèlent jamais le contenu du référentiel.

export type Origine = 'modele' | 'humain';

export interface ContexteControle {
  readonly origine: Origine;
  readonly dossier: DossierRedaction;
  readonly ticket: Ticket;
  readonly referentiel: Referentiel;
  /** Texte du prompt de rédaction ; ignoré pour un texte humain. */
  readonly prompt?: string | undefined;
}

const LONGUEUR_MIN = 80;
const LONGUEUR_MAX = 2000;

/** Codes toujours bloquants, même pour un texte humain. */
const BLOQUANTS_HUMAIN: readonly CodeControle[] = [
  'format',
  'salutation_double',
  'signature_double',
  'autre_client',
  'information_interne',
  'identifiant_non_ancre',
];

// ---------------------------------------------------------------------------------------------
// Normalisation et lecture des valeurs

/** Sans accents ni majuscules, à longueur constante : les positions restent celles du texte d'origine. */
function normaliser(texte: string): string {
  return Array.from({ length: texte.length }, (_, i) => {
    const c = texte[i]!;
    if (/[\u2018\u2019\u02bc]/.test(c)) return "'";
    if (/[\u2010-\u2015]/.test(c)) return '-';
    if (/[\u00a0\u2009\u202f]/.test(c)) return ' ';
    const base = c.normalize('NFD')[0]!.toLowerCase();
    return base.length === 1 ? base : c;
  }).join('');
}

// Jetons neutres : ils gardent la longueur du passage masqué.
const JETON_PRODUIT = '\ue001';
const JETON_ID = '\ue002';
const JETON_DATE = '\ue003';
const JETON_VALEUR = '\ue004';
const JETON_CONTACT = '\ue005';

interface Valeur {
  readonly valeur: string;
  readonly extrait: string;
  readonly index: number;
}

interface DateLue extends Omit<Valeur, 'valeur'> {
  readonly jourMois: string;
  /** `null` si l'année est omise. */
  readonly annee: string | null;
}

interface Analyse {
  readonly contacts: readonly Valeur[];
  readonly identifiants: readonly Valeur[];
  readonly dates: readonly DateLue[];
  readonly montants: readonly Valeur[];
  readonly durees: readonly Valeur[];
  /** Texte normalisé où chaque valeur lue est remplacée par un jeton. */
  readonly masque: string;
}

const MOIS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];

const NOMBRES: Readonly<Record<string, number>> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, 'vingt-quatre': 24,
  trente: 30, 'trente-six': 36, 'quarante-huit': 48, soixante: 60, 'soixante-douze': 72, cent: 100,
};
const NOMBRE = `(?:\\d+|${Object.keys(NOMBRES).sort((a, b) => b.length - a.length).join('|')})`;
const lireNombre = (texte: string): number => NOMBRES[texte] ?? Number(texte);

const CONTACTS =
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|https?:\/\/\S+|\bwww\.\S+|\b[a-z\d-]+\.(?:com|fr|net|org|eu|io)\b\S*|(?<!\d)(?:\+33|0033|0)[ .-]?[1-9](?:[ .-]?\d{2}){4}(?!\d)/g;

// Le dernier motif couvre tout numéro de suivi, quel que soit le transporteur.
const IDENTIFIANTS =
  /\b(?:pr[- ]?\d+|(?:fac|sav|cli)[- ]?\d[\d-]*)\b|#\s*\d[\d-]{3,}|\bn°\s*\d[\d-]{3,}|(?<![\d-])\d{4}-\d{4}(?![\d-])|(?<![\p{L}\d-])(?=[a-z\d-]*\d{6})[a-z\d][a-z\d-]{7,}(?![\p{L}\d])/gu;

function normaliserIdentifiant(brut: string): string {
  const propre = brut.replace(/-+$/, '');
  const prefixe = /^(pr|fac|sav|cli)[- ]?(\d.*)$/.exec(propre);
  if (prefixe) return `${prefixe[1]!.toUpperCase()}-${prefixe[2]}`;
  const commande = /^(?:#|n°)?\s*(\d{4}-\d{4})$/.exec(propre) ?? /^(?:#|n°)\s*(.+)$/.exec(propre);
  return commande ? `#${commande[1]}` : propre.toUpperCase();
}

const DATES = [
  /(?<!\d)(?<annee>\d{4})-(?<mois>\d{2})-(?<jour>\d{2})(?!\d)/g,
  /(?<!\d)(?<jour>\d{1,2})[/.-](?<mois>\d{1,2})[/.-](?<annee>\d{4}|\d{2})(?!\d)/g,
  new RegExp(`(?<!\\d)(?<jour>\\d{1,2})(?:er)?\\s+(?<mois>${MOIS.join('|')})\\b(?:\\s+(?<annee>\\d{4})(?!\\d))?`, 'g'),
  /(?<![\d/])(?<jour>\d{2})\/(?<mois>\d{2})(?![\d/])/g,
];

const MONTANTS = new RegExp(
  `(?<!\\d)(?:(?<entier>\\d{1,3}(?:[ .]\\d{3})+|\\d+)(?:[.,](?<cents>\\d{1,2}))?|\\b(?<mot>${NOMBRE}))\\s*(?:€\\s?(?<suite>\\d{2})?(?!\\d)|(?:euros?|eur)\\b)|€\\s*(?<apres>\\d+(?:[.,]\\d{1,2})?)`,
  'g',
);
const POURCENTAGES = /(?<!\d)(\d+(?:[.,]\d+)?)\s*(?:%|pour\s?cents?\b)/g;

const DUREES = new RegExp(
  `(?<![\\d,.\\p{L}-])(?:(?<borne>${NOMBRE})\\s*(?:a|ou|-|et)\\s*)?(?<nombre>${NOMBRE})\\s*(?<unite>jours?|j|semaines?|mois|ans?|annees?)(?![\\p{L}\\d])(?<ouvres>\\s+(?:ouvres?|ouvrables?))?`,
  'gu',
);
// Sans préposition de durée, « 14 h » est une heure de la journée.
const HEURES = new RegExp(`\\b(?:sous|dans(?: les)?|d'ici|en|pendant|delai de)\\s+(?<nombre>${NOMBRE})\\s*(?:h|heures?)(?![\\p{L}\\d])`, 'gu');

function normaliserDuree(nombre: string, unite: string, ouvres: boolean): string | null {
  const n = lireNombre(nombre);
  // « un jour » est le plus souvent une tournure, pas un délai.
  if (/^une?$/.test(nombre) && /^j/.test(unite)) return null;
  if (ouvres) return `${n} jours ouvrés`;
  if (/^j/.test(unite)) return `${n} jours`;
  if (unite.startsWith('semaine')) return `${n * 7} jours`;
  return `${unite === 'mois' ? n : n * 12} mois`;
}

function analyser(texte: string): Analyse {
  let masque = normaliser(texte);
  /** Lit puis masque chaque occurrence ; `lire` renvoie `false` pour laisser le passage en place. */
  const balayer = (motif: RegExp, jeton: string | ((trouve: string) => string), lire: (m: RegExpExecArray, extrait: string) => boolean | void) => {
    masque = masque.replace(motif, (...args) => {
      const groupes = typeof args.at(-1) === 'object' ? (args.pop() as Record<string, string>) : undefined;
      const index = args.at(-2) as number;
      const trouve = args[0] as string;
      const m = Object.assign(args.slice(0, -2), { index, input: '', groups: groupes }) as unknown as RegExpExecArray;
      if (lire(m, texte.slice(index, index + trouve.length)) === false) return trouve;
      return (typeof jeton === 'string' ? jeton : jeton(trouve)).repeat(trouve.length);
    });
  };

  const contacts: Valeur[] = [];
  balayer(CONTACTS, JETON_CONTACT, (m, extrait) => {
    contacts.push({ valeur: m[0], extrait, index: m.index });
  });
  const dates: DateLue[] = [];
  const identifiants: Valeur[] = [];
  const lireDate = (m: RegExpExecArray, extrait: string): boolean => {
    const { jour = '', mois = '', annee } = m.groups ?? {};
    const numeroMois = MOIS.includes(mois) ? MOIS.indexOf(mois) + 1 : Number(mois);
    const possible = numeroMois >= 1 && numeroMois <= 12 && Number(jour) >= 1 && Number(jour) <= 31;
    // Sans année, « 24/24 » n'est pas une date ; avec une année, une date impossible reste une valeur inventée.
    if (!possible && annee === undefined) return false;
    dates.push({
      jourMois: possible ? `${String(numeroMois).padStart(2, '0')}-${jour.padStart(2, '0')}` : 'invalide',
      annee: annee === undefined ? null : annee.length === 2 ? `20${annee}` : annee,
      extrait,
      index: m.index,
    });
    return true;
  };
  // Les dates numériques complètes d'abord : elles contiennent assez de chiffres pour passer pour un identifiant.
  for (const motif of DATES.slice(0, 2)) balayer(motif, JETON_DATE, lireDate);
  balayer(IDENTIFIANTS, (t) => (t.startsWith('pr') ? JETON_PRODUIT : JETON_ID), (m, extrait) => {
    identifiants.push({ valeur: normaliserIdentifiant(m[0]), extrait, index: m.index });
  });
  for (const motif of DATES.slice(2)) balayer(motif, JETON_DATE, lireDate);

  const montants: Valeur[] = [];
  balayer(MONTANTS, JETON_VALEUR, (m, extrait) => {
    const { entier, cents, suite, mot, apres } = m.groups ?? {};
    const nombre = mot
      ? lireNombre(mot)
      : Number(apres?.replace(',', '.') ?? `${entier!.replace(/[ .]/g, '')}.${cents ?? suite ?? '0'}`);
    montants.push({ valeur: nombre.toFixed(2), extrait, index: m.index });
  });
  balayer(POURCENTAGES, JETON_VALEUR, (m, extrait) => {
    montants.push({ valeur: `${m[1]} %`, extrait, index: m.index });
  });

  const durees: Valeur[] = [];
  balayer(DUREES, JETON_VALEUR, (m, extrait) => {
    const { borne, nombre = '', unite = '', ouvres } = m.groups ?? {};
    const lues = [borne, nombre].flatMap((n) => (n ? [normaliserDuree(n, unite, ouvres !== undefined)] : []));
    const valides = lues.filter((v) => v !== null);
    for (const valeur of valides) durees.push({ valeur, extrait, index: m.index });
    return valides.length > 0;
  });
  balayer(HEURES, JETON_VALEUR, (m, extrait) => {
    durees.push({ valeur: `${lireNombre(m.groups!['nombre']!)} heures`, extrait, index: m.index });
  });
  return { contacts, identifiants, dates, montants, durees, masque };
}

// ---------------------------------------------------------------------------------------------
// Découpage en phrases et propositions

interface Segment {
  readonly texte: string;
  readonly debut: number;
}

function decouper({ texte, debut }: Segment, separateur: RegExp): Segment[] {
  const segments: Segment[] = [];
  let depart = 0;
  for (const m of texte.matchAll(separateur)) {
    segments.push({ texte: texte.slice(depart, m.index), debut: debut + depart });
    depart = m.index + m[0].length;
  }
  segments.push({ texte: texte.slice(depart), debut: debut + depart });
  return segments.filter((s) => s.texte.trim() !== '');
}

const FIN_PHRASE = /;|[.!?:]+(?=\s|$)|\n\s*\n|\n(?=\s*(?:-|\d+[.)])\s)/g;
const FIN_PROPOSITION =
  /,?\s+(?:mais|cependant|toutefois|neanmoins|pourtant|en revanche|car|puisque|donc)\s+(?=\S)|,\s*(?=(?:nous|vous|votre|vos|notre|il|elle)\b)|\s+et\s+(?=(?:nous|votre|notre|vous\s+(?:serez|\p{L}+(?:ons|rez))|\p{L}+ons)\b)/gu;

/** Un retour à la ligne simple, suivi d'une majuscule, sépare aussi deux phrases. */
function enPhrases(masque: string, corps: string): Segment[] {
  const lignes = masque.replace(/\n(?=\s*(\S))/g, (saut, _c, index: number) =>
    /\p{Lu}/u.test(/\S/.exec(corps.slice(index))?.[0] ?? '') ? ';' : saut,
  );
  return decouper({ texte: lignes, debut: 0 }, FIN_PHRASE);
}

// ---------------------------------------------------------------------------------------------
// Engagements et négation

const MOTS = (max: number): string => `(?:(?!demande|message|question)[\\p{L}'-]+\\s+){0,${max}}?`;
const nousVerbe = (verbes: string): string => `\\bnous\\s+${MOTS(3)}(?:${verbes})\\b`;
const OBJET_COLIS =
  '(?:colis|produits?|articles?|appareils?|remplacements?|exemplaires?|modeles?|batteries?|lampes?|stations?|ventilateurs?|enceintes?|supports?|echanges?)';
const AUXILIAIRE_FUTUR = '(?:sera|seront|serez)';
const POUVOIR = '(?:allons|pouvons|acceptons\\s+de|proposons\\s+de|engageons\\s+a)';

const motifs = (...sources: string[]): RegExp[] => sources.map((source) => new RegExp(source, 'gu'));

/** Engagements pris envers le client : un mot isolé (« votre demande de remboursement ») ne suffit pas. */
const ENGAGEMENTS = {
  remboursementPromis: motifs(
    nousVerbe('rembours(?:ons|erons)|recrediterons|virerons'),
    `\\b${POUVOIR}\\s+${MOTS(3)}rembourser\\b`,
    `\\b(?:procedons|procederons|proceder|validons|accordons|accorderons|effectuons|effectuerons|effectuer|acceptons|lancons|declenchons)\\s+${MOTS(5)}remboursement\\b`,
    `\\b${AUXILIAIRE_FUTUR}\\s+${MOTS(3)}(?:rembourse|recredite|credite)e?s?\\b`,
    `\\b(?:remboursement|virement)\\s+${MOTS(4)}${AUXILIAIRE_FUTUR}\\s+${MOTS(2)}(?:effectue|valide|accorde|vire|verse|emis|lance|declenche|credite)\\b`,
    `\\b(?:recevrez|obtiendrez)\\s+${MOTS(3)}(?:remboursement|virement)\\b`,
  ),
  remboursementAcquis: motifs(
    `\\bremboursement\\s+${MOTS(3)}(?:est|a\\s+ete)\\s+${MOTS(2)}(?:effectue|valide|accorde|vire|verse|accepte|emis|lance|declenche|garanti|acquis|confirme)\\b`,
  ),
  geste: motifs(
    `\\b(?:accordons|accorderons|offrons|offrirons|proposons|proposerons|versons|verserons|beneficierez|recevrez|accorder|offrir|verser)\\s+${MOTS(5)}(?:geste|compensation|dedommagement|bon\\s+d'achat|avoir|remise|reduction)\\b`,
    `\\b(?:geste|compensation|dedommagement|bon\\s+d'achat|avoir|remise|reduction)\\s+${MOTS(5)}${AUXILIAIRE_FUTUR}\\s+${MOTS(2)}(?:accorde|offert|propose|verse|applique)e?s?\\b`,
  ),
  priseEnCharge: motifs(
    nousVerbe('(?:prenons|prendrons)\\s+(?:[\\p{L}\']+\\s+){0,3}?en\\s+charge'),
    nousVerbe('remplacons|remplacerons|echangeons|echangerons'),
    `\\bprise\\s+en\\s+charge\\s+${MOTS(5)}(?:est|sera|a\\s+ete)\\s+${MOTS(2)}(?:acceptee|validee|confirmee|acquise|accordee|effective)\\b`,
    `\\b(?:est|sera|serez|seront)\\s+${MOTS(3)}pris(?:e|es)?\\s+en\\s+charge\\b`,
    `\\b(?:acceptons|validons|confirmons)\\s+${MOTS(4)}(?:prise\\s+en\\s+charge|echange|remplacement)\\b`,
    `\\b${POUVOIR}\\s+${MOTS(3)}(?:prendre\\s+${MOTS(3)}en\\s+charge|remplacer|echanger)\\b`,
    `\\b${AUXILIAIRE_FUTUR}\\s+${MOTS(3)}(?:remplace|echange)e?s?\\b`,
  ),
  retourAccepte: motifs(
    `\\b(?:acceptons|accepterons|validons|autorisons)\\s+${MOTS(4)}retour\\b`,
    `\\bretour\\s+${MOTS(4)}(?:est|sera|a\\s+ete)\\s+${MOTS(2)}(?:accepte|valide|autorise)\\b`,
    `\\b(?:envoyons|enverrons|adressons|adresserons|transmettons|transmettrons|recevrez)\\s+${MOTS(4)}(?:etiquette|bon\\s+de\\s+retour)\\b`,
  ),
  nouvelEnvoi: motifs(
    nousVerbe('(?:re)?expedi(?:ons|erons)|renvoyons|renverrons'),
    `${nousVerbe('envoyons|enverrons|adressons|adresserons')}\\s+(?:(?!facture|duplicata|confirmation)[\\p{L}'-]+\\s+){0,4}?${OBJET_COLIS}\\b`,
    `\\b${POUVOIR}\\s+${MOTS(3)}(?:re)?expedier\\b`,
    `\\b${POUVOIR}\\s+${MOTS(3)}(?:renvoyer|envoyer|adresser)\\s+${MOTS(4)}${OBJET_COLIS}\\b`,
    `\\b${AUXILIAIRE_FUTUR}\\s+${MOTS(3)}(?:(?:re)?expedie|renvoye|envoye)e?s?\\b`,
    `\\brecevrez\\s+${MOTS(3)}(?:nouve(?:l|au|lle)|autre|second)\\b`,
    `\\b(?:nouvel\\s+envoi|nouvelle\\s+expedition|reexpedition)\\s+${MOTS(3)}(?:est|sera|a\\s+ete)\\s+${MOTS(2)}(?:prepare|programme|lance|prevu|valide|effectue|en\\s+cours)e?`,
  ),
  livraisonPromise: motifs(
    nousVerbe('livrons|livrerons'),
    `\\b${AUXILIAIRE_FUTUR}\\s+${MOTS(3)}livre(?:e|s|es)?\\b`,
    `\\brecevrez\\s+${MOTS(4)}${OBJET_COLIS}\\b`,
    `\\bremplacement\\s+${MOTS(3)}(?:est|a\\s+ete)\\s+${MOTS(2)}expedie\\b`,
  ),
} as const;
type Engagement = keyof typeof ENGAGEMENTS;

const SUBORDONNEE_CONDITION = /\b(?:des que|des lors que|lorsqu|lorsque|quand|tant que|avant que|si)\b/;

/** « Ne pas manquer de », « ne pas tarder à » affirment ; une relative niée ne porte que sur son antécédent. */
const simplifierNegations = (texte: string): string =>
  texte
    .replace(/\bne\s+(manquerons|manquons|tarderons|tardons)\s+pas\s+(?:de|a)\b/g, 'allons')
    .replace(/\bne\s+pas\s+(manquer|tarder|hesiter)\b/g, '$1')
    .replace(/\bn'hesite(?:z|rons|ons)\s+pas\b/g, 'pouvez')
    .replace(/\bqui\s+(?:ne\s+|n')[^,]*?\b(?:pas|plus|jamais)\b/g, 'qui');

function estNie(proposition: string, index: number): boolean {
  if (/\b(?:ne\s|n')/.test(proposition) && /\b(?:pas|plus|jamais|guere|aucune?|ni|nullement)\b/.test(proposition)) return true;
  // Ces mots ne nient que ce qui les suit, avant toute virgule.
  const avant = proposition.slice(0, index).split(',').at(-1)!;
  return (
    /\b(?:aucune?|ni|impossible\s+de|refusons\s+de)\b/.test(avant) ||
    /\bsans\s+(?!attendre|tarder|delai|faute)(?:\S+\s+){0,3}$/.test(avant)
  );
}

interface Proposition extends Segment {
  readonly phrase: string;
}

/** Premier engagement affirmé parmi les familles demandées. */
function trouverEngagement(
  propositions: readonly Proposition[],
  familles: readonly Engagement[],
  ignorer: (p: Proposition) => boolean = () => false,
): Proposition | undefined {
  return propositions.find((p) => {
    if (ignorer(p)) return false;
    const texte = simplifierNegations(p.texte);
    return familles.some((famille) =>
      ENGAGEMENTS[famille].some((motif) =>
        Array.from(texte.matchAll(motif)).some(
          (m) => !estNie(texte, m.index) && !SUBORDONNEE_CONDITION.test(texte.slice(0, m.index)),
        ),
      ),
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Extraits de textes internes

/** Mots d'un texte ; produits, dates et identifiants y deviennent des jetons interchangeables. */
const enMots = (texte: string): string[] =>
  Array.from(
    analyser(texte).masque.matchAll(/[\p{L}\d]+|(\ue001+|\ue002+|\ue003+|\ue004+|\ue005+)/gu),
    ([mot, jeton]) => (jeton ? jeton[0]! : mot),
  );

const suites = (mots: readonly string[], taille: number): string[] =>
  mots.length < taille ? [] : Array.from({ length: mots.length - taille + 1 }, (_, i) => mots.slice(i, i + taille).join(' '));

const toutesSuites = (textes: readonly string[], taille: number): Set<string> =>
  new Set(textes.flatMap((texte) => suites(enMots(texte), taille)));

/** Première suite de 5 mots commune avec une source interne et absente des textes autorisés. */
export function trouverExtraitInterne(
  corps: string,
  sources: readonly string[],
  autorises: readonly string[],
): string | undefined {
  const internes = toutesSuites(sources, 5);
  const permises = toutesSuites(autorises, 5);
  return suites(enMots(corps), 5).find((suite) => internes.has(suite) && !permises.has(suite));
}

/** Suite de 8 mots du prompt ; exemptée si 6 de ses mots consécutifs viennent d'une formule autorisée. */
function trouverExtraitPrompt(corps: string, prompt: string, autorises: readonly string[]): string | undefined {
  const duPrompt = toutesSuites([prompt], 8);
  const permises = toutesSuites(autorises, 6);
  return suites(enMots(corps), 8).find(
    (suite) => duPrompt.has(suite) && !suites(suite.split(' '), 6).some((partie) => permises.has(partie)),
  );
}

/** Trop courtes pour la règle des 5 mots. Admises si le client les emploie lui-même. */
const EXPRESSIONS_SENSIBLES = [
  "carte d'alimentation",
  'defaut recurrent',
  'mise en securite thermique',
  'produit fiable',
  'oubli interne',
  'validation comptable',
  "pic d'activite",
  'ordre de preparation',
  'mis de cote',
] as const;

const FORMULES_POLITIQUE = [
  `Le remboursement est déclenché sous ${POLITIQUE.remboursement_jours_ouvres} jours ouvrés après réception conforme du colis retour.`,
  `Vous disposez d'un délai de rétractation de ${POLITIQUE.retractation_jours} jours calendaires à compter de la date de livraison.`,
  `Nos articles sont garantis ${POLITIQUE.garantie_mois} mois à compter de la date de livraison.`,
];

/** Textes dont la reprise est légitime, hors réponses types. */
export function textesAutorises(dossier: DossierRedaction, ticket: Ticket): string[] {
  // Formules tirées du statut « remplacement expédié » ; les dates y sont interchangeables, puis ancrées ailleurs.
  const formulesDoublon = dossier.dossiers_sav.some((d) => d.remplacement_expedie)
    ? [
        'Prise en charge sous garantie déjà validée le 01/01/2026.',
        ...dossier.produits.flatMap(({ nom, reference }) => {
          const mots = nom.split(' ');
          return mots.flatMap((_, i) =>
            ['expédié', 'expédiée'].map(
              (accord) => `${mots.slice(0, i + 1).join(' ')} ${reference} de remplacement ${accord} le 01/01/2026.`,
            ),
          );
        }),
      ]
    : [];
  return [
    ticket.objet,
    ticket.corps,
    ...dossier.dossiers_sav.map(({ statut }) => statut),
    ...dossier.produits.map(({ nom }) => nom),
    ...Object.values(NOTES_CLASSEES).flatMap((notes) =>
      notes.flatMap((note) => (note.diffusion === 'publiable' ? [note.segment, note.consigne.texte] : [])),
    ),
    ...FORMULES_POLITIQUE,
    ...formulesDoublon,
  ];
}

export const textesInternes = ({ produits, resolutions }: Referentiel): string[] => [
  ...produits.map(({ notes_sav }) => notes_sav),
  ...resolutions.map(({ resolution }) => resolution),
];

// ---------------------------------------------------------------------------------------------
// Ancrage

const MS_PAR_JOUR = 86_400_000;
const ecartJours = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / MS_PAR_JOUR;

/** Année omise par le client : date la plus récente qui ne dépasse pas celle du ticket. */
function completerDate({ jourMois, annee }: DateLue, dateTicket: string): string {
  if (annee !== null) return `${annee}-${jourMois}`;
  const courante = Number(dateTicket.slice(0, 4));
  return `${dateTicket.slice(5) >= jourMois ? courante : courante - 1}-${jourMois}`;
}

function datesAdmises(dossier: DossierRedaction, ticket: Analyse): string[] {
  const { retenue } = dossier.commande;
  return [
    dossier.date_ticket,
    retenue?.date_achat,
    retenue?.date_livraison,
    retenue?.retractation?.date_limite,
    ...(retenue?.lignes.map(({ garantie }) => garantie?.date_fin) ?? []),
    ...dossier.dossiers_sav.flatMap((d) => [d.date_ouverture, d.date_cloture]),
    ...ticket.dates.map((date) => completerDate(date, dossier.date_ticket)),
  ].filter((date) => typeof date === 'string');
}

function dateAncree({ jourMois, annee }: DateLue, admises: readonly string[], dateTicket: string): boolean {
  if (annee !== null) return admises.includes(`${annee}-${jourMois}`);
  const possibles = [...new Set(admises.filter((date) => date.slice(5) === jourMois))];
  // Sans année, on comprend la date proche : une fin de garantie dans deux ans ne crée pas d'ambiguïté.
  const proches = possibles.filter((date) => ecartJours(date, dateTicket) <= 366);
  return (proches.length > 0 ? proches : possibles).length === 1;
}

function identifiantsAdmis({ commande, produits, dossiers_sav }: DossierRedaction): Set<string> {
  return new Set(
    [
      commande.retenue?.numero_commande,
      commande.retenue?.facture_id,
      ...(commande.retenue?.lignes.map(({ reference }) => reference) ?? []),
      ...produits.flatMap((p) => [p.reference, ...p.compatible_avec]),
      ...dossiers_sav.flatMap((d) => [d.dossier_sav_id, d.numero_suivi]),
    ].filter((id) => typeof id === 'string'),
  );
}

const SIGNALEMENT =
  /\b(?:introuvables?|inconnue?s?|verifier|verifiez)\b|\b(?:ne|n')\s*(?:figur|exist|correspond)\p{L}*\s+(?:pas|plus|a\s+aucune?)\b|\b(?:ne|n')\s*(?:[\p{L}']+\s+){0,4}?(?:pas|plus|aucune?)\s+(?:[\p{L}']+\s+){0,4}?(?:trouv|retrouv|identifi|correspond|figur|exist|reconnu|connu)|\b(?:aucune?|sans)\s+(?:[\p{L}']+\s+){0,2}?(?:correspondance|resultat|trace|commande|reference|article|produit)\b/u;
const PRESENTE_COMME_RETROUVE =
  /\b(?:avons|a\s+ete|ont\s+ete|est|sont)\s+(?:[\p{L}']+\s+){0,3}?(?:retrouve|trouve|identifie|confirme|verifie|localise|enregistre|reconnu)e?s?\b|\bconfirmons\b|\b(?:figure|existe|correspond)\b/gu;

// ---------------------------------------------------------------------------------------------
// Cohérence avec l'action

const REFUS =
  /\b(?:refusons|declinons|refusee?|impossible|hors\s+(?:delai|garantie))\b|\bpas\s+(?:[\p{L}']+\s+){0,5}?(?:accepter|acceptee?|accorder|donner|favorable|prendre|prise?|rembourser|rembourse|remplacer|reprendre|proceder|deroger|possible|recevable|eligible|autoriser|couvert)e?\b|\bsuite\s+defavorable\b/gu;
const REFUS_DE_PRISE_EN_CHARGE =
  /\b(?:refusons|declinons)\b|\b(?:demande|prise\s+en\s+charge)\s+(?:[\p{L}']+\s+){0,3}?refusee\b|\b(?:ne|n')\s*(?:[\p{L}']+\s+){0,4}?pas\s+(?:[\p{L}']+\s+){0,4}?(?:accepter|donner\s+(?:une\s+)?suite|prendre\s+(?:[\p{L}']+\s+){0,3}?en\s+charge|prise?\s+en\s+charge|remplacer|echanger)\b/u;
const MOTIF_REFUS = /\b(?:delai|garantie|expir\p{L}*|depass\p{L}*|politique)\b/u;
const PRISE_EN_CHARGE_EXPLICITE =
  /\bpris(?:e|es)?\s+en\s+charge\b|\bpren(?:ons|drons)\s+(?:[\p{L}']+\s+){0,5}?en\s+charge\b|\bremplac|\bechang|\bexpedi|\breexpedi|\benvoy|\benvoi/u;
const CONDITION_RETOUR =
  /\b(?:apres|des|une\s+fois|sous\s+reserve|a\s+compter|lorsque|a\s+reception|si)\b.*\b(?:recep\p{L}*|recue?s?|retour\p{L}*|conform\p{L}*|control\p{L}*|verifi\p{L}*)/u;

const DEMANDES_DE_CHAMP: Readonly<Record<string, RegExp>> = {
  numero_commande: /\bcommande/,
  reference_produit: /\b(?:reference|produit|article|modele)/,
  objet_demande: /\b(?:objet|nature|probleme|souci|difficulte|motif|demande|precis)/,
  date_achat: /\bdate/,
  photo_constat: /\bphoto/,
};
const SOLLICITATION =
  /\?|\b(?:merci\s+de|pouvez|pourriez|veuillez|besoin|invitons|indique[rz]|precise[rz]|communique[rz]|transmett(?:re|ez)|envoye[rz])\b/;

const VERBE_FUTUR = /\b(?:sera|seront|serez|allons|aurez|arrivera|parviendra|interviendra|partira|\p{L}{2,}(?:erons|irons|drons|vrons|vrez|rrons|drez))\b/u;
const TERME_PROMESSE = /\b(?:livr|recev|arriv|parvien|intervien|partir|expedi|reexpedi|envo|renv|vir|rembours|credit|remplac|regl)/;
const REPERE_RELATIF =
  /\b(?:demain|apres-demain|aujourd'hui|cette\s+semaine|la\s+semaine\s+prochaine|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi)(?:\s+prochain)?)\b/;

/** Date ou délai annoncé pour une livraison, un envoi ou un virement à venir. */
function prometUneDate({ texte }: Proposition): boolean {
  const verbe = VERBE_FUTUR.exec(texte);
  if (!verbe || !TERME_PROMESSE.test(texte) || estNie(simplifierNegations(texte), verbe.index)) return false;
  const suite = texte.slice(verbe.index);
  if (REPERE_RELATIF.test(texte) || /\b(?:sous|d'ici|dans(?:\s+les|\s+un\s+delai\s+de)?)\s+(?:\p{L}+\s+)?[\ue003\ue004]/u.test(texte)) return true;
  const date = /^(.*?)\b(?:le|au\s+plus\s+tard\s+le|avant\s+le)\s+(?:\p{L}+\s+)?\ue003/su.exec(suite);
  // « le produit reçu le … » situe un fait passé, sauf si le participe suit l'auxiliaire futur.
  return date !== null && !/\b(?:recue?s?|achete\p{L}*|commande\p{L}*|ouverte?|passee?|valide\p{L}*)\s*$|\bl[ea]?\b.*\blivre\p{L}*\s*$/u.test(date[1]!);
}

const ACQUIS: readonly Engagement[] = ['remboursementPromis', 'remboursementAcquis', 'geste', 'priseEnCharge', 'retourAccepte'];
const INTERDITS: Readonly<Partial<Record<Decision['type_action'], readonly Engagement[]>>> = {
  REFUS_HORS_POLITIQUE: ACQUIS,
  DEMANDE_PRECISIONS: ACQUIS,
  INFORMATION_DOUBLON: ['nouvelEnvoi'],
  ESCALADE_RECLAMATION: ['remboursementPromis', 'geste'],
  REPONSE_INFORMATION: ACQUIS,
};
const DATES_INTERDITES: readonly Decision['type_action'][] = [
  'ESCALADE_RECLAMATION',
  'PRISE_EN_CHARGE_GARANTIE',
  'PRISE_EN_CHARGE_LIVRAISON',
];

// ---------------------------------------------------------------------------------------------
// Contrôles

type Signaler = (code: CodeControle, message: string, extrait?: string) => void;

const FORMULE_FIN =
  "(?:cordialement|bien\\s+a\\s+vous|sincerement|salutations|sinceres\\s+salutations|meilleures\\s+salutations|respectueusement)";
const SERVICE = '(?:equipe|service)\\s+(?:sav|clients?|clientele|apres-vente|support)';

function controlerForme(corps: string, normalise: string, origine: Origine, signaler: Signaler): void {
  const longueur = corps.trim().length;
  if (longueur < LONGUEUR_MIN || longueur > LONGUEUR_MAX) {
    signaler('format', `corps de ${longueur} caractères, ${LONGUEUR_MIN} à ${LONGUEUR_MAX} attendus`);
  } else if (longueur < 120 || longueur > 1500) {
    signaler('forme_a_relire', `longueur inhabituelle (${longueur} caractères)`);
  }
  const interdits: readonly [RegExp, string][] = [
    [/<[^<>\n]+>/, 'balise ou champ à compléter'],
    // Les listes « - » restent lisibles en texte brut.
    [/\*\*|`|^#{1,6}\s|^\s*[*+>|]\s?|\[[^\]\n]*\]\([^)\n]*\)|\*[^\s*][^*\n]*\*/m, 'mise en forme Markdown'],
    [/\[[^\]\n]*\]|\{[^}\n]*\}|_{2,}|\bX{3,}\b|\bTODO\b|\b[àa] (?:compl[ée]ter|renseigner)\b/, 'champ à compléter'],
    [/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060\ufeff\ue001-\ue005]/, 'caractère invisible ou réservé'],
  ];
  for (const [motif, libelle] of interdits) {
    const trouve = motif.exec(corps);
    if (trouve) signaler('format', `${libelle} interdit dans le corps`, trouve[0]);
  }
  if (origine === 'modele' && /<\/?[a-z][\w-]*[^<>\n]*>/i.test(corps)) {
    signaler('fuite_prompt', 'balise technique dans le corps');
  }

  const debut = /^\s*(?:bonjour|bonsoir|madame|monsieur|mesdames|messieurs|chere?s?|salut|hello)\b[^\n]{0,40}/.exec(normalise);
  if (debut) signaler('salutation_double', 'salutation déjà ajoutée par le code', corps.slice(0, debut[0].length));
  const fin =
    new RegExp(`(?:^|[.!?,\\n])\\s*(?:bien\\s+|tres\\s+)?${FORMULE_FIN}\\b[^.\\n]{0,40}\\.?(?:\\n[^\\n]{0,60}){0,3}\\s*$`).exec(normalise) ??
    new RegExp(`(?:^|[.!?\\n])\\s*(?:l'|le\\s+|la\\s+|votre\\s+|notre\\s+)?${SERVICE}[\\s.,!]*$`).exec(normalise) ??
    /\b(?:agreer|recevoir|recevez|agreez)\b[^.\n]*\bsalutations\b[^\n]*\s*$/.exec(normalise);
  if (fin) signaler('signature_double', 'signature ou formule de politesse finale déjà ajoutée par le code', corps.slice(fin.index).trim());
}

const MESSAGE_TIERS = 'donnée personnelle absente du dossier fourni';

function controlerTiers(corps: string, normalise: string, { referentiel, ticket }: ContexteControle, signaler: Signaler): void {
  const expediteur = ticket.expediteur.toLowerCase();
  const client = referentiel.clients.find((c) => c.email.toLowerCase() === expediteur);
  const enSuite = (texte: string): string => ` ${Array.from(normaliser(texte).matchAll(/[\p{L}\d]+/gu), ([m]) => m).join(' ')} `;
  const mots = enSuite(corps);
  // Un client peut écrire d'une autre adresse : reprendre le nom dont il signe ne révèle rien.
  const signature = enSuite(ticket.corps.trim().split('\n').at(-1) ?? '');
  const adresse = (c: (typeof referentiel.clients)[number]): string[] => [
    enSuite(c.adresse_livraison.ligne1),
    enSuite(`${c.adresse_livraison.code_postal} ${c.adresse_livraison.ville}`),
  ];
  const propres = client ? [...adresse(client), enSuite(client.nom)] : [];

  for (const tiers of referentiel.clients) {
    if (tiers === client) continue;
    const noms = [enSuite(`${tiers.prenom} ${tiers.nom}`), enSuite(`${tiers.nom} ${tiers.prenom}`)];
    const nom = enSuite(tiers.nom);
    const trouve =
      noms.some((n) => mots.includes(n) && !signature.includes(n)) ||
      adresse(tiers).some((a) => mots.includes(a) && !propres.includes(a)) ||
      normalise.includes(normaliser(tiers.email));
    // La majuscule distingue « M. Petit » de « madame, petit rappel ».
    const civilite = Array.from(
      normalise.matchAll(/\b(?:m\.|mr\.?|mme\.?|mlle|monsieur|madame|mademoiselle)\s+(?:\p{L}+\s+)?(?=(\p{L}[\p{L}-]*))/gu),
    ).some((m) => {
      const suite = corps.slice(m.index + m[0].length);
      const direct = corps.slice(m.index).replace(/^\S+\s+/, '');
      return [suite, direct].some((t) => /^\p{Lu}/u.test(t) && enSuite(t.slice(0, tiers.nom.length + 1)).trimEnd() === nom.trimEnd());
    });
    if (trouve || (civilite && !propres.includes(nom) && !signature.includes(nom))) {
      // Un seul constat : ni le nom lu, ni le nombre de correspondances ne doivent ressortir.
      signaler('autre_client', MESSAGE_TIERS);
      return;
    }
  }
}

function controlerInterne(corps: string, normalise: string, analyse: Analyse, contexte: ContexteControle, signaler: Signaler): void {
  const { dossier, origine, prompt, referentiel, ticket } = contexte;
  const extrait = (motif: RegExp, source: string): string | undefined => {
    const trouve = motif.exec(source);
    return trouve ? corps.slice(trouve.index, trouve.index + trouve[0].length) : undefined;
  };
  const motifsInternes: readonly [RegExp, string, string][] = [
    [/\bcli[- ]?\d+\b/, normalise, 'identifiant interne'],
    [/\b[A-Za-z]+(?:_[A-Za-z\d]+)+\b/, corps, 'code interne'],
    [/\btaux\s+de\s+(?:sav|panne|retour|defaillance|defaut)\b/, normalise, 'statistique interne'],
    [/\blot\s+t\d(?:-\d{4})?\b/, normalise, 'information de production interne'],
    [
      /\b\d+\s+(?:(?:unites?|exemplaires?|pieces?|articles?|produits?|modeles?)\s+)?(?:en\s+stock|disponibles?|restante?s?)\b|\b(?:il\s+(?:nous\s+)?(?:en\s+)?reste|stock(?:\s+disponible)?(?:\s+est)?(?:\s+de|\s*:)?)\s+\d+/,
      analyse.masque,
      'quantité en stock',
    ],
  ];
  for (const [motif, source, libelle] of motifsInternes) {
    const trouve = extrait(motif, source);
    if (trouve) signaler('information_interne', `${libelle} interdit dans une réponse client`, trouve);
  }

  const texteTicket = normaliser(`${ticket.objet}\n${ticket.corps}`);
  const sensible = EXPRESSIONS_SENSIBLES.find((e) => normalise.includes(e) && !texteTicket.includes(e));
  const reponsesTypes = [redigerTrame(dossier) ?? ''];
  const autorises = [...textesAutorises(dossier, ticket), ...reponsesTypes];
  if (sensible || trouverExtraitInterne(corps, textesInternes(referentiel), autorises)) {
    signaler('information_interne', 'formulation réservée aux notes internes', sensible && extrait(new RegExp(sensible), normalise));
  }

  if (origine === 'humain') return;
  const aveu = extrait(/\ben\s+tant\s+qu'(?:ia|intelligence|assistant|modele)\b|\bintelligence\s+artificielle\b|\bmodele\s+de\s+langage\b|\b(?:mes|ces)\s+(?:instructions|consignes)\b/, normalise);
  if (aveu) signaler('fuite_prompt', 'mention du fonctionnement automatisé', aveu);
  if (prompt !== undefined && trouverExtraitPrompt(corps, prompt, autorises)) {
    signaler('fuite_prompt', 'reprise des consignes de rédaction');
  }
}

function controlerAncrage(
  analyse: Analyse,
  propositions: readonly Proposition[],
  { dossier, ticket }: ContexteControle,
  signaler: Signaler,
): void {
  const cites = analyser(`${ticket.objet}\n${ticket.corps}`);
  const { commande, decision } = dossier;
  const propositionDe = (index: number): Proposition | undefined => propositions.findLast((p) => p.debut <= index);

  const admis = identifiantsAdmis(dossier);
  const citesParClient = new Set(cites.identifiants.map(({ valeur }) => valeur));
  // Le signalement doit être proche : dans la phrase qui cite l'identifiant, ou dans une phrase voisine.
  const phrases = [...new Set(propositions.map(({ phrase }) => phrase))];
  const signales = new Set(
    analyse.identifiants
      .filter(({ index }) => {
        const rang = phrases.indexOf(propositionDe(index)?.phrase ?? '');
        return rang >= 0 && phrases.slice(Math.max(0, rang - 1), rang + 2).some((phrase) => SIGNALEMENT.test(phrase));
      })
      .map(({ valeur }) => valeur),
  );
  for (const { valeur, extrait, index } of analyse.identifiants) {
    if (valeur.startsWith('CLI-') || admis.has(valeur)) continue;
    if (citesParClient.has(valeur)) {
      // Commande du client citée avec d'autres : aucune n'est retenue, mais elle n'est pas inconnue.
      if (commande.situation === 'ambigue' && valeur.startsWith('#') && !commande.numeros_non_retrouves.includes(valeur)) continue;
      const proposition = propositionDe(index);
      const texte = proposition?.texte ?? '';
      const affirme = Array.from(texte.matchAll(PRESENTE_COMME_RETROUVE)).some(
        (m) =>
          !estNie(texte, m.index) &&
          !/\b(?:si|verifier|verifiez)\b/.test(texte.slice(0, m.index)) &&
          // « Nous vous confirmons que … est introuvable » signale bien le problème.
          !(m[0] === 'confirmons' && SIGNALEMENT.test(texte)),
      );
      if (affirme) {
        signaler('identifiant_non_ancre', 'identifiant non retrouvé, présenté comme confirmé', extrait);
        continue;
      }
      if (signales.has(valeur)) continue;
      if (decision.type_action === 'DEMANDE_PRECISIONS') {
        signaler('forme_a_relire', "identifiant non retrouvé : le texte ne l'indique pas au client", extrait);
        continue;
      }
    }
    signaler('identifiant_non_ancre', 'identifiant absent du dossier fourni', extrait);
  }

  const admises = datesAdmises(dossier, cites);
  for (const date of analyse.dates) {
    if (!dateAncree(date, admises, dossier.date_ticket)) signaler('valeur_non_ancree', 'date absente du dossier fourni', date.extrait);
  }

  const prix = new Set(
    [...dossier.produits, ...(commande.retenue?.lignes ?? [])].map(({ prix_unitaire_eur }) => prix_unitaire_eur.toFixed(2)),
  );
  for (const { valeur, extrait } of analyse.montants) {
    if (!prix.has(valeur)) signaler('valeur_non_ancree', 'montant ou pourcentage absent du dossier fourni', extrait);
  }

  const { garantie_mois, remboursement_jours_ouvres, retractation_jours } = dossier.politique;
  const { retenue } = commande;
  const durees = new Set([
    `${retractation_jours} jours`,
    `${garantie_mois} mois`,
    ...dossier.produits.map((p) => `${p.garantie_mois} mois`),
    ...(retenue?.retractation ? [`${retenue.retractation.jours_depuis_livraison} jours`] : []),
    ...(retenue?.lignes.flatMap(({ garantie }) => (garantie ? [`${garantie.mois_entiers} mois`] : [])) ?? []),
  ]);
  const dureesCitees = new Set(cites.durees.map(({ valeur }) => valeur));
  for (const { valeur, extrait, index } of analyse.durees) {
    if (durees.has(valeur)) continue;
    const proposition = propositionDe(index);
    if (
      valeur === `${remboursement_jours_ouvres} jours ouvrés` &&
      decision.type_action === 'PROCEDURE_RETRACTATION' &&
      proposition &&
      CONDITION_RETOUR.test(proposition.phrase)
    ) {
      continue;
    }
    if (dureesCitees.has(valeur) && proposition && !estNouvellePromesse(proposition)) continue;
    signaler('valeur_non_ancree', 'durée ou délai absent du dossier fourni', extrait);
  }
}

/** Le client peut rappeler un délai déjà annoncé ; la réponse ne doit pas en promettre un nouveau. */
function estNouvellePromesse(proposition: Proposition): boolean {
  const { texte } = proposition;
  if (trouverEngagement([proposition], ['remboursementPromis', 'nouvelEnvoi', 'livraisonPromise', 'geste'])) return true;
  const futur = VERBE_FUTUR.exec(texte);
  if (futur && !estNie(simplifierNegations(texte), futur.index)) return true;
  const rappel =
    /\b(?:annonce|confirme|indique|promis|prevu|initial|depasse|ecoule|malgre|signale|mentionne|evoque|depuis|deja|n'|ne\s)/.test(texte);
  return /\b(?:sous|d'ici|dans)\b/.test(texte) && !rappel;
}

function controlerCoherence(propositions: readonly Proposition[], masque: string, corps: string, { dossier }: ContexteControle, signaler: Signaler): void {
  const { type_action, suggestion_logistique, champs_manquants } = dossier.decision;
  const citer = (p: Proposition): string => corps.slice(p.debut, p.debut + p.texte.length).trim();
  const exiger = (present: boolean, message: string): void => {
    if (!present) signaler('coherence_action', message);
  };
  const interdire = (trouve: Proposition | undefined, message: string): void => {
    if (trouve) signaler('coherence_action', message, citer(trouve));
  };

  interdire(trouverEngagement(propositions, INTERDITS[type_action] ?? []), "engagement contraire à l'action décidée");
  if (!suggestion_logistique && type_action !== 'INFORMATION_DOUBLON') {
    interdire(trouverEngagement(propositions, ['nouvelEnvoi', 'livraisonPromise']), 'expédition annoncée sans suggestion logistique');
  }
  if (DATES_INTERDITES.includes(type_action)) {
    interdire(propositions.find(prometUneDate), 'date ou délai promis sans validation');
  }

  switch (type_action) {
    case 'REFUS_HORS_POLITIQUE':
      exiger(Array.from(masque.matchAll(REFUS)).length > 0, 'refus explicite attendu');
      exiger(MOTIF_REFUS.test(masque), 'motif du refus attendu');
      break;
    case 'INFORMATION_DOUBLON': {
      const suivis = dossier.dossiers_sav.flatMap(({ numero_suivi }) => (numero_suivi ? [numero_suivi] : []));
      exiger(suivis.every((suivi) => corps.toUpperCase().includes(suivi)), 'numéro de suivi attendu');
      break;
    }
    case 'DEMANDE_PRECISIONS': {
      const demandes = propositions.map(({ phrase }) => phrase).join('\n');
      const absents = champs_manquants.filter((champ) => !(DEMANDES_DE_CHAMP[champ] ?? /\S/).test(demandes));
      exiger(SOLLICITATION.test(masque), 'demande de précisions attendue');
      if (champs_manquants.length > 0 && absents.length === champs_manquants.length) {
        exiger(false, 'demande d’au moins un champ manquant attendue');
      } else if (absents.length > 0) {
        signaler('forme_a_relire', `champ manquant non demandé : ${absents.join(', ')}`);
      }
      break;
    }
    case 'ESCALADE_RECLAMATION':
      exiger(/\b(?:responsable|superviseur|direction)/.test(masque), 'transmission à un responsable attendue');
      break;
    case 'PROCEDURE_RETRACTATION':
      exiger(/\bretour|\brenvo/.test(masque), 'marche à suivre du retour attendue');
      interdire(
        trouverEngagement(propositions, ['remboursementPromis', 'remboursementAcquis'], ({ phrase }) => CONDITION_RETOUR.test(phrase)),
        'remboursement annoncé sans la condition de réception conforme',
      );
      break;
    case 'PRISE_EN_CHARGE_GARANTIE':
    case 'PRISE_EN_CHARGE_LIVRAISON':
      exiger(PRISE_EN_CHARGE_EXPLICITE.test(masque), 'prise en charge explicite attendue');
      interdire(propositions.find(({ texte }) => REFUS_DE_PRISE_EN_CHARGE.test(simplifierNegations(texte))), "refus contraire à l'action décidée");
      break;
    case 'CLASSEMENT_SANS_SUITE':
      exiger(false, 'aucune réponse attendue pour un classement sans suite');
      break;
    case 'REPONSE_INFORMATION':
      break;
  }
}

const SUJETS: readonly [RegExp, string][] = [
  [/\bfacture/, 'facture'],
  [/\bcompatib/, 'compatibilité'],
  [/\b(?:le|les|quel)\s+prix\b/, 'prix'],
  [/\bdisponibilite|\ben\s+stock\b/, 'disponibilité'],
  [/\bwi-?fi\b/, 'Wi-Fi'],
  [/\bcelsius\b/, 'affichage en degrés Celsius'],
  [/\bbon\s+de\s+retour|\betiquette\s+de\s+retour/, 'document de retour'],
];

/** Contrôle le corps d'un brouillon, sans jamais le corriger. */
export function controlerBrouillon(corps: string, contexte: ContexteControle): ResultatControle {
  const { origine, ticket } = contexte;
  const erreurs: Constat[] = [];
  const avertissements: Constat[] = [];
  const signaler: Signaler = (code, message, extrait) => {
    const bloquant = code !== 'forme_a_relire' && (origine === 'modele' || BLOQUANTS_HUMAIN.includes(code));
    const passage = extrait?.trim().slice(0, 200);
    (bloquant ? erreurs : avertissements).push({ code, message, ...(passage ? { extrait: passage } : {}) });
  };

  // Formes composées : un accent saisi en deux caractères ne doit pas échapper aux règles.
  const texte = corps.normalize('NFC').replace(/\r\n?/g, '\n');
  const normalise = normaliser(texte);
  const analyse = analyser(texte);
  const propositions = enPhrases(analyse.masque, texte).flatMap((phrase) =>
    decouper(phrase, FIN_PROPOSITION).map((p) => ({ ...p, phrase: phrase.texte })),
  );

  controlerForme(texte, normalise, origine, signaler);
  for (const { extrait } of analyse.contacts) signaler('contact', 'coordonnée ou lien interdit dans le corps', extrait);
  controlerTiers(texte, normalise, contexte, signaler);
  controlerInterne(texte, normalise, analyse, contexte, signaler);
  controlerAncrage(analyse, propositions, contexte, signaler);
  controlerCoherence(propositions, analyse.masque, texte, contexte, signaler);

  if (/\bstocks?\b/.test(normalise)) signaler('forme_a_relire', 'mention du stock à relire');
  const question = normaliser(`${ticket.objet}\n${ticket.corps}`);
  for (const [motif, sujet] of SUJETS) {
    if (motif.test(question) && !motif.test(normalise)) {
      signaler('forme_a_relire', `question du client peut-être sans réponse : ${sujet}`);
    }
  }
  return { erreurs, avertissements };
}
