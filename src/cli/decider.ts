import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import { CasIdSchema } from '../schemas/journal.ts';
import { appliquerValidation, ErreurValidation } from '../validation/dispatchSimule.ts';

// Usage : npm run decider -- cas-01 --approuver | --refuser

const CHOIX = new Map<string | undefined, 'APPROVED' | 'REJECTED'>([
  ['--approuver', 'APPROVED'],
  ['--refuser', 'REJECTED'],
]);

function main(): void {
  // Aucun appel modèle ici : le mode mock évite d'exiger une clé API.
  const config = chargerConfig(process.env, ['--mock']);
  const [casId, option, ...surplus] = process.argv.slice(2);
  const id = CasIdSchema.safeParse(casId);
  const choix = CHOIX.get(option);
  if (!id.success || !choix || surplus.length > 0) {
    throw new ErreurConfig('Usage : npm run decider -- cas-NN --approuver | --refuser');
  }

  const ticket = chargerCas(config.casDir).find((cas) => cas.id === id.data);
  if (!ticket) throw new ErreurDonnees(`${config.casDir} : ${id.data} introuvable`);
  const { validation, fichiers } = appliquerValidation(
    choix,
    ticket,
    chargerReferentiel(config.referentielDir),
    config.outputDir,
  );
  console.log(`${id.data} : ${validation.statut} (validation humaine simulée, aucun envoi réel)`);
  for (const fichier of fichiers) console.log(`  - ${fichier}`);
}

try {
  main();
} catch (erreur) {
  const attendue =
    erreur instanceof AgentDesactive ||
    erreur instanceof ErreurConfig ||
    erreur instanceof ErreurDonnees ||
    erreur instanceof ErreurValidation;
  if (!attendue) throw erreur;
  console.error(erreur.message);
  process.exitCode = 1;
}
