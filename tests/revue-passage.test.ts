import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lireDecisions } from '../src/agent/journal.ts';
import { ErreurDonnees } from '../src/data/loader.ts';
import { BROUILLONS_DEMO, CHEMINS_DEMO, initialiserDemo, lireEtatDemo, trouverBrouillonsDemo } from '../src/demo/etat.ts';
import { initialiserRevue, selectionnerPassage } from '../src/demo/revue.ts';
import { LOTS } from '../src/redaction/lots.ts';
import { CAS } from './brouillon-aide.ts';
import { AUTRE, creerPassage, ecrireBrouillons, PASSAGE } from './revue-aide.ts';

let racine: string;
let lotDir: string;
let fichier: string;
beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), 'sav-revue-'));
  lotDir = path.join(racine, 'revue/initial');
  fichier = path.join(lotDir, 'brouillons.jsonl');
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const choisir = (executionId?: string) => selectionnerPassage(LOTS.initial, lotDir, executionId);
const initialiser = () => initialiserRevue(LOTS.initial, lotDir, choisir(), CHEMINS_DEMO.referentielDir);

describe('sélection du passage', () => {
  it('refuse un lot sans brouillon', () => {
    expect(() => choisir()).toThrow('aucun brouillon');
    expect(existsSync(lotDir)).toBe(false);
  });

  it('prend par défaut le seul passage live complet, malgré un réglage et un mock plus récents', () => {
    ecrireBrouillons(fichier, [
      ...creerPassage(),
      ...creerPassage(['cas-01', 'cas-05'], { executionId: AUTRE }),
      ...creerPassage(CAS, { executionId: '9b3403b1-3415-40a0-b580-a84d69c05457', mode: 'mock' }),
    ]);
    const passage = choisir();
    expect(passage).toMatchObject({ executionId: PASSAGE, mode: 'live' });
    expect(passage.decisions.map((d) => d.cas_id).sort()).toEqual(CAS);
  });

  it('exige --execution pour un passage mock', () => {
    ecrireBrouillons(fichier, creerPassage(CAS, { mode: 'mock' }));
    expect(() => choisir()).toThrow('Aucun passage live complet');
    expect(choisir(PASSAGE).mode).toBe('mock');
  });

  it('exige --execution entre deux passages live complets', () => {
    ecrireBrouillons(fichier, [...creerPassage(), ...creerPassage(CAS, { executionId: AUTRE })]);
    expect(() => choisir()).toThrow('Plusieurs passages live complets');
    expect(choisir(AUTRE).executionId).toBe(AUTRE);
  });

  it('refuse un passage inconnu', () => {
    ecrireBrouillons(fichier, creerPassage());
    expect(() => choisir(AUTRE)).toThrow('introuvable');
  });

  it.each([
    ['partiel', () => creerPassage(CAS.slice(0, 29)), 'partiel, 29 cas sur 30'],
    ['avec un doublon', () => [...creerPassage(), ...creerPassage(['cas-01'])], 'plusieurs brouillons'],
    ['d’autres décisions', () => creerPassage().map((e) => ({ ...e, decision_execution_id: AUTRE })), 'autres décisions'],
    ['de modes mêlés', () => [...creerPassage(CAS.slice(0, 5)), ...creerPassage(CAS.slice(5), { mode: 'mock' })], 'indéterminé'],
    ['avec erreur_fournisseur', () => creerPassage(CAS, { rejetes: ['cas-02'], motif: 'erreur_fournisseur' }), 'incident technique'],
    ['avec plafond_cout', () => creerPassage(CAS, { rejetes: ['cas-02'], motif: 'plafond_cout' }), 'incident technique'],
  ] as const)('écarte un passage %s, même demandé explicitement', (_nom, creer, raison) => {
    ecrireBrouillons(fichier, creer());
    expect(() => choisir()).toThrow(raison);
    expect(() => choisir(PASSAGE)).toThrow(raison);
  });

  it('garde un passage dont un brouillon a été bloqué par les contrôles', () => {
    ecrireBrouillons(fichier, creerPassage(CAS, { rejetes: ['cas-02'] }));
    expect(choisir().executionId).toBe(PASSAGE);
  });
});

