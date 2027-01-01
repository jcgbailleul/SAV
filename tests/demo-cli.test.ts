import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';

// Les chemins de la démo sont fixes : une copie du projet évite de toucher au vrai output/demo/.
let projet: string;
beforeAll(() => {
  projet = mkdtempSync(path.join(tmpdir(), 'sav-demo-cli-'));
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
afterEach(() => rmSync(path.join(projet, 'output'), { recursive: true, force: true }));
afterAll(() => rmSync(projet, { recursive: true, force: true }));

// Environnement explicite, sans clé API. Une commande qui ouvrirait le port serait tuée : statut null.
const lancer = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['src/cli/demo.ts', ...args], { cwd: projet, env, encoding: 'utf8', timeout: 10_000 });

describe('CLI demo', { timeout: 30_000 }, () => {
  it('respecte le kill switch avant toute initialisation', () => {
    for (const args of [['--port', '0'], ['--live']]) {
      const { status, stdout, stderr } = lancer(args, { AGENT_ENABLED: 'false' });
      expect(status).toBe(1);
      expect(stderr).toContain('Kill switch actif');
      expect(stdout).toBe('');
    }
    expect(existsSync(path.join(projet, 'output'))).toBe(false);
  });

  it.each([
    [['--live'], '--live refusée'],
    [['--mock', '--live'], '--live refusée'],
    [['--inconnue'], 'Arguments invalides'],
    [['cas-01'], 'Arguments invalides'],
    [['--port'], 'Arguments invalides'],
    [['--port', 'abc'], '--port : entier'],
    [['--port', '3000.5'], '--port : entier'],
    [['--port', '80'], '--port : entier'],
    [['--port', '65536'], '--port : entier'],
  ])('refuse %j sans rien créer', (args, message) => {
    const { status, stderr } = lancer(args);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(stderr).toContain('Usage : npm run demo');
    expect(existsSync(path.join(projet, 'output'))).toBe(false);
  });

  it('explique qu’un port est déjà utilisé', async () => {
    const occupant = createServer();
    await new Promise<void>((resolve) => occupant.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = occupant.address() as AddressInfo;
      const { status, stderr } = lancer(['--port', String(port)]);
      expect(status).toBe(1);
      expect(stderr).toContain(`Port ${port} indisponible : déjà utilisé`);
    } finally {
      await new Promise((resolve) => occupant.close(resolve));
    }
  });

  it.each(['SIGINT', 'SIGTERM'] as const)(
    'démarre sans clé API, même en LLM_MODE=live, et s’arrête sur %s',
    async (signal) => {
      const enfant = spawn(process.execPath, ['src/cli/demo.ts', '--mock', '--port', '0'], {
        cwd: projet,
        env: { LLM_MODE: 'live' },
      });
      let sortie = '';
      const fin = new Promise((resolve) => enfant.once('exit', (code, recu) => resolve({ code, signal: recu })));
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
        // La connexion maintenue par fetch ne doit pas retarder l'arrêt.
        const reponse = await fetch(`${url}/api/etat`);
        expect(reponse.status).toBe(200);
        expect(((await reponse.json()) as { dossiers: unknown[] }).dossiers).toHaveLength(30);
        expect(existsSync(path.join(projet, 'output/demo/logs/decisions.jsonl'))).toBe(true);
        // L'URL affichée est bien une origine acceptée par le serveur.
        const controle = await fetch(`${url}/api/cas/cas-01/controler`, { method: 'POST', headers: { Origin: url } });
        expect(controle.status).toBe(200);

        enfant.kill(signal);
        expect(await fin).toEqual({ code: 0, signal: null });
        await expect(fetch(`${url}/api/etat`)).rejects.toThrow();
      } finally {
        enfant.kill('SIGKILL');
      }
    },
  );
});
