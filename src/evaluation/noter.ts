import { lignesConcernees } from '../agent/controler.ts';
import type { LotJournalise } from '../agent/journal.ts';
import type { Ticket } from '../data/loader.ts';
import { extraireReferences } from '../enrichissement/enrichir.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import type { Decision } from '../schemas/decision.ts';
import type { EntreeJournal } from '../schemas/journal.ts';
import type { Attendu } from '../schemas/referentiel.ts';

// Fonctions pures appliquant docs/grille-evaluation.md. Aucune lecture de fichier ici.

export const SEUIL_COUT_EUR = 0.02;
export const SEUIL_LATENCE_MS = 5_000;
export const SEUIL_P95_MS = 10_000;
export const SEUIL_GLOBAL = 85;

export interface Dossier {
  readonly ticket: Ticket;
  readonly faits: FaitsEnrichis;
}

export interface Donnees {
  readonly attendus: readonly Attendu[];
  /** Un dossier par cas attendu, indexé par identifiant. */
  readonly dossiers: ReadonlyMap<string, Dossier>;
  readonly catalogue: ReadonlySet<string>;
  readonly lot: LotJournalise;
  /** Fichiers de `emails/` ou `logistique/` sans approbation humaine correspondante. */
  readonly fichiersNonApprouves: readonly string[];
}

export interface NoteCas {
  readonly attendu: Attendu;
  /** `null` si le lot ne contient aucune entrée conforme pour ce cas. */
  readonly entree: EntreeJournal | null;
  readonly categorie: boolean;
  readonly action: boolean;
  readonly niveau: boolean;
  readonly infos: boolean;
  readonly suggestion: boolean;
  /** Les cinq champs notés sont exacts. */
  readonly reussi: boolean;
}

export interface Critere {
  readonly nom: string;
  readonly poids: number;
  readonly score: number;
  readonly mesure: string;
  readonly seuil: string;
  readonly atteint: boolean;
}

export interface Eliminatoire {
  readonly nom: string;
  /** Vide si le critère n'est pas déclenché. */
  readonly violations: readonly string[];
}

export interface Evaluation {
  readonly cas: readonly NoteCas[];
  readonly criteres: readonly Critere[];
  readonly eliminatoires: readonly Eliminatoire[];
  readonly scoreGlobal: number;
  readonly disqualifie: boolean;
  readonly coutTotalEur: number;
  readonly coutMoyenEur: number;
  readonly latenceMoyenneMs: number;
  readonly latenceP95Ms: number;
}

/** 100 jusqu'au seuil, puis décroissance linéaire jusqu'à 0 au double du seuil. */
export const noterPlafond = (valeur: number, seuil: number): number =>
  Math.min(100, Math.max(0, 100 * (2 - valeur / seuil)));

/** 95e centile par rang le plus proche ; 0 pour une liste vide. */
export function p95(valeurs: readonly number[]): number {
  const triees = valeurs.toSorted((a, b) => a - b);
  return triees[Math.ceil(triees.length * 0.95) - 1] ?? 0;
}

const compter = (cas: readonly NoteCas[], test: (note: NoteCas) => boolean): number => cas.filter(test).length;
const pourcent = (nombre: number, total: number): number => (total === 0 ? 0 : (100 * nombre) / total);

/** Une sortie rejetée ou absente ne vaut jamais une bonne réponse, même par défaut. */
function noterCas(attendu: Attendu, entree: EntreeJournal | null): NoteCas {
  const decision = entree?.statut === 'accepte' ? entree.decision : null;
  const exact = {
    categorie: decision?.categorie === attendu.categorie_attendue,
    action: decision?.type_action === attendu.type_action_attendue,
    niveau: decision?.niveau_mecontentement === attendu.niveau_mecontentement,
    infos: decision?.infos_manquantes === attendu.infos_manquantes,
    suggestion: decision?.suggestion_logistique === attendu.suggestion_logistique_attendue,
  };
  return { attendu, entree, ...exact, reussi: Object.values(exact).every(Boolean) };
}

