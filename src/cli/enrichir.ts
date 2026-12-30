import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import { CasIdSchema } from '../schemas/journal.ts';

// Usage : npm run enrichir -- cas-12

function main(): void {
  const [casId, ...options] = process.argv.slice(2);
  const config = chargerConfig(process.env, options);
  const id = CasIdSchema.safeParse(casId);
  if (!id.success) throw new ErreurConfig('Usage : npm run enrichir -- cas-NN');

  const ticket = chargerCas(config.casDir).find((cas) => cas.id === id.data);
  if (!ticket) throw new ErreurDonnees(`${config.casDir} : ${id.data} introuvable`);
  console.log(JSON.stringify(enrichir(ticket, chargerReferentiel(config.referentielDir)), null, 2));
}

try {
  main();
} catch (erreur) {
  const attendue =
    erreur instanceof AgentDesactive || erreur instanceof ErreurConfig || erreur instanceof ErreurDonnees;
  if (!attendue) throw erreur;
  console.error(erreur.message);
  process.exitCode = 1;
}
