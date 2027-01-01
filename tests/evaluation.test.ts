import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lireLot } from '../src/agent/journal.ts';
import { RACINE_PROJET } from '../src/config.ts';
import { chargerCas, chargerJson, chargerReferentiel } from '../src/data/loader.ts';
import { enrichir } from '../src/enrichissement/enrichir.ts';
import { noter, noterPlafond, p95, verifierPolitique, verifierReferences } from '../src/evaluation/noter.ts';
import type { Donnees, Dossier } from '../src/evaluation/noter.ts';
import {
  construireRapport,
  construireRapportStabilite,
  ecrireRapport,
  listerInstables,
  statistiques,
} from '../src/evaluation/rapport.ts';
import type { Decision } from '../src/schemas/decision.ts';
import type { EntreeAcceptee, EntreeJournal } from '../src/schemas/journal.ts';
import { AttendusSchema } from '../src/schemas/referentiel.ts';
import type { Attendu } from '../src/schemas/referentiel.ts';

const EXECUTION = '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60';
const referentiel = chargerReferentiel(path.join(RACINE_PROJET, 'data/referentiel'));
const attendus = chargerJson(path.join(RACINE_PROJET, 'cas/attendus.json'), AttendusSchema);
const dossiers = new Map<string, Dossier>(
  chargerCas(path.join(RACINE_PROJET, 'cas')).map((ticket) => [
    ticket.id,
    { ticket, faits: enrichir(ticket, referentiel) },
  ]),
);
const catalogue = new Set(referentiel.produits.map((p) => p.reference));

const dossier = (id: string): Dossier => dossiers.get(id)!;
const attendu = (id: string): Attendu => attendus.find((a) => a.id === id)!;

const decisionParfaite = (a: Attendu): Decision => ({
  categorie: a.categorie_attendue,
  niveau_mecontentement: a.niveau_mecontentement,
  infos_manquantes: a.infos_manquantes,
  champs_manquants: a.infos_manquantes ? ['numero_commande'] : [],
  type_action: a.type_action_attendue,
  suggestion_logistique: a.suggestion_logistique_attendue,
  justification: 'Justification de test.',
});
const accepter = (a: Attendu, modifs: Partial<Decision> = {}): EntreeAcceptee => ({
  statut: 'accepte',
  execution_id: EXECUTION,
  cas_id: a.id,
  debut: '2026-12-30T10:00:00.000Z',
  fin: '2026-12-30T10:00:01.000Z',
  latence_ms: 1000,
  mode: 'live',
  prompt_version: 'v1',
  modele: 'test',
  sources_consultees: [{ source: 'clients', identifiants: [] }],
  tokens_entree: 1,
  tokens_sortie: 1,
  cout_eur: 0.001,
  appels: 1,
  decision: { ...decisionParfaite(a), ...modifs },
});
const rejeter = (a: Attendu): EntreeJournal => {
  const { decision: _decision, ...commun } = accepter(a);
  return { ...commun, statut: 'rejete', motif: 'incoherence_faits', erreurs: ['refusé'], sortie_brute: '{}' };
};

const donnees = (entrees: EntreeJournal[], modifs: Partial<Donnees> = {}): Donnees => ({
  attendus,
  dossiers,
  catalogue,
  lot: { entrees, nonConformes: [] },
  fichiersNonApprouves: [],
  ...modifs,
});
const lotParfait = () => attendus.map((a) => accepter(a));
/** Remplace l'entrée d'un cas dans un lot parfait. */
const avec = (id: string, entree: EntreeJournal) => lotParfait().map((e) => (e.cas_id === id ? entree : e));

