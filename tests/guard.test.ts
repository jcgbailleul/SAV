import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';

const HOOK = path.join(RACINE_PROJET, '.claude/hooks/guard.mjs');

/** Le hook reçoit seulement la description de l'appel : aucune commande n'est exécutée. */
const code = (tool_name: string, tool_input: Record<string, string>) =>
  spawnSync(process.execPath, [HOOK], { encoding: 'utf8', input: JSON.stringify({ tool_name, tool_input }) }).status;

describe('hook guard.mjs', { timeout: 30_000 }, () => {
  it.each([
    ['cas/cas-01.txt', 2],
    ['cas-hors-echantillon/cas-31.txt', 2],
    ['cas-hors-echantillon/attendus.json', 2],
    ['data/referentiel/produits.json', 2],
    ['docs/grille-evaluation.md', 2],
    ['resultats/hors-echantillon-v2.md', 0],
    ['src/cli/evaluate.ts', 0],
  ])('Edit et Write sur %s : code %d', (fichier, attendu) => {
    const file_path = path.join(RACINE_PROJET, fichier);
    expect(code('Edit', { file_path })).toBe(attendu);
    expect(code('Write', { file_path })).toBe(attendu);
  });

  it.each([
    ['rm cas/cas-01.txt', 2],
    ['rm cas-hors-echantillon/cas-31.txt', 2],
    ['rm -r cas-hors-echantillon', 2],
    ['echo x > cas-hors-echantillon/cas-31.txt', 2],
    ['sed -i s/a/b/ cas-hors-echantillon/cas-31.txt', 2],
    ['git status --short cas-hors-echantillon/', 0],
    ['CAS_DIR=./cas-hors-echantillon npm run evaluer -- --mock --prompt v2 --passages 3 --lot hors-echantillon', 0],
  ])('Bash « %s » : code %d', (command, attendu) => {
    expect(code('Bash', { command })).toBe(attendu);
  });
});
