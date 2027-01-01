import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { chargerPrompt } from '../src/agent/prompt.ts';
import { extrairePrompt } from '../src/cli/options.ts';
import { chargerConfig, ErreurConfig, RACINE_PROJET } from '../src/config.ts';

const sections = (version: string): string[] => chargerPrompt(version).split(/^(?=# )/m);

describe('chargerPrompt', () => {
  it('charge v2 par défaut, v1 restant disponible', () => {
    expect(chargerPrompt()).toBe(chargerPrompt('v2'));
    expect(chargerPrompt()).not.toBe(chargerPrompt('v1'));
  });

  it('ne change entre v1 et v2 que la section niveau_mecontentement', () => {
    const v1 = sections('v1');
    const v2 = sections('v2');
    expect(v2).toHaveLength(v1.length);
    const modifiees = v2.filter((section, i) => section !== v1[i]);
    expect(modifiees).toEqual([expect.stringMatching(/^# Étape 2 : `niveau_mecontentement`/)]);
    expect(chargerPrompt('v2')).not.toMatch(/PR-\d|#\d{4}|cas-\d/);
  });

  it.each(['../secret', 'V2', 'v2.md', 'v', ''])('rejette le format « %s »', (version) => {
    expect(() => chargerPrompt(version)).toThrow(ErreurConfig);
    expect(() => chargerPrompt(version)).toThrow(/invalide/);
  });

  it('rejette une version inexistante', () => {
    expect(() => chargerPrompt('v99')).toThrow(ErreurConfig);
    expect(() => chargerPrompt('v99')).toThrow(/prompts\/v99\.md introuvable/);
  });
});

describe('extrairePrompt', () => {
  it('isole la version et rend les autres arguments', () => {
    expect(extrairePrompt(['--mock'])).toEqual({ version: undefined, reste: ['--mock'] });
    expect(extrairePrompt(['--prompt', 'v2', '--mock'])).toEqual({ version: 'v2', reste: ['--mock'] });
    expect(extrairePrompt(['--live', '--prompt=v2'])).toEqual({ version: 'v2', reste: ['--live'] });
  });

  it.each([[['--prompt']], [['--prompt', '--mock']], [['--prompt', '--live']], [['--prompt=']], [['--prompt', '']]])(
    'rejette une version absente : %j',
    (args) => {
      expect(() => extrairePrompt(args)).toThrow(ErreurConfig);
      expect(() => extrairePrompt(args)).toThrow(/version attendue/);
    },
  );

  it('rejette une option répétée', () => {
    expect(() => extrairePrompt(['--prompt', 'v1', '--prompt', 'v2'])).toThrow(/une seule version/);
  });

  it.each([[['--promt', 'v2']], [['--prompts=v2']], [['--prompt', 'v2', '--mok']]])(
    'laisse la configuration rejeter une option inconnue : %j',
    (args) => {
      expect(() => chargerConfig({}, extrairePrompt(args).reste)).toThrow(ErreurConfig);
    },
  );
});

describe('CLI --prompt', { timeout: 30_000 }, () => {
  const lancer = (script: string, ...args: string[]) =>
    spawnSync(process.execPath, [path.join(RACINE_PROJET, 'src/cli', script), ...args], {
      encoding: 'utf8',
      env: { ...process.env, AGENT_ENABLED: 'true', LLM_MODE: 'mock' },
    });

  it.each([
    ['run.ts', ['cas-01', '--prompt', '--mock'], 'version attendue'],
    ['run.ts', ['cas-01', '--mock', '--promt', 'v2'], '--promt'],
    ['run.ts', ['cas-01', '--mock', '--prompt', 'v99'], 'introuvable'],
    ['evaluate.ts', ['--prompt', '--mock'], 'version attendue'],
    ['evaluate.ts', ['--mock', '--promt', 'v2'], '--promt'],
    ['evaluate.ts', ['--mock', '--prompt', '../secret'], 'invalide'],
    ['evaluate.ts', ['--execution-id', '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60', '--prompt', 'v1'], 'incompatible'],
  ])('%s %j : erreur claire', (script, args, message) => {
    const { status, stderr } = lancer(script, ...args);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(stderr).not.toMatch(/^\s+at /m);
  });
});
