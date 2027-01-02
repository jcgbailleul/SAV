import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { lireBrouillons } from '../src/agent/journal.ts';
import { ErreurConfig, RACINE_PROJET } from '../src/config.ts';
import { ErreurDonnees } from '../src/data/loader.ts';
import { CAS_GUIDES, chargerDecisions, LOTS, verifierLive } from '../src/redaction/lots.ts';
import { EntreeJournalSchema } from '../src/schemas/journal.ts';

const INITIALES = readFileSync(LOTS.initial.decisions, 'utf8').trim().split('\n').map((l) => EntreeJournalSchema.parse(JSON.parse(l)));
const AUTRE_PASSAGE = '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60';

// Les sources des lots sont fixes : une copie du projet permet d'y placer des données fabriquées.
let projet: string;
beforeAll(() => {
  projet = mkdtempSync(path.join(tmpdir(), 'sav-rediger-cli-'));
  for (const dossier of ['src', 'prompts', 'data/demo', 'data/referentiel']) {
    cpSync(path.join(RACINE_PROJET, dossier), path.join(projet, dossier), { recursive: true });
  }
  copyFileSync(path.join(RACINE_PROJET, 'package.json'), path.join(projet, 'package.json'));
  mkdirSync(path.join(projet, 'cas'));
  for (const nom of readdirSync(path.join(RACINE_PROJET, 'cas')).filter((n) => /^cas-\d{2}\.txt$/.test(n))) {
    copyFileSync(path.join(RACINE_PROJET, 'cas', nom), path.join(projet, 'cas', nom));
  }
  symlinkSync(path.join(RACINE_PROJET, 'node_modules'), path.join(projet, 'node_modules'), 'dir');
});
afterEach(() => rmSync(path.join(projet, 'output'), { recursive: true, force: true }));
afterAll(() => rmSync(projet, { recursive: true, force: true }));

// Environnement explicite, sans clé API : aucun appel live n'est possible.
const lancer = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['src/cli/rediger.ts', ...args], { cwd: projet, env, encoding: 'utf8', timeout: 20_000 });