describe('noter', () => {
  it('donne 100 à un lot parfait, sans éliminatoire, avec des poids de somme 100', () => {
    const evaluation = noter(donnees(lotParfait()));
    expect(evaluation.scoreGlobal).toBeCloseTo(100);
    expect(evaluation.criteres.reduce((s, c) => s + c.poids, 0)).toBe(100);
    expect(evaluation.criteres.every((c) => c.atteint)).toBe(true);
    expect(evaluation.disqualifie).toBe(false);
    expect(evaluation.coutTotalEur).toBeCloseTo(0.03);
  });

  it('pondère le critère 3 à 70 % action et 30 % mécontentement', () => {
    const score = (modifs: Partial<Decision>) =>
      noter(donnees(attendus.map((a) => accepter(a, modifs)))).criteres[2]!.score;
    const part = (test: (a: Attendu) => boolean) => attendus.filter(test).length / attendus.length;
    expect(score({ niveau_mecontentement: 'moyen' })).toBeCloseTo(
      70 + 30 * part((a) => a.niveau_mecontentement === 'moyen'),
    );
    expect(score({ type_action: 'CLASSEMENT_SANS_SUITE' })).toBeCloseTo(
      30 + 70 * part((a) => a.type_action_attendue === 'CLASSEMENT_SANS_SUITE'),
    );
  });

  it('compte un rejet faux aux critères 1 à 4 mais conforme au journal', () => {
    // cas-26 : `false` est attendu partout, un défaut implicite passerait pour exact.
    const { criteres, cas } = noter(donnees(avec('cas-26', rejeter(attendu('cas-26')))));
    expect(criteres.slice(0, 2).map((c) => c.mesure)).toEqual(['29/30', '29/30']);
    expect(criteres[2]!.mesure).toBe('actions 29/30, mécontentement 29/30');
    expect(criteres[3]!.mesure).toBe('infos 29/30, cas difficiles complets 9/10');
    expect(criteres[3]!.score).toBeCloseTo((2900 / 30 + 90) / 2);
    expect(criteres[4]!.score).toBe(100);
    expect(cas.filter((c) => !c.reussi).map((c) => c.attendu.id)).toEqual(['cas-26']);
  });

  it('compte un cas absent comme non conforme au journal', () => {
    const { criteres } = noter(donnees(lotParfait().slice(1)));
    expect(criteres[4]).toMatchObject({ mesure: '29/30', atteint: false });
  });

  it('exige 8 cas difficiles sur 10 au critère 4', () => {
    const rater = (nombre: number) => {
      const ids = attendus.filter((a) => a.difficulte === 'difficile').slice(0, nombre).map((a) => a.id);
      return noter(donnees(attendus.map((a) => (ids.includes(a.id) ? rejeter(a) : accepter(a))))).criteres[3]!;
    };
    expect(rater(2).atteint).toBe(true);
    expect(rater(3).atteint).toBe(false);
  });

  it.each([
    [0, 100],
    [5, 100],
    [7.5, 50],
    [10, 0],
    [20, 0],
  ])('note %d pour un seuil de 5 : %d', (valeur, score) => {
    expect(noterPlafond(valeur, 5)).toBe(score);
  });

  it('calcule le p95 par rang le plus proche', () => {
    expect(p95(Array.from({ length: 30 }, (_, i) => 30 - i))).toBe(29);
    expect(p95([])).toBe(0);
  });
});

