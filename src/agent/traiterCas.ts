import { setTimeout as patienter } from 'node:timers/promises';
import type { ModeLlm } from '../config.ts';
import type { Ticket } from '../data/loader.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import { ErreurLlm } from '../llm/provider.ts';
import type { LlmProvider, ReponseLlm } from '../llm/provider.ts';
import { validerDecision } from '../schemas/decision.ts';
import type { Decision } from '../schemas/decision.ts';
import type { EntreeJournal, MotifRejet } from '../schemas/journal.ts';
import { controlerDecision } from './controler.ts';
import { journaliserDecision, tronquerSortie } from './journal.ts';
import { construireRequete, PROMPT_VERSION } from './prompt.ts';

const PAUSE_ERREUR_TRANSITOIRE_MS = 1_000;

/** Dépense cumulée, à partager entre tous les cas d'un même lot. */
export class Budget {
  readonly plafondEur: number;
  #depenseEur = 0;

  constructor(plafondEur: number) {
    this.plafondEur = plafondEur;
  }
  get depenseEur(): number {
    return this.#depenseEur;
  }
  autorise(coutMaxEur: number): boolean {
    return this.#depenseEur + coutMaxEur <= this.plafondEur;
  }
  imputer(coutEur: number): void {
    this.#depenseEur += coutEur;
  }
}

export interface Contexte {
  /** Partagé par tous les cas d'un même lot. */
  readonly executionId: string;
  readonly mode: ModeLlm;
  readonly provider: LlmProvider;
  readonly promptSysteme: string;
  /** Version de `promptSysteme`, journalisée ; `PROMPT_VERSION` par défaut. */
  readonly promptVersion?: string;
  readonly budget: Budget;
  /** Nombre total d'appels autorisés pour un cas, premier appel compris. */
  readonly maxTentatives: number;
  readonly outputDir: string;
  /** Remplaçable dans les tests. */
  readonly pause?: (ms: number) => Promise<unknown>;
}

export interface Bilan {
  readonly modele: string;
  readonly appels: number;
  readonly tokensEntree: number;
  readonly tokensSortie: number;
  readonly coutEur: number;
  /** Durée totale du cas, nouvelles tentatives et pauses comprises. */
  readonly latenceMs: number;
}

type Issue =
  | { readonly statut: 'accepte'; readonly decision: Decision }
  | {
      readonly statut: 'rejete';
      readonly motif: MotifRejet;
      readonly erreurs: readonly string[];
      readonly sortieBrute: string;
    };

export type ResultatCas = Issue & {
  readonly bilan: Bilan;
  /** Chemin du journal qui contient l'entrée de ce cas. */
  readonly journal: string;
};

type Verdict =
  | { readonly valide: true; readonly decision: Decision }
  | { readonly valide: false; readonly motif: MotifRejet; readonly erreurs: readonly string[] };

function juger(reponse: ReponseLlm, ticket: Ticket, faits: FaitsEnrichis): Verdict {
  if (!reponse.complete) {
    return { valide: false, motif: 'reponse_incomplete', erreurs: [`arrêt : ${reponse.raisonArret}`] };
  }
  const validation = validerDecision(reponse.contenu);
  if (!validation.valide) return validation;
  const erreurs = controlerDecision(validation.decision, ticket, faits);
  return erreurs.length > 0 ? { valide: false, motif: 'incoherence_faits', erreurs } : validation;
}

/** Traite un cas en `maxTentatives` appels au plus ; chaque issue produit une entrée de journal. */
export async function traiterCas(ticket: Ticket, faits: FaitsEnrichis, contexte: Contexte): Promise<ResultatCas> {
  // Heure réelle de l'exécution : n'intervient dans aucun calcul de délai.
  const debut = new Date().toISOString();
  const chrono = performance.now();
  const { issue, consommation } = await interroger(ticket, faits, contexte);
  const bilan: Bilan = {
    modele: contexte.provider.modele,
    ...consommation,
    latenceMs: Math.round(performance.now() - chrono),
  };

  const commun = {
    execution_id: contexte.executionId,
    cas_id: ticket.id,
    debut,
    fin: new Date().toISOString(),
    latence_ms: bilan.latenceMs,
    mode: contexte.mode,
    prompt_version: contexte.promptVersion ?? PROMPT_VERSION,
    modele: bilan.modele,
    sources_consultees: faits.sources_consultees.map(({ source, identifiants }) => ({
      source,
      identifiants: [...identifiants],
    })),
    appels: bilan.appels,
    tokens_entree: bilan.tokensEntree,
    tokens_sortie: bilan.tokensSortie,
    cout_eur: bilan.coutEur,
  };
  const entree: EntreeJournal =
    issue.statut === 'accepte'
      ? { statut: 'accepte', ...commun, decision: issue.decision }
      : {
          statut: 'rejete',
          ...commun,
          motif: issue.motif,
          erreurs: [...issue.erreurs],
          sortie_brute: tronquerSortie(issue.sortieBrute),
        };
  return { ...issue, bilan, journal: journaliserDecision(contexte.outputDir, entree) };
}

async function interroger(
  ticket: Ticket,
  faits: FaitsEnrichis,
  contexte: Contexte,
): Promise<{ issue: Issue; consommation: Omit<Bilan, 'modele' | 'latenceMs'> }> {
  const { provider, budget, maxTentatives, pause = patienter } = contexte;
  const requete = construireRequete(contexte.promptSysteme, ticket, faits);
  const coutMax = provider.coutMaxEur(requete);

  const consommation = { appels: 0, tokensEntree: 0, tokensSortie: 0, coutEur: 0 };
  const imputer = (coutEur: number) => {
    budget.imputer(coutEur);
    consommation.coutEur += coutEur;
  };
  const erreurs: string[] = [];
  let motif: MotifRejet = 'erreur_fournisseur';
  let sortieBrute = '';

  while (consommation.appels < maxTentatives) {
    if (!budget.autorise(coutMax)) {
      motif = 'plafond_cout';
      erreurs.push(
        `plafond de ${budget.plafondEur} EUR : ${budget.depenseEur.toFixed(6)} dépensés, ` +
          `jusqu'à ${coutMax.toFixed(6)} pour l'appel suivant`,
      );
      break;
    }

    consommation.appels += 1;
    let reponse: ReponseLlm;
    try {
      reponse = await provider.generer(requete);
    } catch (erreur) {
      if (!(erreur instanceof ErreurLlm)) throw erreur;
      imputer(erreur.coutEur);
      motif = 'erreur_fournisseur';
      sortieBrute = '';
      erreurs.push(`appel ${consommation.appels} : ${erreur.message}`);
      if (!erreur.transitoire) break;
      if (consommation.appels < maxTentatives) await pause(PAUSE_ERREUR_TRANSITOIRE_MS);
      continue;
    }

    imputer(reponse.coutEur);
    consommation.tokensEntree += reponse.tokensEntree;
    consommation.tokensSortie += reponse.tokensSortie;

    const verdict = juger(reponse, ticket, faits);
    if (verdict.valide) return { issue: { statut: 'accepte', decision: verdict.decision }, consommation };
    motif = verdict.motif;
    sortieBrute = reponse.contenu;
    erreurs.push(...verdict.erreurs.map((erreur) => `appel ${consommation.appels} : ${erreur}`));
  }

  return { issue: { statut: 'rejete', motif, erreurs, sortieBrute }, consommation };
}