describe('préparation de la revue', () => {
  beforeEach(() => ecrireBrouillons(fichier, creerPassage()));

  const fichiers = () =>
    readdirSync(lotDir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.relative(lotDir, path.join(e.parentPath, e.name)))
      .sort();

  it('n’écrit que la copie des décisions, dans le dossier du passage, puis la reprend', () => {
    const { chemins, brouillons } = initialiser();
    expect(chemins.sortieDir).toBe(path.join(lotDir, PASSAGE));
    expect(fichiers()).toEqual([path.join(PASSAGE, 'logs/decisions.jsonl'), 'brouillons.jsonl'].sort());
    expect(readdirSync(racine)).toEqual(['revue']);
    expect(lireDecisions(chemins.sortieDir).every((d) => d.execution_id === LOTS.initial.executionId)).toBe(true);
    expect(lireEtatDemo(chemins, brouillons).dossiers.every((d) => d.brouillon?.execution_id === PASSAGE)).toBe(true);

    writeFileSync(path.join(chemins.sortieDir, 'temoin.txt'), 'témoin');
    initialiser();
    expect(readFileSync(path.join(chemins.sortieDir, 'temoin.txt'), 'utf8')).toBe('témoin');
  });

  it('refuse une copie différente des décisions figées, sans la corriger', () => {
    const copie = path.join(initialiser().chemins.sortieDir, 'logs/decisions.jsonl');
    appendFileSync(copie, '\n');
    const avant = readFileSync(copie, 'utf8');
    expect(initialiser).toThrow('différent des décisions figées');
    expect(readFileSync(copie, 'utf8')).toBe(avant);
  });

  it.each(['', 'logs', 'emails'])('refuse un lien symbolique : passage/%s', (relatif) => {
    const ailleurs = path.join(racine, 'ailleurs');
    mkdirSync(ailleurs);
    const lien = path.join(lotDir, PASSAGE, relatif);
    mkdirSync(path.dirname(lien), { recursive: true });
    symlinkSync(ailleurs, lien);
    expect(initialiser).toThrow(ErreurDonnees);
    expect(readdirSync(ailleurs)).toEqual([]);
  });

  it('refuse un lot dont un ticket manque', () => {
    const casDir = path.join(racine, 'tickets');
    mkdirSync(casDir);
    writeFileSync(path.join(casDir, 'cas-01.txt'), readFileSync(path.join(LOTS.initial.casDir, 'cas-01.txt')));
    const lot = { ...LOTS.initial, casDir };
    expect(() => initialiserRevue(lot, lotDir, choisir(), CHEMINS_DEMO.referentielDir)).toThrow('1 ticket(s) pour 30');
  });
});

describe('brouillons figés de la démo', () => {
  it('attend brouillons-v1.jsonl à côté des décisions figées', () => {
    expect(path.relative(path.dirname(CHEMINS_DEMO.source), BROUILLONS_DEMO)).toBe('brouillons-v1.jsonl');
  });

  it('fonctionne sans le fichier, puis le charge dès qu’il existe', () => {
    expect(trouverBrouillonsDemo(fichier)).toBeNull();
    ecrireBrouillons(fichier, creerPassage());
    const source = trouverBrouillonsDemo(fichier);
    expect(source).toEqual({ fichier, executionId: PASSAGE });
    const chemins = { ...CHEMINS_DEMO, sortieDir: path.join(racine, 'demo') };
    initialiserDemo(chemins);
    expect(lireEtatDemo(chemins).dossiers.every((d) => d.brouillon === null)).toBe(true);
    expect(lireEtatDemo(chemins, source).dossiers.every((d) => d.brouillon !== null)).toBe(true);
  });

  it('refuse un fichier vide, illisible ou à plusieurs passages', () => {
    ecrireBrouillons(fichier, []);
    expect(() => trouverBrouillonsDemo(fichier)).toThrow('0 passage');
    ecrireBrouillons(fichier, [...creerPassage(['cas-01']), ...creerPassage(['cas-02'], { executionId: AUTRE })]);
    expect(() => trouverBrouillonsDemo(fichier)).toThrow('2 passage');
    writeFileSync(fichier, 'illisible\n');
    expect(() => trouverBrouillonsDemo(fichier)).toThrow(ErreurDonnees);
  });
});
