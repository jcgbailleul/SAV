import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { CHEMINS_DEMO, initialiserDemo } from '../src/demo/etat.ts';
import { demarrerServeur } from '../src/demo/serveur.ts';

describe('code de la démo', () => {
  const dossier = path.join(RACINE_PROJET, 'src/demo');
  const fichiers = [
    path.join(RACINE_PROJET, 'src/cli/demo.ts'),
    ...readdirSync(dossier, { recursive: true, withFileTypes: true })
      .filter((entree) => entree.isFile())
      .map((entree) => path.join(entree.parentPath, entree.name)),
  ];

  /** Fichiers atteints par les imports relatifs, directs ou non. */
  const suivreImports = (departs: readonly string[]): Set<string> => {
    const vus = new Set<string>();
    const aVoir = [...departs];
    for (let fichier = aVoir.pop(); fichier !== undefined; fichier = aVoir.pop()) {
      if (vus.has(fichier)) continue;
      vus.add(fichier);
      for (const [, cible] of readFileSync(fichier, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
        aVoir.push(path.resolve(path.dirname(fichier), cible!));
      }
    }
    return vus;
  };

  it('n’atteint jamais src/llm/, même indirectement', () => {
    const atteints = [...suivreImports(fichiers.filter((f) => f.endsWith('.ts')))].map((f) =>
      path.relative(RACINE_PROJET, f).split(path.sep).join('/'),
    );
    // Preuve que le parcours suit bien les imports indirects.
    expect(atteints).toContain('src/agent/controler.ts');
    expect(atteints.filter((f) => f.startsWith('src/llm/'))).toEqual([]);
  });

  it('ne mentionne ni src/llm/ ni attendus.json', () => {
    expect(fichiers.length).toBeGreaterThanOrEqual(4);
    for (const fichier of fichiers) expect(readFileSync(fichier, 'utf8')).not.toMatch(/\/llm\/|attendus\.json/);
  });
});

describe('sorties voisines de la démo', () => {
  let racine: string;
  beforeEach(() => {
    racine = mkdtempSync(path.join(tmpdir(), 'sav-isolation-'));
  });
  afterEach(() => rmSync(racine, { recursive: true, force: true }));

  /** Contenu de chaque fichier de `output/`, hors `output/demo/`. */
  const photographier = (output: string): Record<string, string> =>
    Object.fromEntries(
      readdirSync(output, { recursive: true, withFileTypes: true })
        .filter((entree) => entree.isFile())
        .map((entree) => path.join(entree.parentPath, entree.name))
        .filter((chemin) => !chemin.startsWith(path.join(output, 'demo') + path.sep))
        .map((chemin) => [path.relative(output, chemin), readFileSync(chemin, 'utf8')]),
    );

  it('restent intactes après un parcours API complet', async () => {
    const output = path.join(racine, 'output');
    const temoins = [
      'logs/decisions.jsonl',
      'logs/validations.jsonl',
      'logs/rejets.jsonl',
      'emails/cas-01.json',
      'logistique/cas-01.json',
    ];
    for (const temoin of temoins) {
      mkdirSync(path.dirname(path.join(output, temoin)), { recursive: true });
      writeFileSync(path.join(output, temoin), `témoin ${temoin}`);
    }
    const reel = path.join(RACINE_PROJET, 'output');
    const avant = photographier(output);
    const avantReel = photographier(reel);
    expect(Object.keys(avant)).toHaveLength(temoins.length);

    const outputDir = path.join(output, 'demo');
    initialiserDemo({ ...CHEMINS_DEMO, sortieDir: outputDir });
    const serveur = await demarrerServeur({ port: 0, publicDir: racine, outputDir });
    try {
      const poster = async (chemin: string, corps: object = {}) => {
        const reponse = await fetch(`${serveur.url}${chemin}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: serveur.url },
          body: JSON.stringify(corps),
        });
        await reponse.arrayBuffer();
        return reponse.status;
      };
      expect(await poster('/api/cas/cas-01/controler')).toBe(200);
      expect(await poster('/api/cas/cas-01/approuver')).toBe(200);
      expect(await poster('/api/cas/cas-05/rejeter', { motif: 'À revoir' })).toBe(200);
      expect(photographier(output)).toEqual(avant);
      expect(await poster('/api/demo/reinitialiser')).toBe(200);
    } finally {
      await serveur.fermer();
    }
    expect(photographier(output)).toEqual(avant);
    expect(photographier(reel)).toEqual(avantReel);
  });
});
