import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { journaliserDecision, journaliserRejet, lireDecisions } from '../src/agent/journal.ts';
import { RACINE_PROJET } from '../src/config.ts';
import { EntreeJournalSchema, RejetSchema, ValidationSchema } from '../src/schemas/journal.ts';
import type { EntreeJournal } from '../src/schemas/journal.ts';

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

const accepte: EntreeJournal = {
  statut: 'accepte',
  execution_id: '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60',
  cas_id: 'cas-01',
  debut: '2026-12-30T10:00:00.000Z',
  fin: '2026-12-30T10:00:01.000Z',
  latence_ms: 1000,
  mode: 'mock',
  prompt_version: 'v1',
  modele: 'mock',
  sources_consultees: [{ source: 'clients', identifiants: [] }],
  appels: 1,
  tokens_entree: 0,
  tokens_sortie: 0,
  cout_eur: 0,
  decision: {
    categorie: 'DEMANDE_INFO',
    niveau_mecontentement: 'faible',
    infos_manquantes: false,
    champs_manquants: [],
    type_action: 'REPONSE_INFORMATION',
    suggestion_logistique: false,
    justification: 'Simple question.',
  },
};

describe('EntreeJournalSchema', () => {
  const { decision, ...commun } = accepte;
  const rejete = { ...commun, statut: 'rejete', appels: 0, motif: 'plafond_cout', erreurs: ['plafond'], sortie_brute: '' };

  it('accepte les deux issues', () => {
    expect(EntreeJournalSchema.safeParse(accepte).success).toBe(true);
    expect(EntreeJournalSchema.safeParse(rejete).success).toBe(true);
  });

  it.each(Object.keys(accepte))('exige le champ %s', (champ) => {
    expect(EntreeJournalSchema.safeParse({ ...accepte, [champ]: undefined }).success).toBe(false);
  });

  it.each([
    ['champ en trop', { ...accepte, note: 'x' }],
    ['décision sur un rejet', { ...rejete, decision }],
    ['justification vide', { ...accepte, decision: { ...decision, justification: ' ' } }],
    ['accepté sans appel', { ...accepte, appels: 0 }],
    ['aucune source', { ...accepte, sources_consultees: [] }],
    ['rejet sans erreur', { ...rejete, erreurs: [] }],
  ])('refuse : %s', (_nom, entree) => {
    expect(EntreeJournalSchema.safeParse(entree).success).toBe(false);
  });
});

describe('ValidationSchema', () => {
  const { execution_id, cas_id, debut: horodatage } = accepte;
  const refus = { statut: 'REJECTED', horodatage, cas_id, execution_id };
  const accord = { ...refus, statut: 'APPROVED', fichiers: ['emails/cas-01.json'] };

  it('accepte une approbation et un refus', () => {
    expect(ValidationSchema.safeParse(accord).success).toBe(true);
    expect(ValidationSchema.safeParse(refus).success).toBe(true);
    // Le validateur est un ajout : les entrées ci-dessus, sans lui, restent lisibles.
    for (const entree of [accord, refus]) {
      expect(ValidationSchema.parse({ ...entree, validateur: 'Ancien profil' })).toMatchObject({ validateur: 'Ancien profil' });
      expect(ValidationSchema.safeParse({ ...entree, validateur: '' }).success).toBe(false);
    }
  });

  const { decision } = accepte;
  it('accepte un refus motivé et une approbation modifiée', () => {
    expect(ValidationSchema.parse({ ...refus, motif: ' Action inadaptée ' })).toMatchObject({ motif: 'Action inadaptée' });
    expect(ValidationSchema.parse({ ...accord, decision_modifiee: decision })).toMatchObject({
      decision_modifiee: decision,
    });
  });

  it.each([
    ['refus avec fichiers', { ...refus, fichiers: ['emails/cas-01.json'] }],
    ['approbation sans fichier', { ...accord, fichiers: [] }],
    ['fichier hors des dossiers prévus', { ...accord, fichiers: ['../cas/cas-01.json'] }],
    ['champ en trop', { ...accord, note: 'x' }],
    ['statut inconnu', { ...refus, statut: 'PENDING' }],
    ['motif vide', { ...refus, motif: '  ' }],
    ['motif trop long', { ...refus, motif: 'x'.repeat(501) }],
    ['motif sur une approbation', { ...accord, motif: 'x' }],
    ['décision modifiée sur un refus', { ...refus, decision_modifiee: decision }],
    ['décision modifiée incohérente', { ...accord, decision_modifiee: { ...decision, suggestion_logistique: true } }],
  ])('refuse : %s', (_nom, validation) => {
    expect(ValidationSchema.safeParse(validation).success).toBe(false);
  });
});

describe('lireDecisions', () => {
  it('relit les entrées écrites, et rien si le journal est absent', () => {
    expect(lireDecisions(outputDir)).toEqual([]);
    journaliserDecision(outputDir, accepte);
    expect(lireDecisions(outputDir)).toEqual([accepte]);
  });

  it.each(['{"tronqu', '{"statut":"accepte"}'])('signale le numéro de la ligne corrompue : %s', (ligne) => {
    const journal = journaliserDecision(outputDir, accepte);
    appendFileSync(journal, `${ligne}\n`);
    expect(() => lireDecisions(outputDir)).toThrow(`${journal}:2`);
  });
});

describe('CLI valider', { timeout: 30_000 }, () => {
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
