import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { lireBrouillons } from '../agent/journal.ts';
import { Budget } from '../agent/traiterCas.ts';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import { creerDeepSeek } from '../llm/live.ts';
import { CAS_GUIDES, chargerDecisions, estNomLot, LOTS, verifierLive } from '../redaction/lots.ts';
import type { NomLot } from '../redaction/lots.ts';
import { creerMockBrouillon } from '../redaction/mock.ts';
import { chargerPromptBrouillon, PROMPT_BROUILLON_VERSION } from '../redaction/prompt.ts';
import { rediger } from '../redaction/rediger.ts';
import type { EntreeBrouillon } from '../schemas/brouillon.ts';
import { CasIdSchema } from '../schemas/journal.ts';

const USAGE =
  'Usage : npm run rediger -- cas-NN | tous | guides [--mock | --live] [--lot initial | hors-echantillon]';

interface Options {
  readonly cible: string;
  readonly lot: NomLot;
  /** Options de mode, analysées par `chargerConfig`. */
  readonly mode: readonly string[];
}

function lireOptions(args: readonly string[]): Options {
  let analyse;
  try {
    analyse = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: { mock: { type: 'boolean' }, live: { type: 'boolean' }, lot: { type: 'string', default: 'initial' } },
    });
  } catch (cause) {
    throw new ErreurConfig(`Arguments invalides : ${(cause as Error).message}\n${USAGE}`, { cause });
  }
  const { positionals, values } = analyse;
  const [cible] = positionals;
  const connue = cible === 'tous' || cible === 'guides' || CasIdSchema.safeParse(cible).success;
  if (cible === undefined || positionals.length !== 1 || !connue) throw new ErreurConfig(USAGE);
  if (!estNomLot(values.lot)) throw new ErreurConfig(`Lot inconnu : « ${values.lot} ».\n${USAGE}`);
  if (cible === 'guides' && values.lot !== 'initial') {
    throw new ErreurConfig(`Les cas guidés appartiennent au lot initial.\n${USAGE}`);
  }
  return {
    cible,
    lot: values.lot,
    mode: [...(values.mock ? ['--mock'] : []), ...(values.live ? ['--live'] : [])],
  };
}

function afficher(entree: EntreeBrouillon): void {
  if (entree.statut === 'sans_objet') {
    console.log(`${entree.cas_id} | sans_objet | 0 appel | aucune réponse attendue`);
    return;
  }
  console.log(
    `${entree.cas_id} | ${entree.statut} | ${entree.appels} appel(s) | ` +
      `${entree.tokens_entree} + ${entree.tokens_sortie} tokens | ${entree.cout_eur.toFixed(6)} EUR max` +
      (entree.statut === 'accepte' ? ` | ${entree.avertissements.length} avertissement(s)` : ''),
  );
  if (entree.statut === 'accepte') {
    for (const { message, extrait } of entree.avertissements) {
      console.log(`  - à relire : ${message}${extrait ? ` (« ${extrait} »)` : ''}`);
    }
    return;
  }
  console.error(`${entree.cas_id} : rejeté (${entree.motif})`);
  for (const erreur of entree.erreurs) console.error(`  - ${erreur}`);
}

async function main(): Promise<void> {
  // Kill switch d'abord ; le mode mock évite d'exiger une clé API avant de connaître la cible.
  chargerConfig(process.env, ['--mock']);
  const { cible, lot: nomLot, mode } = lireOptions(process.argv.slice(2));
  const live = mode.includes('--live') || (mode.length === 0 && process.env['LLM_MODE'] === 'live');
  if (live) verifierLive(nomLot, cible);
  const config = chargerConfig(process.env, mode);

  const lot = LOTS[nomLot];
  const tickets = chargerCas(lot.casDir).filter(
    ({ id }) => cible === 'tous' || (cible === 'guides' ? CAS_GUIDES.includes(id) : id === cible),
  );
  if (tickets.length === 0) throw new ErreurDonnees(`${lot.casDir} : ${cible} introuvable`);
  const decisions = chargerDecisions(lot, tickets.map(({ id }) => id));

  // Un seul fournisseur live pour tout le passage ; en mock, un par dossier.
  const deepSeek = config.llm && creerDeepSeek(config.llm);
  const revueDir = path.join(config.outputDir, 'revue', nomLot);
  const contexte = {
    executionId: randomUUID(),
    mode: config.mode,
    creerProvider: deepSeek ? () => deepSeek : creerMockBrouillon,
    promptSysteme: chargerPromptBrouillon(),
    referentiel: chargerReferentiel(config.referentielDir),
    budget: new Budget(config.maxBatchCostEur),
    maxAppels: config.maxRetries,
    revueDir,
  };
  console.log(`Lot ${nomLot} | ${config.mode} | prompt ${PROMPT_BROUILLON_VERSION} | ${tickets.length} cas`);

  const entrees: EntreeBrouillon[] = [];
  let journal = '';
  for (const [index, ticket] of tickets.entries()) {
    const resultat = await rediger(ticket, decisions[index]!, contexte);
    afficher(resultat.entree);
    entrees.push(resultat.entree);
    journal = resultat.journal;
  }

  const [premiere] = entrees;
  if (entrees.length === 1 && premiere?.statut === 'accepte') {
    const { destinataire, objet, texte_complet } = premiere.brouillon;
    console.log(`\nÀ : ${destinataire}\nObjet : ${objet}\n\n${texte_complet}\n`);
    for (const point of premiere.points_a_verifier) console.log(`Point à vérifier : ${point}`);
  }

  const compter = (statut: EntreeBrouillon['statut']) => entrees.filter((e) => e.statut === statut).length;
  // Relecture du fichier : la conformité est constatée sur ce qui a été écrit.
  const conformes = lireBrouillons(revueDir).filter((e) => e.execution_id === contexte.executionId).length;
  const appels = entrees.reduce((total, e) => total + e.appels, 0);
  console.log(
    `Exécution ${contexte.executionId} : ${compter('accepte')} accepte, ${compter('rejete')} rejete, ` +
      `${compter('sans_objet')} sans_objet | ${appels} appel(s) | ${contexte.budget.depenseEur.toFixed(6)} EUR max | ` +
      `${conformes}/${tickets.length} entrée(s) conforme(s)`,
  );
  console.log(`Journal : ${journal}`);
  if (compter('rejete') > 0 || conformes !== tickets.length) process.exitCode = 1;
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
