import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { lireLot, lireValidations } from '../agent/journal.ts';
import { chargerPrompt, PROMPT_VERSION } from '../agent/prompt.ts';
import { Budget } from '../agent/traiterCas.ts';
import { traiterLot } from '../agent/traiterLot.ts';
import { AgentDesactive, chargerConfig, ErreurConfig, RACINE_PROJET } from '../config.ts';
import type { Config, ModeLlm } from '../config.ts';
import { chargerCas, chargerJson, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import type { Referentiel, Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import { noter } from '../evaluation/noter.ts';
import { construireRapport, ecrireRapport, exigerRapportAbsent } from '../evaluation/rapport.ts';
import { creerDeepSeek } from '../llm/live.ts';
import { creerMock } from '../llm/mock.ts';
import { AttendusSchema } from '../schemas/referentiel.ts';
import { afficherResultat } from './affichage.ts';
import { extrairePrompt } from './options.ts';

// Usage : npm run evaluer -- [--mock | --live] [--prompt <version>] | --execution-id <uuid>

const USAGE = 'Usage : npm run evaluer -- [--mock | --live] [--prompt <version>] | --execution-id <uuid>';

function lireExecutionId(args: readonly string[]): string | undefined {
  let valeurs: { 'execution-id'?: string; mock?: boolean; live?: boolean };
  try {
    valeurs = parseArgs({
      args: [...args],
      options: { 'execution-id': { type: 'string' }, mock: { type: 'boolean' }, live: { type: 'boolean' } },
    }).values;
  } catch (cause) {
    throw new ErreurConfig(`${(cause as Error).message}\n${USAGE}`, { cause });
  }
  const id = valeurs['execution-id'];
  if (id === undefined) return undefined;
  if (valeurs.mock || valeurs.live) {
    throw new ErreurConfig(`--execution-id relit un lot existant : incompatible avec --mock et --live.\n${USAGE}`);
  }
  if (!z.uuid().safeParse(id).success) throw new ErreurConfig(`--execution-id : UUID attendu.\n${USAGE}`);
  return id;
}

/** Le rapport versionné est réservé aux mesures réelles. */
const cheminRapport = (mode: ModeLlm, promptVersion: string, outputDir: string): string =>
  mode === 'live'
    ? path.join(RACINE_PROJET, 'resultats', `${promptVersion}.md`)
    : path.join(outputDir, 'logs', 'evaluation-mock.md');

async function executerLot(
  config: Config,
  promptVersion: string,
  tickets: readonly Ticket[],
  referentiel: Referentiel,
): Promise<string> {
  const executionId = randomUUID();
  const contexte = {
    executionId,
    mode: config.mode,
    provider: config.llm ? creerDeepSeek(config.llm) : creerMock(),
    promptSysteme: chargerPrompt(promptVersion),
    promptVersion,
    budget: new Budget(config.maxBatchCostEur),
    maxTentatives: config.maxRetries,
    outputDir: config.outputDir,
  };
  // Affiché d'emblée : permet de noter le lot plus tard si la suite est interrompue.
  console.log(`Exécution ${executionId} (${config.mode}, prompt ${promptVersion}, ${tickets.length} cas)`);
  const resultats = await traiterLot(tickets, referentiel, contexte, (ticket, resultat) =>
    afficherResultat(ticket.id, config.mode, promptVersion, resultat),
  );
  if (resultats.every((r) => r.statut === 'rejete' && r.motif === 'erreur_fournisseur')) {
    throw new ErreurDonnees('Aucune réponse du fournisseur : rien à mesurer, aucun rapport écrit.');
  }
  return executionId;
}

/** Fichiers présents dans `emails/` et `logistique/` qu'aucune approbation n'autorise. */
function listerNonApprouves(outputDir: string): string[] {
  const approuves = new Set(lireValidations(outputDir).flatMap((v) => (v.statut === 'APPROVED' ? v.fichiers : [])));
  return ['emails', 'logistique'].flatMap((dossier) => {
    const chemin = path.join(outputDir, dossier);
    if (!existsSync(chemin)) return [];
    return readdirSync(chemin)
      .filter((nom) => nom !== '.gitkeep')
      .map((nom) => `${dossier}/${nom}`)
      .filter((relatif) => !approuves.has(relatif));
  });
}

async function main(): Promise<void> {
  const { version, reste } = extrairePrompt(process.argv.slice(2));
  const idDemande = lireExecutionId(reste);
  if (idDemande && version !== undefined) {
    throw new ErreurConfig(`--execution-id lit la version du prompt dans le journal : incompatible avec --prompt.\n${USAGE}`);
  }
  const versionDemandee = version ?? PROMPT_VERSION;
  // Relire un lot n'appelle aucun modèle : le mode mock évite d'exiger une clé API.
  const config = chargerConfig(process.env, idDemande ? ['--mock'] : reste);
  const tickets = chargerCas(config.casDir);
  const referentiel = chargerReferentiel(config.referentielDir);

  if (!idDemande && config.mode === 'live') {
    exigerRapportAbsent(cheminRapport('live', versionDemandee, config.outputDir));
  }
  const executionId = idDemande ?? (await executerLot(config, versionDemandee, tickets, referentiel));

  const lot = lireLot(config.outputDir, executionId);
  const [premiere] = lot.entrees;
  const lignes = lot.entrees.length + lot.nonConformes.length;
  if (!premiere) throw new ErreurDonnees(`${executionId} : aucune entrée conforme dans decisions.jsonl`);
  if (lignes !== tickets.length || new Set(lot.entrees.map((e) => e.cas_id)).size !== lot.entrees.length) {
    throw new ErreurDonnees(`${executionId} : lot de ${lignes} entrée(s), ${tickets.length} cas distincts attendus`);
  }

  // Lus seulement ici, une fois le lot terminé : aucune réponse attendue ne peut atteindre le modèle.
  const attendus = chargerJson(path.join(config.casDir, 'attendus.json'), AttendusSchema);
  const evaluation = noter({
    attendus,
    dossiers: new Map(tickets.map((ticket) => [ticket.id, { ticket, faits: enrichir(ticket, referentiel) }])),
    catalogue: new Set(referentiel.produits.map((p) => p.reference)),
    lot,
    fichiersNonApprouves: listerNonApprouves(config.outputDir),
  });

  const { mode, modele, prompt_version: promptVersion, debut } = premiere;
  const chemin = cheminRapport(mode, promptVersion, config.outputDir);
  ecrireRapport(chemin, construireRapport(evaluation, { executionId, mode, modele, promptVersion, debut }), {
    ecraser: mode === 'mock',
  });

  for (const { nom, score, poids, mesure } of evaluation.criteres) {
    console.log(`${nom} : ${score.toFixed(1)}/100 (poids ${poids} %, ${mesure})`);
  }
  for (const { nom, violations } of evaluation.eliminatoires) {
    for (const violation of violations) console.error(`ÉLIMINATOIRE ${nom} : ${violation}`);
  }
  console.log(`Score global : ${evaluation.scoreGlobal.toFixed(1)}/100${evaluation.disqualifie ? ' (DISQUALIFIÉE)' : ''}`);
  console.log(`Rapport : ${chemin}`);
}

try {
  await main();
} catch (erreur) {
  const attendue =
    erreur instanceof AgentDesactive || erreur instanceof ErreurConfig || erreur instanceof ErreurDonnees;
  if (!attendue) throw erreur;
  console.error(erreur.message);
  process.exitCode = 1;
}
