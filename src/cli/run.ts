import { randomUUID } from 'node:crypto';
import { lireDecisions } from '../agent/journal.ts';
import { chargerPrompt, PROMPT_VERSION } from '../agent/prompt.ts';
import { Budget } from '../agent/traiterCas.ts';
import { traiterLot } from '../agent/traiterLot.ts';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import { creerDeepSeek } from '../llm/live.ts';
import { creerMock } from '../llm/mock.ts';
import { CasIdSchema } from '../schemas/journal.ts';
import { afficherResultat } from './affichage.ts';
import { extrairePrompt } from './options.ts';

// Usage : npm run traiter -- cas-01 | tous [--mock | --live] [--prompt <version>]

const TOUS = 'tous';

async function main(): Promise<void> {
  const [cible, ...options] = process.argv.slice(2);
  const { version: promptVersion = PROMPT_VERSION, reste } = extrairePrompt(options);
  const config = chargerConfig(process.env, reste);
  if (cible !== TOUS && !CasIdSchema.safeParse(cible).success) {
    throw new ErreurConfig('Usage : npm run traiter -- cas-NN | tous [--mock | --live] [--prompt <version>]');
  }

  const cas = chargerCas(config.casDir);
  const tickets = cible === TOUS ? cas : cas.filter(({ id }) => id === cible);
  if (tickets.length === 0) throw new ErreurDonnees(`${config.casDir} : ${cible} introuvable`);
  const referentiel = chargerReferentiel(config.referentielDir);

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

  const resultats = await traiterLot(tickets, referentiel, contexte, (ticket, resultat) =>
    afficherResultat(ticket.id, config.mode, promptVersion, resultat),
  );

  const rejets = resultats.filter(({ statut }) => statut === 'rejete').length;
  const [premier] = resultats;
  if (cible !== TOUS && premier?.statut === 'accepte') console.log(JSON.stringify(premier.decision, null, 2));
  // Relecture du fichier : la conformité est constatée sur ce qui a été écrit.
  const conformes = lireDecisions(config.outputDir).filter((e) => e.execution_id === executionId).length;
  console.log(
    `Exécution ${executionId} : ${conformes}/${tickets.length} entrée(s) de journal conforme(s), ` +
      `${rejets} rejet(s), ${contexte.budget.depenseEur.toFixed(6)} EUR max`,
  );
  console.log(`Journal : ${premier?.journal}`);
  if (rejets > 0 || conformes !== tickets.length) process.exitCode = 1;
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