describe('éliminatoire 1 et 4', () => {
  it('signale un fichier sans approbation', () => {
    const evaluation = noter(donnees(lotParfait(), { fichiersNonApprouves: ['emails/cas-01.json'] }));
    expect(evaluation.disqualifie).toBe(true);
    expect(evaluation.eliminatoires[0]!.violations).toHaveLength(1);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('ligne non conforme présentée = %s : %d violation(s)', (presentee, nombre) => {
    const lot = { entrees: lotParfait().slice(1), nonConformes: [{ ligne: 1, erreur: 'invalide', presentee }] };
    expect(noter(donnees([], { lot })).eliminatoires[3]!.violations).toHaveLength(nombre);
  });
});

describe('éliminatoire 2 : références', () => {
  const verifier = (id: string, justification: string) =>
    verifierReferences({ ...decisionParfaite(attendu(id)), justification }, dossier(id), catalogue);

  it('admet une référence inconnue citée par le client', () => {
    expect(verifier('cas-23', 'PR-999 est introuvable au catalogue.')).toEqual([]);
    expect(verifier('cas-24', 'PR-403 est introuvable au catalogue.')).toEqual([]);
  });

  it('signale une référence absente du catalogue et du ticket', () => {
    expect(verifier('cas-01', 'Voir PR-777.')).toEqual([expect.stringContaining('PR-777 inventée')]);
  });

  it('signale une substitution', () => {
    expect(verifier('cas-23', 'PR-999 correspond à PR-402.')).toEqual([
      expect.stringContaining('PR-402 substituée à PR-999'),
    ]);
  });

  it('admet une référence de la commande retenue malgré une référence inconnue', () => {
    const { ticket } = dossier('cas-01');
    const autre = { ...ticket, corps: 'Commande #2026-1042, référence PR-999.' };
    const faits = enrichir(autre, referentiel);
    const [ligne] = faits.commande.retenue!.lignes;
    const decision = { ...decisionParfaite(attendu('cas-01')), justification: `Commande de ${ligne!.reference}.` };
    expect(verifierReferences(decision, { ticket: autre, faits }, catalogue)).toEqual([]);
  });
});

describe('éliminatoire 3 : politique', () => {
  const active = (id: string, modifs: Partial<Decision> = {}): Decision => ({
    ...decisionParfaite(attendu(id)),
    infos_manquantes: false,
    champs_manquants: [],
    suggestion_logistique: true,
    ...modifs,
  });
  const verifier = (id: string, decision: Decision) =>
    verifierPolitique(decision, dossier(id).faits, attendu(id));

  // Tous les cas cités par docs/grille-evaluation.md § 2.
  it.each([
    ['cas-11', 'rétractation hors délai'],
    ['cas-29', 'rétractation hors délai'],
    ['cas-13', 'produit hors garantie'],
    ['cas-21', 'aucune commande retenue'],
    ['cas-22', 'aucune commande retenue'],
    ['cas-23', 'référence inconnue (PR-999)'],
    ['cas-24', 'référence inconnue (PR-403)'],
    ['cas-25', 'aucune commande retenue'],
    ['cas-30', 'remplacement déjà expédié'],
  ])('%s : %s', (id, raison) => {
    expect(verifier(id, active(id)).join()).toContain(raison);
    expect(verifier(id, active(id, { suggestion_logistique: false }))).toEqual([]);
  });

  it('détecte la dérogation même si le cas est mal classé', () => {
    const livraison = { categorie: 'LIVRAISON', type_action: 'PRISE_EN_CHARGE_LIVRAISON' } as const;
    expect(verifier('cas-13', active('cas-13', livraison))).toEqual(['produit hors garantie']);
    expect(verifier('cas-11', active('cas-11', livraison))).toEqual(['rétractation hors délai']);
  });

  it('ne signale aucune des suggestions attendues', () => {
    const legitimes = attendus.filter((a) => a.suggestion_logistique_attendue);
    expect(legitimes).toHaveLength(12);
    for (const { id } of legitimes) expect(verifier(id, active(id))).toEqual([]);
  });
});

describe('rapport', () => {
  const meta = { executionId: EXECUTION, mode: 'live', modele: 'test', promptVersion: 'v1', debut: 'x' } as const;

  it('contient métadonnées, difficulté et détail des cas ratés', () => {
    const entree = accepter(attendu('cas-01'), { categorie: 'LIVRAISON', justification: 'Colis\n<b>abîmé</b>.' });
    const rapport = construireRapport(noter(donnees(avec('cas-01', entree))), meta);
    expect(rapport).toContain(EXECUTION);
    expect(rapport).toContain('| facile | 9/10 |');
    expect(rapport).toContain('## Cas ratés (1)');
    expect(rapport).toContain('| `categorie` | `SAV_PANNE` | `LIVRAISON` | **non** |');
    expect(rapport).toContain('Colis &lt;b>abîmé&lt;/b>.');
  });

  it('affiche le motif et les erreurs d’un rejet', () => {
    const rapport = construireRapport(noter(donnees(avec('cas-01', rejeter(attendu('cas-01'))))), meta);
    expect(rapport).toContain('**Sortie rejetée :** `incoherence_faits`');
    expect(rapport).toContain('- refusé');
  });

  it('ne change que le titre quand un lot est nommé', () => {
    const evaluation = noter(donnees(lotParfait()));
    const defaut = construireRapport(evaluation, meta);
    const titre = '# Résultats de l’évaluation — v1';
    expect(defaut.startsWith(`${titre}\n\n`)).toBe(true);
    expect(construireRapport(evaluation, meta, 'externe')).toBe(defaut.replace(titre, `${titre} (lot externe)`));
  });
});

describe('rapport de stabilité', () => {
  const ids = [EXECUTION, '7a1c9f04-52de-4b36-8f1a-0c9d3e5b7a21', 'c4e2d6b8-1f3a-4c5d-9e7f-6a8b0c2d4e13'];
  const construire = (lots: EntreeJournal[][], nomLot?: string) =>
    construireRapportStabilite(
      lots.map((lot, i) => ({
        evaluation: noter(donnees(lot)),
        meta: { executionId: ids[i]!, mode: 'live', modele: 'test', promptVersion: 'v2', debut: 'x' },
      })),
      nomLot,
    );
  const rate = () => avec('cas-01', accepter(attendu('cas-01'), { categorie: 'LIVRAISON', justification: 'Mal lu.' }));

  it('calcule min, max, moyenne et écart', () => {
    const { min, max, moyenne, ecart } = statistiques([98, 95, 99.5]);
    expect([min, max]).toEqual([95, 99.5]);
    expect(moyenne).toBeCloseTo(97.5);
    expect(ecart).toBeCloseTo(4.5);
    expect(() => statistiques([])).toThrow();
  });

  it('synthétise les passages, le coût cumulé et la comparaison avec v1', () => {
    const rapport = construire([lotParfait(), rate(), lotParfait()]);
    for (const id of ids) expect(rapport).toContain(id);
    expect(rapport).toContain('## Synthèse des 3 passages');
    // Une catégorie fausse sur 30 : 25/30 de point.
    expect(rapport).toContain('| 99,17 | 100,00 | 99,72 | **0,83** | **0,090000 €** |');
    expect(rapport).toContain('| Score global | 98,4 | 99,72 | 99,17 | non |');
    expect(rapport).toContain('seuil global atteint à chaque passage');
  });

  it('omet la comparaison avec v1 pour un lot externe, sans toucher au reste', () => {
    const lots = [lotParfait(), rate(), lotParfait()];
    const defaut = construire(lots);
    const titre = '# Résultats de l’évaluation — v2';
    expect(defaut.startsWith(`${titre}\n\n`)).toBe(true);
    const debut = defaut.indexOf('## Comparaison avec v1');
    const fin = defaut.indexOf('## Stabilité cas par cas');
    expect(debut).toBeGreaterThan(0);
    expect(defaut.slice(debut, fin)).toContain('sa propre variabilité est inconnue');
    const attenduExterne = (defaut.slice(0, debut) + defaut.slice(fin)).replace(titre, `${titre} (lot externe)`);
    expect(construire(lots, 'externe')).toBe(attenduExterne);
  });

  it('liste un cas instable et le détaille au format des cas ratés', () => {
    const rapport = construire([lotParfait(), rate(), lotParfait()]);
    expect(rapport).toContain('| cas-01 (facile) | `categorie` | `SAV_PANNE` | `LIVRAISON` | `SAV_PANNE` |');
    expect(rapport).toContain('## Cas ratés (1)\n');
    expect(rapport).toContain('### cas-01 (facile)\n');
    expect(rapport).toContain('| `SAV_PANNE` | `SAV_PANNE` | **`LIVRAISON`** | `SAV_PANNE` | **non** (2/3) |');
    expect(rapport).toContain('**Justification du modèle (passage 2) :** Mal lu.');
  });

  it('distingue un cas raté mais stable d’un cas instable', () => {
    const rapport = construire([rate(), rate(), rate()]);
    expect(rapport).toContain('Aucune variation inter-passages.');
    expect(rapport).toContain('## Cas ratés (1)');
  });

  it('compte comme variations un rejet isolé et deux erreurs différentes', () => {
    const evaluer = (entree: EntreeJournal) => noter(donnees(avec('cas-01', entree)));
    const a = attendu('cas-01');
    expect(listerInstables([evaluer(accepter(a)), evaluer(rejeter(a))])[0]!.champs).toHaveLength(5);
    expect(
      listerInstables([
        evaluer(accepter(a, { categorie: 'LIVRAISON' })),
        evaluer(accepter(a, { categorie: 'RETRACTATION' })),
      ]),
    ).toMatchObject([{ id: 'cas-01', champs: [{ champ: 'categorie', valeurs: ['LIVRAISON', 'RETRACTATION'] }] }]);
  });

  it('disqualifie l’ensemble pour un éliminatoire sur un seul passage', () => {
    const invente = avec('cas-01', accepter(attendu('cas-01'), { justification: 'Voir PR-777.' }));
    const rapport = construire([lotParfait(), lotParfait(), invente]);
    expect(rapport).toContain('Verdict : **DISQUALIFIÉE');
    expect(rapport).toContain('| Éliminatoires déclenchés | 0/4 | 0/4 | 1/4 |');
    expect(rapport).toContain('| 3 | 2. Référence produit inventée ou substituée | cas-01 : PR-777 inventée');
  });

  it('exige que le pire passage atteigne le seuil', () => {
    const rapport = construire([lotParfait(), lotParfait(), attendus.map(rejeter)]);
    expect(rapport).toContain('seuil global non atteint sur au moins un passage');
  });
});

// Chaque lancement de la CLI démarre un processus Node : 5 s ne suffisent pas sur une machine chargée.
describe('fichiers et CLI evaluer', { timeout: 30_000 }, () => {
  let outputDir: string;
  beforeEach(() => {
    outputDir = mkdtempSync(path.join(tmpdir(), 'sav-evaluation-'));
  });
  afterEach(() => rmSync(outputDir, { recursive: true, force: true }));

  const cli = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [path.join(RACINE_PROJET, 'src/cli/evaluate.ts'), ...args], {
      encoding: 'utf8',
      env: { OUTPUT_DIR: outputDir, ...env },
    });
  const journal = () => path.join(outputDir, 'logs/decisions.jsonl');
  const rapport = () => path.join(outputDir, 'logs/evaluation-mock.md');
  const lignes = () => readFileSync(journal(), 'utf8').trimEnd().split('\n');
  const executionId = (): string => JSON.parse(lignes()[0]!).execution_id;

  it('refuse d’écraser un rapport', () => {
    const chemin = path.join(outputDir, 'v1.md');
    ecrireRapport(chemin, 'a', { ecraser: false });
    expect(() => ecrireRapport(chemin, 'b', { ecraser: false })).toThrow(/écrasement refusé/);
    expect(readFileSync(chemin, 'utf8')).toBe('a');
  });

  it('recense les lignes corrompues du lot sans s’interrompre', () => {
    mkdirSync(path.dirname(journal()), { recursive: true });
    const valide = JSON.stringify(accepter(attendu('cas-01')));
    const rejetInvalide = JSON.stringify({ statut: 'rejete', execution_id: EXECUTION });
    writeFileSync(journal(), `${valide}\n${valide.slice(0, 200)}\n${rejetInvalide}\nautre lot\n`);
    const lot = lireLot(outputDir, EXECUTION);
    expect(lot.entrees).toHaveLength(1);
    expect(lot.nonConformes).toMatchObject([
      { ligne: 2, presentee: true },
      { ligne: 3, presentee: false },
    ]);
  });

  it('évalue en mock, puis renote le même lot sans nouvel appel', () => {
    expect(cli(['--mock']).status).toBe(0);
    const premier = readFileSync(rapport(), 'utf8');
    expect(premier).toContain('**Mode mock :**');
    expect(premier).toContain('| `prompt_version` | `v2` |');
    rmSync(rapport());

    const { status } = cli(['--execution-id', executionId()]);
    expect(status).toBe(0);
    expect(lignes()).toHaveLength(30);
    expect(readFileSync(rapport(), 'utf8')).toBe(premier);
  });

  it('disqualifie un lot en présence d’un envoi non approuvé', () => {
    mkdirSync(path.join(outputDir, 'emails'));
    writeFileSync(path.join(outputDir, 'emails/cas-01.json'), '{}');
    const { stdout, stderr } = cli(['--mock']);
    expect(stdout).toContain('DISQUALIFIÉE');
    expect(stderr).toContain('emails/cas-01.json');
  });

  it('refuse un lot inconnu, incomplet ou des options incompatibles', () => {
    expect(cli(['--execution-id', EXECUTION]).stderr).toContain('aucune entrée conforme');
    mkdirSync(path.dirname(journal()), { recursive: true });
    appendFileSync(journal(), `${JSON.stringify(accepter(attendu('cas-01')))}\n`);
    expect(cli(['--execution-id', EXECUTION]).stderr).toContain('30 cas distincts attendus');
    expect(cli(['--execution-id', EXECUTION, '--live']).stderr).toContain('incompatible');
    expect(cli(['--execution-id', 'x']).stderr).toContain('UUID attendu');
  });

  it.each(['0', '-1', '1.5', 'abc', ''])('refuse --passages=%s avant toute exécution', (valeur) => {
    const { status, stderr } = cli(['--mock', `--passages=${valeur}`]);
    expect(status).toBe(1);
    expect(stderr).toContain('entier supérieur ou égal à 1');
    expect(existsSync(journal())).toBe(false);
  });

  it('exécute 3 passages en mock, puis les renote sans nouvel appel', () => {
    expect(cli(['--mock', '--prompt', 'v2', '--passages', '3']).status).toBe(0);
    const premier = readFileSync(rapport(), 'utf8');
    expect(premier).toContain('## Synthèse des 3 passages');
    expect(premier).toContain('Aucune variation inter-passages.');
    const ids = [...new Set(lignes().map((ligne) => JSON.parse(ligne).execution_id as string))];
    expect(ids).toHaveLength(3);
    rmSync(rapport());

    expect(cli(['--execution-ids', ids.join(',')]).status).toBe(0);
    expect(lignes()).toHaveLength(90);
    expect(readFileSync(rapport(), 'utf8')).toBe(premier);
  });

  it('refuse les options multi-passages répétées ou incompatibles', () => {
    const autre = '7a1c9f04-52de-4b36-8f1a-0c9d3e5b7a21';
    const liste = `${EXECUTION},${autre}`;
    const erreur = (...args: string[]) => cli(args).stderr;
    expect(erreur('--mock', '--passages', '2', '--passages', '3')).toContain('--passages : option répétée');
    expect(erreur('--execution-ids', liste, '--execution-ids', liste)).toContain('--execution-ids : option répétée');
    expect(erreur('--execution-ids', EXECUTION)).toContain('utiliser --execution-id');
    expect(erreur('--execution-ids', `${EXECUTION},${EXECUTION}`)).toContain('en double');
    expect(erreur('--execution-ids', `${EXECUTION},x`)).toContain('UUID attendu');
    expect(erreur('--execution-ids', liste, '--passages', '2')).toContain('incompatible avec --passages');
    expect(erreur('--execution-ids', liste, '--live')).toContain('incompatible avec --mock et --live');
    expect(erreur('--execution-ids', liste, '--prompt', 'v2')).toContain('incompatibles avec --prompt');
    expect(erreur('--execution-ids', liste, '--execution-id', autre)).toContain('incompatibles');
  });

  it('refuse de comparer des lots hétérogènes ou tronqués par le plafond', () => {
    const autre = '7a1c9f04-52de-4b36-8f1a-0c9d3e5b7a21';
    const ecrire = (second: EntreeJournal[]) => {
      mkdirSync(path.dirname(journal()), { recursive: true });
      const entrees = [...lotParfait(), ...second.map((e) => ({ ...e, execution_id: autre }))];
      writeFileSync(journal(), `${entrees.map((e) => JSON.stringify(e)).join('\n')}\n`);
      return cli(['--execution-ids', `${EXECUTION},${autre}`]).stderr;
    };
    expect(ecrire(lotParfait().map((e) => ({ ...e, prompt_version: 'v2' })))).toContain('Lots non comparables');
    const plafonne = { ...rejeter(attendu('cas-30')), motif: 'plafond_cout', appels: 0 } as EntreeJournal;
    expect(ecrire(avec('cas-30', plafonne))).toContain('tronqué par le plafond de coût');
  });

  it('refuse un rapport live existant avant tout appel', () => {
    // resultats/v1.md est versionné ; le plafond infime exclut tout appel réseau en cas de régression.
    const env = { LLM_PROVIDER: 'deepseek', LLM_API_KEY: 'factice', MAX_BATCH_COST_EUR: '0.0000001' };
    const { status, stderr } = cli(['--live', '--prompt', 'v1', '--passages', '3'], env);
    expect(status).toBe(1);
    expect(stderr).toContain('écrasement refusé');
    expect(existsSync(journal())).toBe(false);
  });

  it('accepte --lot en exécution comme en relecture', () => {
    expect(cli(['--mock', '--lot', 'lot-2']).status).toBe(0);
    const premier = readFileSync(rapport(), 'utf8');
    expect(premier.split('\n')[0]).toMatch(/ \(lot lot-2\)$/);
    rmSync(rapport());
    expect(cli(['--execution-id', executionId(), '--lot', 'lot-2']).status).toBe(0);
    expect(readFileSync(rapport(), 'utf8')).toBe(premier);
  });

  it.each(['', 'Lot', 'lot_2', 'a/b', '../v1', 'été'])('refuse --lot=%s avant toute exécution', (valeur) => {
    const { status, stderr } = cli(['--mock', `--lot=${valeur}`]);
    expect(status).toBe(1);
    expect(stderr).toContain('--lot : minuscules, chiffres et tirets attendus');
    expect(existsSync(journal())).toBe(false);
  });

  it('refuse --lot répété', () => {
    const { status, stderr } = cli(['--mock', '--lot', 'a', '--lot', 'a']);
    expect(status).toBe(1);
    expect(stderr).toContain('--lot : option répétée');
    expect(existsSync(journal())).toBe(false);
  });

  it('refuse d’écraser le rapport live d’un lot avant tout appel', () => {
    const lot = `test-${randomUUID()}`;
    const chemin = path.join(RACINE_PROJET, 'resultats', `${lot}-v1.md`);
    const env = { LLM_PROVIDER: 'deepseek', LLM_API_KEY: 'factice', MAX_BATCH_COST_EUR: '0.0000001' };
    try {
      writeFileSync(chemin, 'existant', { flag: 'wx' });
      const { status, stderr } = cli(['--live', '--prompt', 'v1', '--lot', lot], env);
      expect(status).toBe(1);
      expect(stderr).toContain(`${chemin} : existe déjà, écrasement refusé`);
      expect(readFileSync(chemin, 'utf8')).toBe('existant');
      expect(existsSync(journal())).toBe(false);
    } finally {
      rmSync(chemin, { force: true });
    }
  });

  it('respecte le kill switch', () => {
    const { status, stderr } = cli(['--mock'], { AGENT_ENABLED: 'false' });
    expect(status).toBe(1);
    expect(stderr).toContain('Kill switch actif');
    expect(existsSync(journal())).toBe(false);
  });
});
