import { setTimeout as patienter } from 'node:timers/promises';
import type { Ticket } from '../data/loader.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import { ErreurLlm } from '../llm/provider.ts';
import type { LlmProvider, ReponseLlm } from '../llm/provider.ts';
import { validerDecision } from '../schemas/decision.ts';
import type { Decision } from '../schemas/decision.ts';
import type { MotifRejet } from '../schemas/journal.ts';
import { controlerDecision } from './controler.ts';
import { journaliserRejet } from './journal.ts';
import { construireRequete } from './prompt.ts';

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
  readonly provider: LlmProvider;
  readonly promptSysteme: string;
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
  readonly latenceMs: number;
}

export type ResultatCas =
  | { readonly statut: 'accepte'; readonly decision: Decision; readonly bilan: Bilan }
  | {
      readonly statut: 'rejete';
      readonly motif: MotifRejet;
      readonly erreurs: readonly string[];
      readonly journal: string;
      readonly bilan: Bilan;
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

/** Traite un cas en `maxTentatives` appels au plus ; tout échec final est journalisé. */
export async function traiterCas(ticket: Ticket, faits: FaitsEnrichis, contexte: Contexte): Promise<ResultatCas> {
  const { provider, budget, maxTentatives, outputDir, pause = patienter } = contexte;
  const requete = construireRequete(contexte.promptSysteme, ticket, faits);
  const coutMax = provider.coutMaxEur(requete);

  const bilan = { modele: provider.modele, appels: 0, tokensEntree: 0, tokensSortie: 0, coutEur: 0, latenceMs: 0 };
  const imputer = (coutEur: number) => {
    budget.imputer(coutEur);
    bilan.coutEur += coutEur;
  };
  const erreurs: string[] = [];
  let motif: MotifRejet = 'erreur_fournisseur';
  let sortieBrute = '';

  while (bilan.appels < maxTentatives) {
    if (!budget.autorise(coutMax)) {
      motif = 'plafond_cout';
      erreurs.push(
        `plafond de ${budget.plafondEur} EUR : ${budget.depenseEur.toFixed(6)} dépensés, ` +
          `jusqu'à ${coutMax.toFixed(6)} pour l'appel suivant`,
      );
      break;
    }

    bilan.appels += 1;
    const debut = performance.now();
    let reponse: ReponseLlm;
    try {
      reponse = await provider.generer(requete);
    } catch (erreur) {
      if (!(erreur instanceof ErreurLlm)) throw erreur;
      imputer(erreur.coutEur);
      motif = 'erreur_fournisseur';
      sortieBrute = '';
      erreurs.push(`appel ${bilan.appels} : ${erreur.message}`);
      if (!erreur.transitoire) break;
      if (bilan.appels < maxTentatives) await pause(PAUSE_ERREUR_TRANSITOIRE_MS);
      continue;
    } finally {
      bilan.latenceMs += Math.round(performance.now() - debut);
    }

    imputer(reponse.coutEur);
    bilan.tokensEntree += reponse.tokensEntree;
    bilan.tokensSortie += reponse.tokensSortie;

    const verdict = juger(reponse, ticket, faits);
    if (verdict.valide) return { statut: 'accepte', decision: verdict.decision, bilan };
    motif = verdict.motif;
    sortieBrute = reponse.contenu;
    erreurs.push(...verdict.erreurs.map((erreur) => `appel ${bilan.appels} : ${erreur}`));
  }

  const journal = journaliserRejet(outputDir, { cas_id: ticket.id, motif, erreurs, sortie_brute: sortieBrute });
  return { statut: 'rejete', motif, erreurs, journal, bilan };
}
