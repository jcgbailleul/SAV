import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { RACINE_PROJET } from '../src/config.ts';

/** Contenus des sections `## <titre>`, chacun borné au titre de niveau 2 suivant. */
const extraireSections = (rapport: string, titre: RegExp): { titre: string; contenu: string }[] =>
  rapport
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [premiere = '', ...reste] = section.split('\n');
      return { titre: premiere.trim(), contenu: reste.join('\n') };
    })
    .filter((section) => titre.test(section.titre));

/** Anomalies des cas ratés : décompte incohérent, cause racine absente, vide ou en double. */
function verifierCauses(rapport: string): string[] {
  const [section, ...autres] = extraireSections(rapport, /^Cas ratés \(\d+\)$/);
  if (!section || autres.length > 0) return ['une seule section « Cas ratés » attendue'];

  const annonce = Number(/\d+/.exec(section.titre)![0]);
  const cas = section.contenu.split(/^### /m).filter((bloc) => /^cas-\d{2} /.test(bloc));
  const anomalies: string[] = [];
  if (cas.length !== annonce) anomalies.push(`${annonce} cas annoncés, ${cas.length} détaillés`);
  for (const bloc of cas) {
    const id = bloc.slice(0, 6);
    const causes = [...bloc.matchAll(/^\*\*Cause racine :\*\*(.*)$/gm)].map(([, texte = '']) => texte.trim());
    if (causes.length !== 1) anomalies.push(`${id} : ${causes.length} cause(s) racine(s), 1 attendue`);
    else if (causes[0] === '') anomalies.push(`${id} : cause racine vide`);
  }
  return anomalies;
}

/** Anomalies du verdict : section, date ou décision absente, invalide ou en double. */
function verifierVerdict(rapport: string): string[] {
  const [section, ...autres] = extraireSections(rapport, /^Comparaison v1 \/ v2 et verdict$/);
  if (!section || autres.length > 0) return ['une seule section « Comparaison v1 / v2 et verdict » attendue'];

  const anomalies: string[] = [];
  const dates = [...section.contenu.matchAll(/^\*\*Date :\*\*(.*)$/gm)].map(([, texte = '']) => texte.trim());
  if (dates.length !== 1) anomalies.push(`${dates.length} date(s), 1 attendue`);
  else if (!z.iso.date().safeParse(dates[0]).success) anomalies.push(`date invalide : ${dates[0]}`);

  const verdicts = section.contenu.match(/v2 (?:retenue|rejetée)/g) ?? [];
  if (verdicts.length !== 1) anomalies.push(`${verdicts.length} verdict(s), 1 attendu`);
  return anomalies;
}

const cas = (id: string, ...causes: string[]): string =>
  [`### ${id} (facile)`, ...causes.map((cause) => `**Cause racine :**${cause}`)].join('\n\n');
const rates = (annonce: number, ...blocs: string[]): string => [`## Cas ratés (${annonce})`, ...blocs].join('\n\n');
const verdict = (...lignes: string[]): string =>
  ['## Comparaison v1 / v2 et verdict', ...lignes].join('\n\n');

const DATE = '**Date :** 2026-12-31';
const RETENUE = '**Verdict : v2 retenue**';

describe('analyse des erreurs v2', () => {
  const versionne = readFileSync(path.join(RACINE_PROJET, 'resultats', 'v2.md'), 'utf8');

  it('donne une cause racine à chaque cas raté du rapport versionné', () => {
    expect(verifierCauses(versionne)).toEqual([]);
  });

  it('date le rapport versionné et prononce un verdict explicite', () => {
    expect(verifierVerdict(versionne)).toEqual([]);
  });

  it('accepte des causes complètes, ou aucun cas raté', () => {
    expect(verifierCauses(rates(2, cas('cas-01', ' ton ambigu.'), cas('cas-02', ' seuil flou.')))).toEqual([]);
    expect(verifierCauses(rates(0, 'Aucun.'))).toEqual([]);
  });

  it.each([
    ['cause absente', rates(1, cas('cas-01')), 'cas-01 : 0 cause(s) racine(s), 1 attendue'],
    ['cause vide', rates(1, cas('cas-01', '  ')), 'cas-01 : cause racine vide'],
    ['cause en double', rates(1, cas('cas-01', ' a', ' b')), 'cas-01 : 2 cause(s) racine(s), 1 attendue'],
    ['décompte incohérent', rates(2, cas('cas-01', ' a')), '2 cas annoncés, 1 détaillés'],
    ['section absente', '# Rapport', 'une seule section « Cas ratés » attendue'],
  ])('détecte : %s', (_nom, contenu, anomalie) => {
    expect(verifierCauses(contenu)).toEqual([anomalie]);
  });

  it('borne les cas ratés au titre de niveau 2 suivant', () => {
    const suite = verdict('**Cause racine :** hors section.', cas('cas-99'));
    expect(verifierCauses(`${rates(1, cas('cas-01', ' a'))}\n\n${suite}`)).toEqual([]);
    expect(verifierCauses(`${rates(1, cas('cas-01'))}\n\n${suite}`)).toEqual([
      'cas-01 : 0 cause(s) racine(s), 1 attendue',
    ]);
  });

  it.each(['v2 retenue', 'v2 rejetée'])('accepte le verdict « %s »', (decision) => {
    expect(verifierVerdict(verdict(DATE, `**Verdict : ${decision}**`))).toEqual([]);
  });

  it.each([
    ['section absente', '# Rapport', 'une seule section « Comparaison v1 / v2 et verdict » attendue'],
    ['date absente', verdict(RETENUE), '0 date(s), 1 attendue'],
    ['date impossible', verdict('**Date :** 2026-02-30', RETENUE), 'date invalide : 2026-02-30'],
    ['verdict absent', verdict(DATE, 'À décider.'), '0 verdict(s), 1 attendu'],
    ['verdicts contradictoires', verdict(DATE, RETENUE, '**Verdict : v2 rejetée**'), '2 verdict(s), 1 attendu'],
    ['verdict hors section', `${verdict(DATE)}\n\n## Suite\n\n${RETENUE}`, '0 verdict(s), 1 attendu'],
  ])('détecte : %s', (_nom, contenu, anomalie) => {
    expect(verifierVerdict(contenu)).toEqual([anomalie]);
  });
});