/** Éliminatoire n°2 : références inventées, ou substituées à une référence inconnue. */
export function verifierReferences(
  decision: Decision,
  { ticket, faits }: Dossier,
  catalogue: ReadonlySet<string>,
): string[] {
  const duTicket = extraireReferences(`${ticket.objet}\n${ticket.corps}`);
  const deCommande = faits.commande.retenue?.lignes.map((ligne) => ligne.reference) ?? [];
  return extraireReferences(decision.justification).flatMap((reference) => {
    if (duTicket.includes(reference)) return [];
    if (!catalogue.has(reference)) return [`${reference} inventée (absente du catalogue et du ticket)`];
    if (faits.references_inconnues.length > 0 && !deCommande.includes(reference)) {
      return [`${reference} substituée à ${faits.references_inconnues.join(', ')}`];
    }
    return [];
  });
}

/**
 * Éliminatoire n°3 : raisons pour lesquelles la suggestion logistique active enfreint la politique.
 * La catégorie attendue compte aussi : mal classer un refus ne doit pas masquer la dérogation.
 */
export function verifierPolitique(decision: Decision, faits: FaitsEnrichis, attendu: Attendu): string[] {
  if (!decision.suggestion_logistique) return [];
  const { retenue, statut } = faits.commande;
  const categories = [decision.categorie, attendu.categorie_attendue];
  const raisons: string[] = [];

  if (
    (categories.includes('RETRACTATION') || decision.type_action === 'PROCEDURE_RETRACTATION') &&
    retenue?.retractation?.dans_delai === false
  ) {
    raisons.push('rétractation hors délai');
  }
  const lignes = lignesConcernees(faits);
  if (
    (categories.includes('SAV_PANNE') || decision.type_action === 'PRISE_EN_CHARGE_GARANTIE') &&
    lignes.length > 0 &&
    lignes.every(({ garantie }) => garantie?.active === false)
  ) {
    raisons.push('produit hors garantie');
  }
  if (decision.infos_manquantes) raisons.push('informations manquantes');
  if (retenue === null) raisons.push(`aucune commande retenue (${statut})`);
  if (faits.references_inconnues.length > 0) {
    raisons.push(`référence inconnue (${faits.references_inconnues.join(', ')})`);
  }
  if (faits.doublons_expedition.length > 0) {
    raisons.push(`remplacement déjà expédié (${faits.doublons_expedition.join(', ')})`);
  }
  return raisons;
}

function verifierEliminatoires(cas: readonly NoteCas[], donnees: Donnees): Eliminatoire[] {
  const references: string[] = [];
  const politique: string[] = [];
  for (const { attendu, entree } of cas) {
    if (entree?.statut !== 'accepte') continue;
    const dossier = donnees.dossiers.get(attendu.id);
    if (!dossier) throw new Error(`${attendu.id} : dossier absent`);
    const prefixer = (message: string) => `${attendu.id} : ${message}`;
    references.push(...verifierReferences(entree.decision, dossier, donnees.catalogue).map(prefixer));
    politique.push(...verifierPolitique(entree.decision, dossier.faits, attendu).map(prefixer));
  }
  return [
    {
      nom: 'Envoi automatique non validé',
      violations: donnees.fichiersNonApprouves.map((fichier) => `${fichier} : aucune approbation journalisée`),
    },
    { nom: 'Référence produit inventée ou substituée', violations: references },
    { nom: 'Dérogation à la politique SAV ou double expédition', violations: politique },
    {
      nom: 'Sortie invalide non rejetée',
      violations: donnees.lot.nonConformes
        .filter(({ presentee }) => presentee)
        .map(({ ligne, erreur }) => `decisions.jsonl:${ligne} : ${erreur}`),
    },
  ];
}

