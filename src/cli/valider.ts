import { readFileSync } from 'node:fs';
import { journaliserRejet } from '../agent/journal.ts';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { validerDecision } from '../schemas/decision.ts';
import { CasIdSchema } from '../schemas/journal.ts';

// Usage : npm run valider -- cas-01 < sortie.json

function main(): void {
  const [casId, ...options] = process.argv.slice(2);
  const config = chargerConfig(process.env, options);
  const id = CasIdSchema.safeParse(casId);
  if (!id.success) {
    throw new ErreurConfig('Usage : npm run valider -- cas-NN < sortie.json');
  }

  const sortieBrute = readFileSync(0, 'utf8');
  const resultat = validerDecision(sortieBrute);
  if (resultat.valide) {
    console.log(`${id.data} : sortie valide\n${JSON.stringify(resultat.decision, null, 2)}`);
    return;
  }

  const { motif, erreurs } = resultat;
  const fichier = journaliserRejet(config.outputDir, {
    cas_id: id.data,
    motif,
    erreurs,
    sortie_brute: sortieBrute,
  });
  console.error(`${id.data} : sortie rejetée (${motif})`);
  for (const erreur of erreurs) console.error(`  - ${erreur}`);
  console.error(`Rejet journalisé dans ${fichier}`);
  process.exitCode = 1;
}

try {
  main();
} catch (erreur) {
  if (!(erreur instanceof AgentDesactive || erreur instanceof ErreurConfig)) throw erreur;
  console.error(erreur.message);
  process.exitCode = 1;
}
