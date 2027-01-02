import { parseArgs } from 'node:util';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { ErreurDonnees } from '../data/loader.ts';
import { initialiserDemo, trouverBrouillonsDemo } from '../demo/etat.ts';
import { lirePort, servir } from './serveurLocal.ts';

// Usage : npm run demo -- [--mock] [--port <N>]

const USAGE = 'Usage : npm run demo -- [--mock] [--port <N>]';

function lireOptions(args: readonly string[]): number {
  let options: { live?: boolean; port?: string };
  try {
    options = parseArgs({
      args: [...args],
      options: { mock: { type: 'boolean' }, live: { type: 'boolean' }, port: { type: 'string' } },
    }).values;
  } catch (cause) {
    throw new ErreurConfig(`Arguments invalides : ${(cause as Error).message}\n${USAGE}`, { cause });
  }
  if (options.live) {
    throw new ErreurConfig(`Option --live refusée : la démo n'appelle jamais le modèle.\n${USAGE}`);
  }
  return lirePort(options.port, USAGE);
}

async function main(): Promise<void> {
  // Kill switch d'abord. Aucun appel modèle ici : le mode mock évite d'exiger une clé API.
  chargerConfig(process.env, ['--mock']);
  const port = lireOptions(process.argv.slice(2));

  const brouillons = trouverBrouillonsDemo();
  initialiserDemo();
  const serveur = await servir({ port, brouillons }, 'Démo arrêtée.');
  console.log(`Démo locale : ${serveur.url} (données fictives, aucun envoi réel, Ctrl+C pour arrêter)`);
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
