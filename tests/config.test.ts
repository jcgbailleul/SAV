import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentDesactive, chargerConfig, ErreurConfig, RACINE_PROJET } from '../src/config.ts';

describe('chargerConfig', () => {
  it('applique les valeurs par défaut du plan', () => {
    expect(chargerConfig({})).toEqual({
      mode: 'mock',
      maxBatchCostEur: 0.6,
      maxRetries: 2,
      casDir: path.join(RACINE_PROJET, 'cas'),
      referentielDir: path.join(RACINE_PROJET, 'data/referentiel'),
      outputDir: path.join(RACINE_PROJET, 'output'),
    });
  });

  it("lit les variables d'environnement et traite une variable vide comme absente", () => {
    const config = chargerConfig({ MAX_BATCH_COST_EUR: '0.25', MAX_RETRIES: '', CAS_DIR: './cas' });
    expect(config).toMatchObject({
      maxBatchCostEur: 0.25,
      maxRetries: 2,
      casDir: path.join(RACINE_PROJET, 'cas'),
    });
  });

  it('coupe sur AGENT_ENABLED=false, même si le reste est invalide', () => {
    expect(() => chargerConfig({ AGENT_ENABLED: 'false', MAX_RETRIES: 'abc' }, ['--inconnu'])).toThrow(
      AgentDesactive,
    );
  });

  it.each([
    { AGENT_ENABLED: 'non' },
    { AGENT_ENABLED: '' },
    { LLM_MODE: 'autre' },
    { MAX_BATCH_COST_EUR: '-1' },
    { MAX_BATCH_COST_EUR: 'abc' },
    { MAX_RETRIES: '3' },
    { MAX_RETRIES: '1.5' },
  ])('rejette %j', (env) => {
    expect(() => chargerConfig(env)).toThrow(ErreurConfig);
  });

  it('refuse le mode live, par option ou par variable, et laisse --mock prioritaire', () => {
    expect(() => chargerConfig({}, ['--live'])).toThrow(/étape 4/);
    expect(() => chargerConfig({ LLM_MODE: 'live' })).toThrow(/étape 4/);
    expect(chargerConfig({ LLM_MODE: 'live' }, ['--mock']).mode).toBe('mock');
  });

  it('refuse les options inconnues ou contradictoires', () => {
    expect(() => chargerConfig({}, ['--inconnu'])).toThrow(ErreurConfig);
    expect(() => chargerConfig({}, ['--mock', '--live'])).toThrow(/incompatibles/);
  });
});

describe('CLI list', () => {
  const lancer = (env: Record<string, string>) =>
    spawnSync(process.execPath, [path.join(RACINE_PROJET, 'src/cli/list.ts'), '--mock'], {
      encoding: 'utf8',
      env,
    });

  it('liste les 30 cas', () => {
    const { status, stdout } = lancer({});
    expect(status).toBe(0);
    expect(stdout.match(/^cas-\d{2} /gm)).toHaveLength(30);
  });

  it('ne liste rien quand le kill switch est actif', () => {
    const { status, stdout, stderr } = lancer({ AGENT_ENABLED: 'false' });
    expect(status).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('Kill switch actif');
  });

  it('échoue si le lot est incomplet', () => {
    const { status, stderr } = lancer({ CAS_DIR: 'docs' });
    expect(status).toBe(1);
    expect(stderr).toContain('0 cas trouvés, 30 attendus');
  });
});
