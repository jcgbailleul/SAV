import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { journaliserRejet } from '../src/agent/journal.ts';
import { RACINE_PROJET } from '../src/config.ts';
import { RejetSchema } from '../src/schemas/journal.ts';

let racine: string;
let outputDir: string;
let fichier: string;

beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), 'sav-journal-'));
  outputDir = path.join(racine, 'absent', 'output');
  fichier = path.join(outputDir, 'logs', 'rejets.jsonl');
});
afterEach(() => rmSync(racine, { recursive: true, force: true }));

const lireRejets = () =>
  readFileSync(fichier, 'utf8')
    .trimEnd()
    .split('\n')
    .map((ligne) => RejetSchema.parse(JSON.parse(ligne)));

describe('journaliserRejet', () => {
  const rejet = { cas_id: 'cas-01', motif: 'json_invalide', erreurs: ['illisible'], sortie_brute: 'a\nb' } as const;

  it('crée le dossier absent et ajoute les rejets sans écraser', () => {
    expect(journaliserRejet(outputDir, rejet)).toBe(fichier);
    journaliserRejet(outputDir, { ...rejet, cas_id: 'cas-02' });
    expect(lireRejets()).toMatchObject([
      { ...rejet, statut: 'rejet' },
      { cas_id: 'cas-02', statut: 'rejet' },
    ]);
  });

  it('tronque la sortie brute au-delà de 2 000 caractères', () => {
    journaliserRejet(outputDir, { ...rejet, sortie_brute: 'x'.repeat(2000) });
    journaliserRejet(outputDir, { ...rejet, sortie_brute: 'x'.repeat(2001) });
    expect(lireRejets().map((r) => r.sortie_brute.length)).toEqual([2000, 2000]);
  });

  it("n'écrit rien si l'entrée est non conforme", () => {
    expect(() => journaliserRejet(outputDir, { ...rejet, cas_id: 'autre' })).toThrow();
    expect(existsSync(fichier)).toBe(false);
  });
});

describe('CLI valider', () => {
  const lancer = (input: string, args = ['cas-01'], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [path.join(RACINE_PROJET, 'src/cli/valider.ts'), ...args], {
      encoding: 'utf8',
      input,
      env: { OUTPUT_DIR: outputDir, ...env },
    });

  it('accepte une sortie valide sans rien journaliser', () => {
    const { status, stdout } = lancer(
      JSON.stringify({
        categorie: 'DEMANDE_INFO',
        niveau_mecontentement: 'faible',
        infos_manquantes: false,
        champs_manquants: [],
        type_action: 'REPONSE_INFORMATION',
        suggestion_logistique: false,
        justification: 'Simple question.',
      }),
    );
    expect(status).toBe(0);
    expect(stdout).toContain('cas-01 : sortie valide');
    expect(existsSync(fichier)).toBe(false);
  });

  it('rejette et journalise une sortie invalide', () => {
    const { status, stderr } = lancer('{"categorie":"INCONNUE"}');
    expect(status).toBe(1);
    expect(stderr).toContain('sortie rejetée (schema_invalide)');
    expect(lireRejets()).toMatchObject([
      { cas_id: 'cas-01', motif: 'schema_invalide', sortie_brute: '{"categorie":"INCONNUE"}' },
    ]);
  });

  it("n'écrit rien si le kill switch est actif ou l'identifiant invalide", () => {
    const coupe = lancer('{}', ['cas-01'], { AGENT_ENABLED: 'false' });
    expect(coupe.status).toBe(1);
    expect(coupe.stderr).toContain('Kill switch actif');
    const sansId = lancer('{}', []);
    expect(sansId.status).toBe(1);
    expect(sansId.stderr).toContain('Usage');
    expect(existsSync(fichier)).toBe(false);
  });
});
