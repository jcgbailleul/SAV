import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';

/** Anomalies de l'analyse : décompte incohérent, cause racine absente, vide ou en double. */
function verifierAnalyse(rapport: string): string[] {
  const [, annonce, contenu] = /^## Cas ratés \((\d+)\)$([\s\S]*)/m.exec(rapport) ?? [];
  if (annonce === undefined || contenu === undefined) return ['section « Cas ratés » absente'];

  const sections = contenu.split(/^### /m).filter((section) => /^cas-\d{2} /.test(section));
  const anomalies: string[] = [];
  if (sections.length !== Number(annonce)) {
    anomalies.push(`${annonce} cas annoncés, ${sections.length} détaillés`);
  }
  for (const section of sections) {
    const id = section.slice(0, 6);
    const causes = [...section.matchAll(/^\*\*Cause racine :\*\*(.*)$/gm)].map(([, texte = '']) => texte.trim());
    if (causes.length !== 1) anomalies.push(`${id} : ${causes.length} cause(s) racine(s), 1 attendue`);
    else if (causes[0] === '') anomalies.push(`${id} : cause racine vide`);
  }
  return anomalies;
}

const cas = (id: string, ...causes: string[]): string =>
  [`### ${id} (facile)`, ...causes.map((cause) => `**Cause racine :**${cause}`)].join('\n\n');
const rapport = (annonce: number, ...sections: string[]): string =>
  [`## Cas ratés (${annonce})`, '### Synthèse', ...sections].join('\n\n');

describe('analyse des erreurs v1', () => {
  it('donne une cause racine à chaque cas raté du rapport versionné', () => {
    const contenu = readFileSync(path.join(RACINE_PROJET, 'resultats', 'v1.md'), 'utf8');
    expect(verifierAnalyse(contenu)).toEqual([]);
  });

  it('accepte un contenu complet, synthèse non comptée', () => {
    expect(verifierAnalyse(rapport(2, cas('cas-01', ' ton ambigu.'), cas('cas-02', ' seuil flou.')))).toEqual([]);
  });

  it.each([
    ['cause absente', rapport(1, cas('cas-01')), 'cas-01 : 0 cause(s) racine(s), 1 attendue'],
    ['cause vide', rapport(1, cas('cas-01', '  ')), 'cas-01 : cause racine vide'],
    ['cause en double', rapport(1, cas('cas-01', ' a', ' b')), 'cas-01 : 2 cause(s) racine(s), 1 attendue'],
    ['décompte incohérent', rapport(2, cas('cas-01', ' a')), '2 cas annoncés, 1 détaillés'],
    ['section absente', '# Rapport', 'section « Cas ratés » absente'],
  ])('détecte : %s', (_nom, contenu, anomalie) => {
    expect(verifierAnalyse(contenu)).toEqual([anomalie]);
  });
});
