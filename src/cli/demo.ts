import { parseArgs } from 'node:util';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { ErreurDonnees } from '../data/loader.ts';
import { initialiserDemo } from '../demo/etat.ts';
import { demarrerServeur, PORT_DEFAUT } from '../demo/serveur.ts';
import type { ServeurDemo } from '../demo/serveur.ts';

// Usage : npm run demo -- [--mock] [--port <N>]

const USAGE = 'Usage : npm run demo -- [--mock] [--port <N>]';

function lirePort(args: readonly string[]): number {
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
  if (options.port === undefined) return PORT_DEFAUT;
  const port = /^\d{1,5}$/.test(options.port) ? Number(options.port) : NaN;
  // Sous 1024, les ports sont réservés au système ; 0 désigne un port libre.
  if (port !== 0 && !(port >= 1024 && port <= 65_535)) {
    throw new ErreurConfig(`--port : entier de 1024 à 65535 attendu, ou 0 pour un port libre.\n${USAGE}`);
  }
  return port;
}

async function ouvrir(port: number): Promise<ServeurDemo> {
  try {
    return await demarrerServeur({ port });
  } catch (cause) {
    const { code, message } = cause as NodeJS.ErrnoException;
    const raison = code === 'EADDRINUSE' ? 'déjà utilisé, en choisir un autre avec --port <N>' : message;
    throw new ErreurConfig(`Port ${port} indisponible : ${raison}`, { cause });
  }
}

async function main(): Promise<void> {
  // Kill switch d'abord. Aucun appel modèle ici : le mode mock évite d'exiger une clé API.
  chargerConfig(process.env, ['--mock']);
  const port = lirePort(process.argv.slice(2));

  initialiserDemo();
  const serveur = await ouvrir(port);
  const arreter = () => {
    console.log('Démo arrêtée.');
    void serveur.fermer();
  };
  process.once('SIGINT', arreter);
  process.once('SIGTERM', arreter);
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
