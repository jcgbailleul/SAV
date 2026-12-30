import { chargerPrompt, PROMPT_VERSION } from '../agent/prompt.ts';
import { Budget, traiterCas } from '../agent/traiterCas.ts';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import { creerDeepSeek } from '../llm/live.ts';
import { creerMock } from '../llm/mock.ts';
import { CasIdSchema } from '../schemas/journal.ts';

// Usage : npm run traiter -- cas-01 [--mock | --live]

async function main(): Promise<void> {
  const [casId, ...options] = process.argv.slice(2);
  const config = chargerConfig(process.env, options);
  const id = CasIdSchema.safeParse(casId);
  if (!id.success) throw new ErreurConfig('Usage : npm run traiter -- cas-NN [--mock | --live]');

  const ticket = chargerCas(config.casDir).find((cas) => cas.id === id.data);
  if (!ticket) throw new ErreurDonnees(`${config.casDir} : ${id.data} introuvable`);
  const faits = enrichir(ticket, chargerReferentiel(config.referentielDir));

  const resultat = await traiterCas(ticket, faits, {
    provider: config.llm ? creerDeepSeek(config.llm) : creerMock(),
    promptSysteme: chargerPrompt(),
    budget: new Budget(config.maxBatchCostEur),
    maxTentatives: config.maxRetries,
    outputDir: config.outputDir,
  });

  const { bilan } = resultat;
  console.log(
    `${ticket.id} | ${config.mode} | ${bilan.modele} | prompt ${PROMPT_VERSION} | ${bilan.appels} appel(s) | ` +
      `${bilan.tokensEntree} + ${bilan.tokensSortie} tokens | ${bilan.coutEur.toFixed(6)} EUR max | ${bilan.latenceMs} ms`,
  );
  if (resultat.statut === 'accepte') {
    console.log(JSON.stringify(resultat.decision, null, 2));
    return;
  }
  console.error(`${ticket.id} : rejeté (${resultat.motif})`);
  for (const erreur of resultat.erreurs) console.error(`  - ${erreur}`);
  console.error(`Rejet journalisé dans ${resultat.journal}`);
  process.exitCode = 1;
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
