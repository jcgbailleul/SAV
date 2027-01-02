import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { lireFichierBrouillons, lireValidations } from '../agent/journal.ts';
import { AgentDesactive, chargerConfig, ErreurConfig, RACINE_PROJET } from '../config.ts';
import { chargerJson, ErreurDonnees } from '../data/loader.ts';
import { estDossierReel } from '../demo/etat.ts';
import { examinerPassages, selectionnerPassage } from '../demo/revue.ts';
import type { Passage } from '../demo/revue.ts';
import { ecrireRapport, exigerRapportAbsent } from '../evaluation/rapport.ts';
import { agregerRevue, construireRapportBrouillons } from '../evaluation/rapportBrouillons.ts';
import { estNomLot, LOTS } from '../redaction/lots.ts';
import type { NomLot } from '../redaction/lots.ts';

// Rapport d'une revue terminée : aucun appel au modèle, aucun ticket ouvert.

const USAGE = 'Usage : npm run rapport-brouillons -- --lot initial | hors-echantillon [--execution <uuid>]';

/** Chemins figés : aucune option ne permet d'écrire ailleurs. */
const RAPPORTS: Record<NomLot, string> = {
  initial: path.join(RACINE_PROJET, 'resultats/brouillons-v1.md'),
  'hors-echantillon': path.join(RACINE_PROJET, 'resultats/brouillons-v1-hors-echantillon.md'),
};

function lireOptions(args: readonly string[]): { readonly lot: NomLot; readonly execution: string | undefined } {
  let options: { lot?: string; execution?: string };
  try {
    options = parseArgs({
      args: [...args],
      options: { lot: { type: 'string' }, execution: { type: 'string' } },
    }).values;
  } catch (cause) {
    throw new ErreurConfig(`Arguments invalides : ${(cause as Error).message}\n${USAGE}`, { cause });
  }
  if (options.lot === undefined) throw new ErreurConfig(`Option --lot obligatoire.\n${USAGE}`);
  if (!estNomLot(options.lot)) throw new ErreurConfig(`Lot inconnu : « ${options.lot} ».\n${USAGE}`);
  return { lot: options.lot, execution: options.execution };
}

const FicheSchema = z.looseObject({ corps: z.string().optional() });

/** Corps de chaque fiche présente ; un fichier inattendu interrompt la lecture. */
function lireFiches(dossier: string): Map<string, string | null> {
  const fiches = new Map<string, string | null>();
  if (!estDossierReel(dossier)) return fiches;
  for (const entree of readdirSync(dossier, { withFileTypes: true })) {
    const chemin = path.join(dossier, entree.name);
    const casId = /^(cas-\d{2})\.json$/.exec(entree.name)?.[1];
    if (casId === undefined || !entree.isFile()) throw new ErreurDonnees(`${chemin} : fichier inattendu`);
    fiches.set(casId, chargerJson(chemin, FicheSchema).corps ?? null);
  }
  return fiches;
}

/** La revue doit avoir porté sur les décisions figées, que `revue` a copiées à son premier lancement. */
function verifierCopie(revueDir: string, { decisions }: Passage): void {
  const copie = path.join(revueDir, 'logs/decisions.jsonl');
  if (!existsSync(copie)) throw new ErreurDonnees(`${copie} : introuvable, lancer d'abord « revue »`);
  if (readFileSync(copie, 'utf8') !== decisions.map((d) => `${JSON.stringify(d)}\n`).join('')) {
    throw new ErreurDonnees(`${copie} : différent des décisions figées du lot`);
  }
}

function main(): void {
  // Kill switch d'abord. Aucun appel modèle ici : le mode mock évite d'exiger une clé API.
  const config = chargerConfig(process.env, ['--mock']);
  const { lot: nomLot, execution } = lireOptions(process.argv.slice(2));
  const rapport = RAPPORTS[nomLot];
  exigerRapportAbsent(rapport);
  if (nomLot !== 'initial' && !existsSync(RAPPORTS.initial)) {
    throw new ErreurDonnees(`${RAPPORTS.initial} : absent, le verdict initial se publie en premier`);
  }

  const lot = LOTS[nomLot];
  const lotDir = path.join(config.outputDir, 'revue', nomLot);
  const passage = selectionnerPassage(lot, lotDir, execution);
  const { executionId, mode, decisions } = passage;
  if (mode !== 'live') throw new ErreurDonnees(`Passage ${executionId} : mock, hors mesure, aucun rapport`);

  const revueDir = path.join(lotDir, executionId);
  verifierCopie(revueDir, passage);
  const { fichier, passages } = examinerPassages(lot, lotDir);
  const bilan = agregerRevue({
    lot: nomLot,
    executionId,
    decisions,
    brouillons: lireFichierBrouillons(fichier).filter((e) => e.execution_id === executionId),
    validations: lireValidations(revueDir),
    fiches: lireFiches(path.join(revueDir, 'emails')),
    passages,
  });
  ecrireRapport(rapport, construireRapportBrouillons(bilan), { ecraser: false });

  const { sansCorrection, utilisable } = bilan.principal;
  console.log(`Lot ${nomLot} | passage ${executionId}`);
  console.log(`Sans correction : ${sansCorrection.reussis}/${sansCorrection.total}`);
  console.log(`Utilisables : ${utilisable.reussis}/${utilisable.total}`);
  for (const { casId, critere } of bilan.eliminatoires) console.error(`ÉLIMINATOIRE ${critere} : ${casId}`);
  console.log(`Verdict : ${bilan.verdict}`);
  console.log(`Rapport : ${rapport}`);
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
