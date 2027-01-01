import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { lireLot, lireValidations } from '../agent/journal.ts';
import type { LotJournalise } from '../agent/journal.ts';
import { chargerPrompt, PROMPT_VERSION } from '../agent/prompt.ts';
import { Budget } from '../agent/traiterCas.ts';
import { traiterLot } from '../agent/traiterLot.ts';
import { AgentDesactive, chargerConfig, ErreurConfig, RACINE_PROJET } from '../config.ts';
import type { Config, ModeLlm } from '../config.ts';
import { chargerCas, chargerJson, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import type { Referentiel, Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import { noter } from '../evaluation/noter.ts';
import type { Evaluation } from '../evaluation/noter.ts';
import {
  construireRapport,
  construireRapportStabilite,
  ecrireRapport,
  exigerRapportAbsent,
  statistiques,
} from '../evaluation/rapport.ts';
import type { Passage } from '../evaluation/rapport.ts';
import { creerDeepSeek } from '../llm/live.ts';
import { creerMock } from '../llm/mock.ts';
import type { EntreeJournal } from '../schemas/journal.ts';
import { AttendusSchema } from '../schemas/referentiel.ts';
import { afficherResultat } from './affichage.ts';
import { extrairePrompt } from './options.ts';

// Usage : voir USAGE.

const USAGE = [
  'Usage : npm run evaluer -- [--mock | --live] [--prompt <version>] [--passages <N>] [--lot <nom>]',
  '        npm run evaluer -- --execution-id <uuid> [--lot <nom>]',
  '        npm run evaluer -- --execution-ids <uuid1,uuid2,...> [--lot <nom>]',
].join('\n');

interface Options {
  /** Lots existants à renoter ; vide pour exécuter de nouveaux passages. */
  readonly ids: readonly string[];
  readonly passages: number;
  /** Nom du lot de cas externe ; `undefined` pour le lot initial. */
  readonly lot: string | undefined;
  /** Arguments de mode, à transmettre à `chargerConfig`. */
  readonly mode: string[];
}

function lireOptions(args: readonly string[]): Options {
  let valeurs: {
    'execution-id'?: string;
    'execution-ids'?: string[];
    passages?: string[];
    lot?: string[];
    mock?: boolean;
    live?: boolean;
  };
  try {
    valeurs = parseArgs({
      args: [...args],
      options: {
        'execution-id': { type: 'string' },
        // `multiple` sert à détecter les répétitions, que parseArgs résoudrait sinon en silence.
        'execution-ids': { type: 'string', multiple: true },
        passages: { type: 'string', multiple: true },
        lot: { type: 'string', multiple: true },
        mock: { type: 'boolean' },
        live: { type: 'boolean' },
      },
    }).values;
  } catch (cause) {
    throw new ErreurConfig(`${(cause as Error).message}\n${USAGE}`, { cause });
  }
  const refuser = (message: string): never => {
    throw new ErreurConfig(`${message}\n${USAGE}`);
  };
  const { 'execution-id': id, 'execution-ids': listes, passages, lot: lots, mock, live } = valeurs;
  if (listes && listes.length > 1) refuser('--execution-ids : option répétée, une seule liste attendue.');
  if (passages && passages.length > 1) refuser('--passages : option répétée, une seule valeur attendue.');
  if (lots && lots.length > 1) refuser('--lot : option répétée, un seul nom attendu.');
  const lot = lots?.[0];
  if (lot !== undefined && !/^[a-z0-9-]+$/.test(lot)) {
    refuser(`--lot : minuscules, chiffres et tirets attendus, reçu « ${lot} ».`);
  }

  const mode = [...(mock ? ['--mock'] : []), ...(live ? ['--live'] : [])];
  if (id === undefined && listes === undefined) {
    const brut = passages?.[0] ?? '1';
    const nombre = Number(brut);
    if (!/^[1-9]\d*$/.test(brut) || !Number.isSafeInteger(nombre)) {
      refuser(`--passages : entier supérieur ou égal à 1 attendu, reçu « ${brut} ».`);
    }
    return { ids: [], passages: nombre, lot, mode };
  }

  if (id !== undefined && listes) refuser('--execution-id et --execution-ids sont incompatibles.');
  const option = listes ? '--execution-ids' : '--execution-id';
  if (mock || live) refuser(`${option} relit un lot existant : incompatible avec --mock et --live.`);
  if (passages) refuser(`${option} relit un lot existant : incompatible avec --passages.`);
  const ids = listes ? listes[0]!.split(',').map((valeur) => valeur.trim().toLowerCase()) : [id!];
  if (ids.some((valeur) => !z.uuid().safeParse(valeur).success)) refuser(`${option} : UUID attendu.`);
  if (new Set(ids).size !== ids.length) refuser('--execution-ids : UUID en double.');
  if (listes && ids.length < 2) {
    refuser('--execution-ids : au moins 2 UUID attendus ; utiliser --execution-id pour un lot unique.');
  }
  return { ids, passages: ids.length, lot, mode };
}

/** Le rapport versionné est réservé aux mesures réelles. */
const cheminRapport = (mode: ModeLlm, promptVersion: string, outputDir: string, lot: string | undefined): string =>
  mode === 'live'
    ? path.join(RACINE_PROJET, 'resultats', `${lot === undefined ? '' : `${lot}-`}${promptVersion}.md`)
    : path.join(outputDir, 'logs', 'evaluation-mock.md');

async function executerLot(
  config: Config,
  promptVersion: string,
  tickets: readonly Ticket[],
  referentiel: Referentiel,
  executionId: string,
  budget: Budget,
  arreterAuPlafond: boolean,
): Promise<void> {
  const contexte = {
    executionId,
    mode: config.mode,
    provider: config.llm ? creerDeepSeek(config.llm) : creerMock(),
    promptSysteme: chargerPrompt(promptVersion),
    promptVersion,
    budget,
    maxTentatives: config.maxRetries,
    outputDir: config.outputDir,
  };
  // Affiché d'emblée : permet de noter le lot plus tard si la suite est interrompue.
  console.log(`Exécution ${executionId} (${config.mode}, prompt ${promptVersion}, ${tickets.length} cas)`);
  const resultats = await traiterLot(tickets, referentiel, contexte, (ticket, resultat) => {
    afficherResultat(ticket.id, config.mode, promptVersion, resultat);
    if (arreterAuPlafond && resultat.statut === 'rejete' && resultat.motif === 'plafond_cout') {
      throw new ErreurDonnees(`${ticket.id} : plafond de coût atteint, passage interrompu, aucun rapport écrit.`);
    }
  });
  if (resultats.every((r) => r.statut === 'rejete' && r.motif === 'erreur_fournisseur')) {
    throw new ErreurDonnees('Aucune réponse du fournisseur : rien à mesurer, aucun rapport écrit.');
  }
}

/** Passages successifs sous un même budget ; en cas d'arrêt, l'erreur rappelle les lots déjà payés. */
async function executerPassages(
  config: Config,
  promptVersion: string,
  tickets: readonly Ticket[],
  referentiel: Referentiel,
  passages: number,
): Promise<string[]> {
  const budget = new Budget(config.maxBatchCostEur);
  const termines: string[] = [];
  for (let numero = 1; numero <= passages; numero += 1) {
    const executionId = randomUUID();
    if (passages > 1) console.log(`Passage ${numero}/${passages}`);
    try {
      await executerLot(config, promptVersion, tickets, referentiel, executionId, budget, passages > 1);
    } catch (cause) {
      if (passages === 1 || !(cause instanceof ErreurDonnees)) throw cause;
      const option = termines.length > 1 ? '--execution-ids' : '--execution-id';
      throw new ErreurDonnees(
        [
          cause.message,
          `Passage interrompu : ${executionId} (incomplet ou inexploitable)`,
          `Passages complets : ${termines.join(', ') || 'aucun'}`,
          ...(termines.length > 0 ? [`Pour les noter sans repayer : ${option} ${termines.join(',')}`] : []),
          `Dépense cumulée : ${budget.depenseEur.toFixed(6)} EUR (plafond ${budget.plafondEur} EUR)`,
        ].join('\n'),
        { cause },
      );
    }
    termines.push(executionId);
  }
  return termines;
}

interface LotComplet {
  readonly executionId: string;
  readonly lot: LotJournalise;
  readonly premiere: EntreeJournal;
}

function lireLotComplet(outputDir: string, executionId: string, nombreCas: number): LotComplet {
  const lot = lireLot(outputDir, executionId);
  const [premiere] = lot.entrees;
  const lignes = lot.entrees.length + lot.nonConformes.length;
  if (!premiere) throw new ErreurDonnees(`${executionId} : aucune entrée conforme dans decisions.jsonl`);
  if (lignes !== nombreCas || new Set(lot.entrees.map((e) => e.cas_id)).size !== lot.entrees.length) {
    throw new ErreurDonnees(`${executionId} : lot de ${lignes} entrée(s), ${nombreCas} cas distincts attendus`);
  }
  return { executionId, lot, premiere };
}

/** Un écart entre passages ne mesure la stabilité que si tout le reste est identique. */
function exigerLotsComparables(lots: readonly LotComplet[]): void {
  for (const { executionId, lot } of lots) {
    if (lot.entrees.some((e) => e.statut === 'rejete' && e.motif === 'plafond_cout')) {
      throw new ErreurDonnees(`${executionId} : lot tronqué par le plafond de coût, stabilité non mesurable`);
    }
  }
  const signatures = lots.flatMap(({ lot }) =>
    lot.entrees.map((e) => `mode ${e.mode}, modèle ${e.modele}, prompt ${e.prompt_version}`),
  );
  const distinctes = [...new Set(signatures)];
  if (distinctes.length > 1) throw new ErreurDonnees(`Lots non comparables : ${distinctes.join(' ; ')}`);
}

function afficherEvaluation(evaluation: Evaluation): void {
  for (const { nom, score, poids, mesure } of evaluation.criteres) {
    console.log(`${nom} : ${score.toFixed(1)}/100 (poids ${poids} %, ${mesure})`);
  }
  for (const { nom, violations } of evaluation.eliminatoires) {
    for (const violation of violations) console.error(`ÉLIMINATOIRE ${nom} : ${violation}`);
  }
  console.log(`Score global : ${evaluation.scoreGlobal.toFixed(1)}/100${evaluation.disqualifie ? ' (DISQUALIFIÉE)' : ''}`);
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
  const { ids, passages, lot: nomLot, mode: argsMode } = lireOptions(reste);
  const relecture = ids.length > 0;
  if (relecture && version !== undefined) {
    throw new ErreurConfig(
      `--execution-id et --execution-ids lisent la version du prompt dans le journal : incompatibles avec --prompt.\n${USAGE}`,
    );
  }
  const versionDemandee = version ?? PROMPT_VERSION;
  // Relire un lot n'appelle aucun modèle : le mode mock évite d'exiger une clé API.
  const config = chargerConfig(process.env, relecture ? ['--mock'] : argsMode);
  const tickets = chargerCas(config.casDir);
  const referentiel = chargerReferentiel(config.referentielDir);

  if (!relecture && config.mode === 'live') {
    exigerRapportAbsent(cheminRapport('live', versionDemandee, config.outputDir, nomLot));
  }
  const executionIds = relecture
    ? ids
    : await executerPassages(config, versionDemandee, tickets, referentiel, passages);

  const lots = executionIds.map((id) => lireLotComplet(config.outputDir, id, tickets.length));
  if (lots.length > 1) exigerLotsComparables(lots);

  // Lus seulement ici, une fois tous les passages terminés : aucune réponse attendue ne peut atteindre le modèle.
  const attendus = chargerJson(path.join(config.casDir, 'attendus.json'), AttendusSchema);
  const commun = {
    attendus,
    dossiers: new Map(tickets.map((ticket) => [ticket.id, { ticket, faits: enrichir(ticket, referentiel) }])),
    catalogue: new Set(referentiel.produits.map((p) => p.reference)),
    fichiersNonApprouves: listerNonApprouves(config.outputDir),
  };
  const notes = lots.map(({ executionId, lot, premiere }): Passage => {
    const { mode, modele, prompt_version: promptVersion, debut } = premiere;
    return { evaluation: noter({ ...commun, lot }), meta: { executionId, mode, modele, promptVersion, debut } };
  });

  const [premier] = notes;
  if (!premier) throw new Error('Aucun passage à noter');
  const { mode, promptVersion } = premier.meta;
  const chemin = cheminRapport(mode, promptVersion, config.outputDir, nomLot);
  const rapport =
    notes.length > 1
      ? construireRapportStabilite(notes, nomLot)
      : construireRapport(premier.evaluation, premier.meta, nomLot);
  ecrireRapport(chemin, rapport, { ecraser: mode === 'mock' });

  for (const [index, { evaluation, meta }] of notes.entries()) {
    if (notes.length > 1) console.log(`\nPassage ${index + 1}/${notes.length} (${meta.executionId})`);
    afficherEvaluation(evaluation);
  }
  if (notes.length > 1) {
    const { min, max, moyenne, ecart } = statistiques(notes.map(({ evaluation }) => evaluation.scoreGlobal));
    const cout = notes.reduce((somme, { evaluation }) => somme + evaluation.coutTotalEur, 0);
    const disqualifiee = notes.some(({ evaluation }) => evaluation.disqualifie);
    console.log(
      `\nSur ${notes.length} passages : min ${min.toFixed(2)}, max ${max.toFixed(2)}, moyenne ${moyenne.toFixed(2)}, ` +
        `écart ${ecart.toFixed(2)}, coût cumulé ${cout.toFixed(6)} EUR${disqualifiee ? ' (DISQUALIFIÉE)' : ''}`,
    );
  }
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