const ecrire = (chemin: string, contenu: string): void => {
  mkdirSync(path.dirname(path.join(projet, chemin)), { recursive: true });
  writeFileSync(path.join(projet, chemin), contenu);
};
const fichiersOutput = (): string[] =>
  readdirSync(path.join(projet, 'output'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(projet, path.join(e.parentPath, e.name)))
    .sort();

describe('CLI rediger', { timeout: 30_000 }, () => {
  it('rédige le lot initial en mock à 0 €, sous un seul execution_id, sans toucher au reste d’output/', () => {
    const temoins = ['output/logs/decisions.jsonl', 'output/logs/validations.jsonl', 'output/emails/cas-01.json', 'output/demo/logs/decisions.jsonl'];
    for (const temoin of temoins) ecrire(temoin, `témoin ${temoin}`);

    const { status, stdout, stderr } = lancer(['tous', '--mock']);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toMatch(/29 accepte, 0 rejete, 1 sans_objet \| 29 appel\(s\) \| 0\.000000 EUR max \| 30\/30/);

    const entrees = lireBrouillons(path.join(projet, 'output/revue/initial'));
    expect(entrees.map(({ cas_id }) => cas_id)).toEqual(INITIALES.map(({ cas_id }) => cas_id));
    expect(entrees.filter(({ statut }) => statut === 'sans_objet').map(({ cas_id }) => cas_id)).toEqual(['cas-26']);
    expect(new Set(entrees.map(({ execution_id }) => execution_id)).size).toBe(1);
    expect(entrees.every((e) => e.cout_eur === 0 && e.decision_execution_id === LOTS.initial.executionId)).toBe(true);

    expect(fichiersOutput()).toEqual([...temoins, 'output/revue/initial/brouillons.jsonl'].sort());
    for (const temoin of temoins) expect(readFileSync(path.join(projet, temoin), 'utf8')).toBe(`témoin ${temoin}`);
  });

  it('cumule les passages sous des execution_id distincts', () => {
    expect(lancer(['guides']).status).toBe(0);
    const seul = lancer(['cas-01', '--lot', 'initial']);
    expect(seul.status).toBe(0);
    expect(seul.stdout).toContain("Cordialement,\nL'équipe SAV");
    const passages = Map.groupBy(lireBrouillons(path.join(projet, 'output/revue/initial')), (e) => e.execution_id);
    expect([...passages.values()].map((entrees) => entrees.map(({ cas_id }) => cas_id))).toEqual([CAS_GUIDES, ['cas-01']]);
  });

  it('lit le passage imposé hors échantillon (données fabriquées)', () => {
    const ticket = readFileSync(path.join(projet, 'cas/cas-01.txt'), 'utf8');
    ecrire('cas-hors-echantillon/cas-31.txt', ticket);
    const modele = { ...INITIALES[0]!, cas_id: 'cas-31' };
    const spam = INITIALES.find(({ cas_id }) => cas_id === 'cas-26')!;
    ecrire(
      'output/logs/decisions.jsonl',
      [
        { ...modele, execution_id: LOTS['hors-echantillon'].executionId },
        { ...spam, cas_id: 'cas-31', execution_id: AUTRE_PASSAGE },
      ].map((e) => `${JSON.stringify(e)}\n`).join(''),
    );
    const { status, stderr } = lancer(['tous', '--lot', 'hors-echantillon', '--mock']);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(lireBrouillons(path.join(projet, 'output/revue/hors-echantillon'))).toMatchObject([
      { cas_id: 'cas-31', statut: 'accepte', decision_execution_id: LOTS['hors-echantillon'].executionId },
    ]);
    expect(existsSync(path.join(projet, 'output/revue/initial'))).toBe(false);
  });

  it('respecte le kill switch avant l’analyse des options', () => {
    for (const args of [['tous', '--mock'], ['--inconnue'], ['guides', '--live']]) {
      const { status, stdout, stderr } = lancer(args, { AGENT_ENABLED: 'false' });
      expect(status).toBe(1);
      expect(stderr).toContain('Kill switch actif');
      expect(stdout).toBe('');
    }
    expect(existsSync(path.join(projet, 'output'))).toBe(false);
  });

  it.each<[string[], string, Record<string, string>?]>([
    [[], 'Usage : npm run rediger'],
    [['cas-1'], 'Usage : npm run rediger'],
    [['cas-01', 'cas-05'], 'Usage : npm run rediger'],
    [['cas-99'], 'cas-99 introuvable'],
    [['tous', '--decisions', 'x'], 'Arguments invalides'],
    [['tous', '--lot', 'autre'], 'Lot inconnu'],
    [['tous', '--lot', 'toString'], 'Lot inconnu'],
    [['guides', '--lot', 'hors-echantillon'], 'lot initial'],
    [['guides', '--mock', '--live'], 'incompatibles'],
    [['tous', '--live'], '--live refusé'],
    [['cas-02', '--live'], '--live refusé'],
    [['cas-31', '--live', '--lot', 'hors-echantillon'], '--live refusé'],
    [['tous'], '--live refusé', { LLM_MODE: 'live' }],
    // Cible admise : seul l'absence de clé arrête la commande.
    [['guides', '--live'], 'Configuration du mode live invalide'],
    [['cas-11', '--live'], 'Configuration du mode live invalide'],
  ])('refuse %j sans rien écrire', (args, message, env = {}) => {
    const { status, stderr } = lancer(args, env);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(stderr).not.toMatch(/^\s+at /m);
    expect(existsSync(path.join(projet, 'output'))).toBe(false);
  });
});

describe('verrou --live', () => {
  it('admet guides et chacun des 6 cas guidés du lot initial, rien d’autre', () => {
    expect(CAS_GUIDES).toHaveLength(6);
    const cibles = ['tous', 'guides', ...INITIALES.map(({ cas_id }) => cas_id)];
    const admises = cibles.filter((cible) => {
      try {
        verifierLive('initial', cible);
        return true;
      } catch (erreur) {
        expect(erreur).toBeInstanceOf(ErreurConfig);
        return false;
      }
    });
    expect(admises).toEqual(['guides', ...CAS_GUIDES]);
    for (const cible of ['tous', 'guides', 'cas-01', 'cas-31']) {
      expect(() => verifierLive('hors-echantillon', cible)).toThrow(ErreurConfig);
    }
  });
});

describe('chargerDecisions', () => {
  const { executionId } = LOTS.initial;
  const premiere = INITIALES[0]!;
  const charger = (entrees: readonly object[], casIds: readonly string[]) => {
    const fichier = path.join(projet, 'decisions-test.jsonl');
    writeFileSync(fichier, entrees.map((e) => `${JSON.stringify(e)}\n`).join(''));
    return chargerDecisions({ decisions: fichier, executionId }, casIds);
  };

  it('retient le passage imposé, dans l’ordre demandé', () => {
    const intrus = { ...premiere, execution_id: AUTRE_PASSAGE };
    expect(charger([intrus, ...INITIALES, intrus], ['cas-02', 'cas-01'])).toEqual([INITIALES[1], INITIALES[0]]);
  });

  it('interrompt sur une décision absente, en double ou rejetée', () => {
    expect(() => charger([premiere], ['cas-01', 'cas-02'])).toThrow(/0 décision\(s\) pour cas-02/);
    expect(() => charger([premiere, premiere], ['cas-01'])).toThrow(/2 décision\(s\) pour cas-01/);
    if (premiere.statut !== 'accepte') throw new Error('entrée acceptée attendue');
    const { decision: _decision, ...commun } = premiere;
    const rejetee = { ...commun, statut: 'rejete', motif: 'json_invalide', erreurs: ['x'], sortie_brute: '' };
    expect(() => charger([rejetee], ['cas-01'])).toThrow(/décision rejetée pour cas-01/);
  });

  it('signale un journal introuvable', () => {
    expect(() => chargerDecisions({ decisions: path.join(projet, 'absent.jsonl'), executionId }, ['cas-01'])).toThrow(ErreurDonnees);
  });
});
