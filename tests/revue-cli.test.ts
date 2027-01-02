import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { LOTS } from '../src/redaction/lots.ts';
import { CAS } from './brouillon-aide.ts';
import { AUTRE, creerPassage, ecrireBrouillons, PASSAGE } from './revue-aide.ts';

// Copie du projet : les sources des lots sont fixes, et aucun vrai ticket hors échantillon n'est lu.
let projet: string;
beforeAll(() => {
  projet = mkdtempSync(path.join(tmpdir(), 'sav-revue-cli-'));
  for (const dossier of ['src', 'data/demo', 'data/referentiel']) {
    cpSync(path.join(RACINE_PROJET, dossier), path.join(projet, dossier), { recursive: true });
  }
  copyFileSync(path.join(RACINE_PROJET, 'package.json'), path.join(projet, 'package.json'));
  mkdirSync(path.join(projet, 'cas'));
  for (const nom of readdirSync(path.join(RACINE_PROJET, 'cas')).filter((n) => /^cas-\d{2}\.txt$/.test(n))) {
    copyFileSync(path.join(RACINE_PROJET, 'cas', nom), path.join(projet, 'cas', nom));
  }
  symlinkSync(path.join(RACINE_PROJET, 'node_modules'), path.join(projet, 'node_modules'), 'dir');
});
afterEach(() => {
  for (const dossier of ['output', 'cas-hors-echantillon']) {
    rmSync(path.join(projet, dossier), { recursive: true, force: true });
  }
});
afterAll(() => rmSync(projet, { recursive: true, force: true }));

// Environnement explicite, sans clé API. Une commande qui ouvrirait le port serait tuée : statut null.
const lancer = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['src/cli/revue.ts', ...args], { cwd: projet, env, encoding: 'utf8', timeout: 10_000 });
const brouillonsDe = (lot: string) => path.join(projet, 'output/revue', lot, 'brouillons.jsonl');

/** Démarre la revue, exécute le parcours, puis l'arrête proprement. */
async function demarrer(args: string[], parcours: (url: string, sortie: string) => Promise<void>): Promise<void> {
  const enfant = spawn(process.execPath, ['src/cli/revue.ts', ...args, '--port', '0'], {
    cwd: projet,
    env: { LLM_MODE: 'live' },
  });
  const fin = new Promise((resolve) => enfant.once('exit', (code) => resolve(code)));
  let sortie = '';
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const lire = (morceau: Buffer) => {
        sortie += morceau;
        const trouvee = /http:\/\/127\.0\.0\.1:\d+/.exec(sortie)?.[0];
        if (trouvee) resolve(trouvee);
      };
      enfant.stdout.on('data', lire);
      enfant.stderr.on('data', lire);
      enfant.once('exit', () => reject(new Error(`arrêt prématuré : ${sortie}`)));
    });
    await parcours(url, sortie);
    enfant.kill('SIGTERM');
    expect(await fin).toBe(0);
  } finally {
    enfant.kill('SIGKILL');
  }
}

describe('CLI revue', { timeout: 30_000 }, () => {
  it('respecte le kill switch avant toute autre vérification', () => {
    for (const args of [['--lot', 'initial'], ['--inconnue']]) {
      const { status, stdout, stderr } = lancer(args, { AGENT_ENABLED: 'false' });
      expect(status).toBe(1);
      expect(stderr).toContain('Kill switch actif');
      expect(stdout).toBe('');
    }
    expect(existsSync(path.join(projet, 'output'))).toBe(false);
  });

  it.each([
    [[], '--lot obligatoire'],
    [['--lot', 'autre'], 'Lot inconnu'],
    [['--lot', 'initial', '--live'], '--live refusée'],
    [['--lot', 'initial', '--port', '80'], '--port : entier'],
    [['--lot', 'initial', 'cas-01'], 'Arguments invalides'],
  ])('refuse %j sans rien créer', (args, message) => {
    const { status, stderr } = lancer(args);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(stderr).toContain('Usage : npm run revue');
    expect(existsSync(path.join(projet, 'output'))).toBe(false);
  });

  it('écarte un passage partiel, et un passage mock non demandé', () => {
    expect(lancer(['--lot', 'initial']).stderr).toContain('aucun brouillon');
    ecrireBrouillons(brouillonsDe('initial'), [
      ...creerPassage(['cas-01']),
      ...creerPassage(CAS, { executionId: AUTRE, mode: 'mock' }),
    ]);
    for (const args of [[], ['--execution', PASSAGE]]) {
      const { status, stderr } = lancer(['--lot', 'initial', ...args]);
      expect(status).toBe(1);
      expect(stderr).toContain('partiel, 1 cas sur 30');
    }
    expect(readdirSync(path.dirname(brouillonsDe('initial')))).toEqual(['brouillons.jsonl']);
  });

  it('ouvre le passage live complet, bloque la réinitialisation et s’arrête', async () => {
    ecrireBrouillons(brouillonsDe('initial'), creerPassage());
    await demarrer(['--lot', 'initial'], async (url, sortie) => {
      expect(sortie).toContain(`passage ${PASSAGE} | live`);
      const etat = (await (await fetch(`${url}/api/etat`)).json()) as { dossiers: unknown[]; revue: unknown };
      expect(etat.dossiers).toHaveLength(30);
      expect(etat.revue).toEqual({ lot: 'initial', mode: 'live', execution_id: PASSAGE });
      const reset = await fetch(`${url}/api/demo/reinitialiser`, { method: 'POST', headers: { Origin: url } });
      expect(reset.status).toBe(403);
    });
    expect(readdirSync(path.join(projet, 'output'))).toEqual(['revue']);
  });

  it('signale un passage mock choisi avec --execution', async () => {
    ecrireBrouillons(brouillonsDe('initial'), creerPassage(CAS, { mode: 'mock' }));
    await demarrer(['--lot', 'initial', '--execution', PASSAGE], async (_url, sortie) => {
      expect(sortie).toContain('essai seulement, hors mesure');
    });
  });

  it('ouvre le lot hors échantillon sur son passage imposé (données fabriquées)', async () => {
    const { executionId } = LOTS['hors-echantillon'];
    mkdirSync(path.join(projet, 'cas-hors-echantillon'));
    copyFileSync(path.join(projet, 'cas/cas-01.txt'), path.join(projet, 'cas-hors-echantillon/cas-31.txt'));
    const ligne = readFileSync(path.join(projet, 'data/demo/decisions-v2.jsonl'), 'utf8')
      .split('\n')
      .find((l) => l.includes('"cas-01"'))!;
    const decision = { ...JSON.parse(ligne), cas_id: 'cas-31' };
    const journal = [AUTRE, executionId].map((id) => `${JSON.stringify({ ...decision, execution_id: id })}\n`).join('');
    mkdirSync(path.join(projet, 'output/logs'), { recursive: true });
    writeFileSync(path.join(projet, 'output/logs/decisions.jsonl'), journal);
    ecrireBrouillons(
      brouillonsDe('hors-echantillon'),
      creerPassage(['cas-01']).map((e) => ({ ...e, cas_id: 'cas-31', decision_execution_id: executionId })),
    );

    await demarrer(['--lot', 'hors-echantillon'], async (url) => {
      const { dossiers } = (await (await fetch(`${url}/api/etat`)).json()) as { dossiers: { ticket: { id: string } }[] };
      expect(dossiers.map((d) => d.ticket.id)).toEqual(['cas-31']);
    });
    expect(readFileSync(path.join(projet, 'output/logs/decisions.jsonl'), 'utf8')).toBe(journal);
  });
});
