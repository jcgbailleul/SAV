import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { LIBELLES_QUALIFICATIONS } from '../src/demo/presenter.ts';
import { CauseRejetSchema, EliminatoireSchema, QualificationRevueSchema } from '../src/schemas/journal.ts';

const PUBLIC = path.join(RACINE_PROJET, 'src/demo/public');
const html = readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const js = readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');

describe('interface des brouillons', () => {
  it('place la réponse entre la proposition et la décision, hors de tout onglet', () => {
    const ids = ['proposition', 'reponse', 'champ-corps', 'decision', 'revue', 'form-modification'];
    const positions = ids.map((id) => html.indexOf(` id="${id}"`));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
    expect(html).not.toMatch(/role="tab/);
  });

  it('rattache la zone de texte au formulaire existant', () => {
    expect(html).toMatch(/<textarea[^>]*id="champ-corps"[^>]*form="form-modification"/s);
  });

  it.each([
    ['qualification_revue', 'radio', QualificationRevueSchema.options],
    ['eliminatoires', 'checkbox', EliminatoireSchema.options],
    ['cause_rejet', 'radio', CauseRejetSchema.options],
  ] as const)('propose exactement les valeurs du schéma pour %s, sans choix précoché', (nom, type, valeurs) => {
    const champs = [...html.matchAll(new RegExp(`<input type="${type}" name="${nom}" value="([^"]+)"([^>]*)>`, 'g'))];
    expect(champs.map(([, valeur]) => valeur)).toEqual([...valeurs]);
    expect(champs.map(([, , reste]) => reste).join('')).not.toContain('checked');
  });

  it('nomme chaque qualification comme le serveur', () => {
    const libelles = [...html.matchAll(/name="qualification_revue" value="([A-Z_]+)">\s*([^<]+?)\s*</g)];
    expect(Object.fromEntries(libelles.map(([, code, nom]) => [code, nom]))).toEqual(LIBELLES_QUALIFICATIONS);
  });

  it('confirme dans la page, sans dialogue natif', () => {
    expect(html).toContain('id="confirmation-revue"');
    expect(js).not.toMatch(/\b(?:confirm|alert|prompt)\s*\(/);
  });

  it('ne connaît pas la sortie brute du modèle', () => expect(js + html).not.toMatch(/sortie_brute/));
});

describe('isolation des commandes demo et revue', () => {
  const suivre = (depart: string): string[] => {
    const vus = new Set<string>();
    const aVoir = [path.join(RACINE_PROJET, depart)];
    for (let fichier = aVoir.pop(); fichier !== undefined; fichier = aVoir.pop()) {
      if (vus.has(fichier)) continue;
      vus.add(fichier);
      for (const [, cible] of readFileSync(fichier, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
        aVoir.push(path.resolve(path.dirname(fichier), cible!));
      }
    }
    return [...vus].map((f) => path.relative(RACINE_PROJET, f).split(path.sep).join('/'));
  };
  const departs = [
    'src/cli/revue.ts',
    'src/cli/demo.ts',
    ...readdirSync(path.join(RACINE_PROJET, 'src/demo'))
      .filter((nom) => nom.endsWith('.ts'))
      .map((nom) => `src/demo/${nom}`),
  ];

  it.each(departs)('%s n’atteint ni src/llm/, ni le moteur de rédaction', (depart) => {
    const atteints = suivre(depart);
    expect(atteints).toContain('src/schemas/journal.ts');
    expect(atteints.filter((f) => /^src\/(llm\/|redaction\/(prompt|mock|rediger)\.ts)/.test(f))).toEqual([]);
  });

  it('ne mentionnent ni src/llm/ ni attendus.json', () => {
    for (const fichier of ['src/cli/revue.ts', 'src/cli/serveurLocal.ts']) {
      expect(readFileSync(path.join(RACINE_PROJET, fichier), 'utf8')).not.toMatch(/\/llm\/|attendus\.json/);
    }
  });
});
