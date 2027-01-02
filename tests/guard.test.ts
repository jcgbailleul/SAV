import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
    ['docs/grille-brouillons.md', 2],
    ['docs/plan-brouillons.md', 0],
    // Gelé à la fin du réglage (docs/plan-brouillons.md, étape B3b).
    ['prompts/brouillon-v1.md', 2],
    ['src/redaction/prompt.ts', 0],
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
    ['rm docs/grille-evaluation.md', 2],
    ['rm docs/grille-brouillons.md', 2],
    ['echo x >> docs/grille-brouillons.md', 2],
    ['sed -i s/70/50/ docs/grille-brouillons.md', 2],
    ['rm prompts/brouillon-v1.md', 2],
    ['echo x >> prompts/brouillon-v1.md', 2],
    ['sed -i s/a/b/ prompts/brouillon-v1.md', 2],
    ['cat prompts/brouillon-v1.md', 0],
    ['cat docs/grille-brouillons.md', 0],
    ['git status --short cas-hors-echantillon/', 0],
    ['CAS_DIR=./cas-hors-echantillon npm run evaluer -- --mock --prompt v2 --passages 3 --lot hors-echantillon', 0],
  ])('Bash « %s » : code %d', (command, attendu) => {
    expect(code('Bash', { command })).toBe(attendu);
  });
});

describe('permissions de settings.json', () => {
  const { permissions } = JSON.parse(readFileSync(path.join(RACINE_PROJET, '.claude/settings.json'), 'utf8')) as {
    permissions: { deny: string[] };
  };

  it.each(['docs/grille-evaluation.md', 'docs/grille-brouillons.md', 'prompts/brouillon-v1.md'])('refusent Edit et Write sur %s', (fichier) => {
    expect(permissions.deny).toEqual(expect.arrayContaining([`Edit(./${fichier})`, `Write(./${fichier})`]));
  });
});