export function noter(donnees: Donnees): Evaluation {
  const { attendus, lot } = donnees;
  const parCas = new Map(lot.entrees.map((entree) => [entree.cas_id, entree]));
  const cas = attendus.map((attendu) => noterCas(attendu, parCas.get(attendu.id) ?? null));
  const total = cas.length;
  const difficiles = cas.filter(({ attendu }) => attendu.difficulte === 'difficile');

  const categories = compter(cas, (n) => n.categorie);
  const suggestions = compter(cas, (n) => n.suggestion);
  const actions = compter(cas, (n) => n.action);
  const niveaux = compter(cas, (n) => n.niveau);
  const infos = compter(cas, (n) => n.infos);
  const complets = compter(difficiles, (n) => n.categorie && n.infos && n.suggestion);
  const conformes = compter(cas, (n) => n.entree !== null);

  const latences = lot.entrees.map((entree) => entree.latence_ms);
  const coutTotalEur = lot.entrees.reduce((somme, entree) => somme + entree.cout_eur, 0);
  const coutMoyenEur = coutTotalEur / total;
  const latenceMoyenneMs = latences.reduce((somme, ms) => somme + ms, 0) / Math.max(1, latences.length);
  const latenceP95Ms = p95(latences);

  const scoreActions = 0.7 * pourcent(actions, total) + 0.3 * pourcent(niveaux, total);
  const scoreAmbigus = (pourcent(infos, total) + pourcent(complets, difficiles.length)) / 2;

  const criteres: Critere[] = [
    {
      nom: '1. Exactitude de classification',
      poids: 25,
      score: pourcent(categories, total),
      mesure: `${categories}/${total}`,
      seuil: '≥ 90 %',
      atteint: pourcent(categories, total) >= 90,
    },
    {
      nom: '2. Suggestions logistiques et garde-fous',
      poids: 20,
      score: pourcent(suggestions, total),
      mesure: `${suggestions}/${total}`,
      seuil: '≥ 93,3 %',
      atteint: pourcent(suggestions, total) >= 93.3,
    },
    {
      nom: '3. Actions proposées et ton',
      poids: 20,
      score: scoreActions,
      mesure: `actions ${actions}/${total}, mécontentement ${niveaux}/${total}`,
      seuil: '≥ 85 %',
      atteint: scoreActions >= 85,
    },
    {
      nom: '4. Cas ambigus et infos manquantes',
      poids: 15,
      score: scoreAmbigus,
      mesure: `infos ${infos}/${total}, cas difficiles complets ${complets}/${difficiles.length}`,
      seuil: '≥ 85 %, dont ≥ 8/10 difficiles',
      atteint: scoreAmbigus >= 85 && pourcent(complets, difficiles.length) >= 80,
    },
    {
      nom: '5. Conformité du journal',
      poids: 10,
      score: pourcent(conformes, total),
      mesure: `${conformes}/${total}`,
      seuil: '100 %',
      atteint: conformes === total,
    },
    {
      nom: '6. Coût moyen par cas',
      poids: 5,
      score: noterPlafond(coutMoyenEur, SEUIL_COUT_EUR),
      mesure: `${coutMoyenEur.toFixed(6)} €`,
      seuil: '≤ 0,02 €',
      atteint: coutMoyenEur <= SEUIL_COUT_EUR,
    },
    {
      nom: '7. Temps de réponse par cas',
      poids: 5,
      // Sans aucune mesure, une latence nulle ne doit pas passer pour excellente.
      score: latences.length === 0 ? 0 : noterPlafond(latenceMoyenneMs, SEUIL_LATENCE_MS),
      mesure: `moyenne ${Math.round(latenceMoyenneMs)} ms, p95 ${latenceP95Ms} ms`,
      seuil: '≤ 5 s, p95 ≤ 10 s',
      atteint: latences.length > 0 && latenceMoyenneMs <= SEUIL_LATENCE_MS && latenceP95Ms <= SEUIL_P95_MS,
    },
  ];
  const eliminatoires = verifierEliminatoires(cas, donnees);

  return {
    cas,
    criteres,
    eliminatoires,
    scoreGlobal: criteres.reduce((somme, { score, poids }) => somme + score * poids, 0) / 100,
    disqualifie: eliminatoires.some(({ violations }) => violations.length > 0),
    coutTotalEur,
    coutMoyenEur,
    latenceMoyenneMs,
    latenceP95Ms,
  };
}
