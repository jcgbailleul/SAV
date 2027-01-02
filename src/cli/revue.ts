import path from 'node:path';
import { parseArgs } from 'node:util';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { ErreurDonnees } from '../data/loader.ts';
import { initialiserRevue, selectionnerPassage } from '../demo/revue.ts';
import { estNomLot, LOTS } from '../redaction/lots.ts';
import type { NomLot } from '../redaction/lots.ts';
import { lirePort, servir } from './serveurLocal.ts';

// Revue humaine des brouillons déjà rédigés : aucun appel au modèle, aucun envoi réel.

const USAGE = 'Usage : npm run revue -- --lot initial | hors-echantillon [--execution <uuid>] [--port <N>]';

interface Options {
  readonly lot: NomLot;
  readonly execution: string | undefined;
  readonly port: number;
}

function lireOptions(args: readonly string[]): Options {
  let options: { live?: boolean; lot?: string; execution?: string; port?: string };
  try {
    options = parseArgs({
      args: [...args],
      options: {
        mock: { type: 'boolean' },
        live: { type: 'boolean' },
        lot: { type: 'string' },
        execution: { type: 'string' },
        port: { type: 'string' },
      },
    }).values;
  } catch (cause) {
    throw new ErreurConfig(`Arguments invalides : ${(cause as Error).message}\n${USAGE}`, { cause });
  }
  if (options.live) throw new ErreurConfig(`Option --live refusée : la revue n'appelle jamais le modèle.\n${USAGE}`);
  if (options.lot === undefined) throw new ErreurConfig(`Option --lot obligatoire.\n${USAGE}`);
  if (!estNomLot(options.lot)) throw new ErreurConfig(`Lot inconnu : « ${options.lot} ».\n${USAGE}`);
  return { lot: options.lot, execution: options.execution, port: lirePort(options.port, USAGE) };
}

async function main(): Promise<void> {
  // Kill switch d'abord. Aucun appel modèle ici : le mode mock évite d'exiger une clé API.
  const config = chargerConfig(process.env, ['--mock']);
  const { lot: nomLot, execution, port } = lireOptions(process.argv.slice(2));

  const lot = LOTS[nomLot];
  const lotDir = path.join(config.outputDir, 'revue', nomLot);
  // Le passage est choisi avant d'ouvrir le moindre ticket.
  const passage = selectionnerPassage(lot, lotDir, execution);
  const { chemins, brouillons } = initialiserRevue(lot, lotDir, passage, config.referentielDir);

  const serveur = await servir(
    {
      port,
      casDir: chemins.casDir,
      referentielDir: chemins.referentielDir,
      outputDir: chemins.sortieDir,
      brouillons,
      revue: { lot: nomLot, mode: passage.mode },
    },
    'Revue arrêtée.',
  );
  console.log(`Revue du lot ${nomLot} | passage ${passage.executionId} | ${passage.mode}`);
  if (passage.mode === 'mock') console.log('Passage mock : essai seulement, hors mesure.');
  console.log(`Écritures : ${chemins.sortieDir}`);
  console.log(`Interface : ${serveur.url} (données fictives, aucun envoi réel, Ctrl+C pour arrêter)`);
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
