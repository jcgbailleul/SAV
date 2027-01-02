import { setTimeout as patienter } from 'node:timers/promises';
import type { z } from 'zod';
import { journaliserBrouillon, tronquerSortie } from '../agent/journal.ts';
import type { Budget } from '../agent/traiterCas.ts';
import type { ModeLlm } from '../config.ts';
import type { Referentiel, Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import { ErreurLlm } from '../llm/provider.ts';
import type { LlmProvider, ReponseLlm } from '../llm/provider.ts';
import { APPELS_MAX_BROUILLON, SortieBrouillonSchema } from '../schemas/brouillon.ts';
import type {
  Constat,
  EntreeBrouillon,
  MotifRejetBrouillonSchema,
  SortieBrouillon,
} from '../schemas/brouillon.ts';
import type { EntreeAcceptee } from '../schemas/journal.ts';
import { controlerBrouillon } from './controler.ts';
import { filtrer } from './dossier.ts';
import type { DossierRedaction } from './dossier.ts';
import { construireRequeteBrouillon, PROMPT_BROUILLON_VERSION } from './prompt.ts';
import { assembler } from './trame.ts';

const PAUSE_ERREUR_TRANSITOIRE_MS = 1_000;

type MotifRejet = z.infer<typeof MotifRejetBrouillonSchema>;

export interface ContexteRedaction {
  /** Partagé par tous les cas d'un même passage : il permet de relire le passage entier. */
  readonly executionId: string;
  readonly mode: ModeLlm;
  /** Un fournisseur par dossier : le mode mock répond à partir des faits, sans lire la requête. */
  readonly creerProvider: (dossier: DossierRedaction) => LlmProvider;
  readonly promptSysteme: string;
  readonly referentiel: Referentiel;
  readonly budget: Budget;
  /** Premier appel compris ; jamais plus de `APPELS_MAX_BROUILLON`. */
  readonly maxAppels: number;
  /** Dossier du lot, qui reçoit brouillons.jsonl. */
  readonly revueDir: string;
  /** Attente avant de relancer une erreur transitoire ; remplaçable dans les tests. */
  readonly pause?: (ms: number) => Promise<unknown>;
}

export interface ResultatRedaction {
  readonly entree: EntreeBrouillon;
  /** Chemin du journal qui contient l'entrée. */
  readonly journal: string;
}

type Verdict =
  | { readonly valide: true; readonly sortie: SortieBrouillon; readonly avertissements: readonly Constat[] }
  | {
      readonly valide: false;
      readonly motif: MotifRejet;
      /** Détail destiné au journal local. */
      readonly erreurs: readonly string[];
      /** Seuls textes transmis au modèle lors du second appel. */
      readonly messages: readonly string[];
    };

const decrire = ({ code, message, extrait }: Constat): string =>
  `${code} : ${message}${extrait ? ` (« ${extrait} »)` : ''}`;

function juger(reponse: ReponseLlm, ticket: Ticket, dossier: DossierRedaction, contexte: ContexteRedaction): Verdict {
  if (!reponse.complete) {
    return {
      valide: false,
      motif: 'reponse_incomplete',
      erreurs: [`arrêt : ${reponse.raisonArret}`],
      messages: ['réponse interrompue avant la fin : rédiger un texte plus court'],
    };
  }
  let brut: unknown;
  try {
    brut = JSON.parse(reponse.contenu);
  } catch (cause) {
    // Le message de JSON.parse recopie un passage de la sortie : il reste au journal.
    return {
      valide: false,
      motif: 'json_invalide',
      erreurs: [(cause as Error).message],
      messages: ['réponse illisible : un objet JSON valide est attendu, sans texte autour'],
    };
  }
  const lecture = SortieBrouillonSchema.safeParse(brut);
  if (!lecture.success) {
    const erreurs = lecture.error.issues.map(({ path, message }) =>
      path.length > 0 ? `${path.join('.')} : ${message}` : message,
    );
    return { valide: false, motif: 'schema_invalide', erreurs, messages: erreurs };
  }
  const { erreurs, avertissements } = controlerBrouillon(lecture.data.corps, {
    origine: 'modele',
    dossier,
    ticket,
    referentiel: contexte.referentiel,
    prompt: contexte.promptSysteme,
  });
  if (erreurs.length === 0) return { valide: true, sortie: lecture.data, avertissements };
  return {
    valide: false,
    motif: 'controle_brouillon',
    erreurs: erreurs.map(decrire),
    messages: erreurs.map(({ message }) => message),
  };
}

/** Rédige la réponse d'un cas en 2 appels au plus, toutes causes confondues ; une entrée de journal par cas. */
export async function rediger(
  ticket: Ticket,
  source: EntreeAcceptee,
  contexte: ContexteRedaction,
): Promise<ResultatRedaction> {
  // Heure réelle de l'exécution : n'intervient dans aucun calcul de délai.
  const debut = new Date().toISOString();
  const chrono = performance.now();
  const identite = () => ({
    execution_id: contexte.executionId,
    decision_execution_id: source.execution_id,
    cas_id: ticket.id,
    debut,
    fin: new Date().toISOString(),
  });
  const conclure = (entree: EntreeBrouillon): ResultatRedaction => ({
    entree,
    journal: journaliserBrouillon(contexte.revueDir, entree),
  });

  if (source.decision.type_action === 'CLASSEMENT_SANS_SUITE') {
    return conclure({
      statut: 'sans_objet',
      ...identite(),
      appels: 0,
      tokens_entree: 0,
      tokens_sortie: 0,
      cout_eur: 0,
    });
  }

  const faits = enrichir(ticket, contexte.referentiel);
  const dossier = filtrer(faits, source.decision, ticket);
  const provider = contexte.creerProvider(dossier);
  const { issue, consommation } = await interroger(ticket, dossier, provider, contexte);
  const commun = {
    ...identite(),
    latence_ms: Math.round(performance.now() - chrono),
    mode: contexte.mode,
    prompt_version: PROMPT_BROUILLON_VERSION,
    modele: provider.modele,
    ...consommation,
  };
  if (issue.statut === 'rejete') {
    return conclure({
      statut: 'rejete',
      ...commun,
      motif: issue.motif,
      erreurs: issue.erreurs,
      sortie_brute: tronquerSortie(issue.sortieBrute),
    });
  }
  return conclure({
    statut: 'accepte',
    ...commun,
    brouillon: assembler(ticket, faits.client, issue.sortie.corps),
    points_a_verifier: issue.sortie.points_a_verifier,
    avertissements: [...issue.avertissements],
    erreurs_premier_appel: issue.erreurs,
  });
}

type Issue =
  | {
      readonly statut: 'accepte';
      readonly sortie: SortieBrouillon;
      readonly avertissements: readonly Constat[];
      /** Erreurs de l'appel précédent, s'il y en a eu un. */
      readonly erreurs: string[];
    }
  | {
      readonly statut: 'rejete';
      readonly motif: MotifRejet;
      readonly erreurs: string[];
      readonly sortieBrute: string;
    };

async function interroger(
  ticket: Ticket,
  dossier: DossierRedaction,
  provider: LlmProvider,
  contexte: ContexteRedaction,
): Promise<{
  issue: Issue;
  consommation: { appels: number; tokens_entree: number; tokens_sortie: number; cout_eur: number };
}> {
  const { budget, promptSysteme, pause = patienter } = contexte;
  const maxAppels = Math.min(contexte.maxAppels, APPELS_MAX_BROUILLON);
  const consommation = { appels: 0, tokens_entree: 0, tokens_sortie: 0, cout_eur: 0 };
  const imputer = (coutEur: number) => {
    budget.imputer(coutEur);
    consommation.cout_eur += coutEur;
  };
  const erreurs: string[] = [];
  let messages: readonly string[] = [];
  let motif: MotifRejet = 'erreur_fournisseur';
  let sortieBrute = '';

  // Seule boucle d'appels : le fournisseur live n'effectue aucune relance de son côté.
  while (consommation.appels < maxAppels) {
    const requete = construireRequeteBrouillon(promptSysteme, ticket, dossier, messages);
    const coutMax = provider.coutMaxEur(requete);
    if (!budget.autorise(coutMax)) {
      motif = 'plafond_cout';
      erreurs.push(
        `plafond de ${budget.plafondEur} EUR : ${budget.depenseEur.toFixed(6)} dépensés, ` +
          `jusqu'à ${coutMax.toFixed(6)} pour l'appel suivant`,
      );
      break;
    }

    consommation.appels += 1;
    const noter = (details: readonly string[]) =>
      erreurs.push(...details.map((detail) => `appel ${consommation.appels} : ${detail}`));
    let reponse: ReponseLlm;
    try {
      reponse = await provider.generer(requete);
    } catch (erreur) {
      if (!(erreur instanceof ErreurLlm)) throw erreur;
      imputer(erreur.coutEur);
      motif = 'erreur_fournisseur';
      sortieBrute = '';
      noter([erreur.message]);
      if (!erreur.transitoire) break;
      if (consommation.appels < maxAppels) await pause(PAUSE_ERREUR_TRANSITOIRE_MS);
      continue;
    }

    imputer(reponse.coutEur);
    consommation.tokens_entree += reponse.tokensEntree;
    consommation.tokens_sortie += reponse.tokensSortie;

    const verdict = juger(reponse, ticket, dossier, contexte);
    if (verdict.valide) {
      const { sortie, avertissements } = verdict;
      return { issue: { statut: 'accepte', sortie, avertissements, erreurs }, consommation };
    }
    ({ motif, messages } = verdict);
    sortieBrute = reponse.contenu;
    noter(verdict.erreurs);
  }

  return { issue: { statut: 'rejete', motif, erreurs, sortieBrute }, consommation };
}
