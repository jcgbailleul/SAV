import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import type { DonneesRevue } from '../src/evaluation/rapportBrouillons.ts';
import { CAS } from './brouillon-aide.ts';
import { creerRevue, creerRevueHors, ORDINAIRES } from './rapport-aide.ts';
import { AUTRE, creerPassage, ecrireBrouillons, PASSAGE } from './revue-aide.ts';

// Copie du projet sans aucun ticket : la commande ne doit pas en avoir besoin, et `resultats/` réel reste hors d'atteinte.
const photographier = (): Record<string, string> => {
  const dossier = path.join(RACINE_PROJET, 'resultats');
  return Object.fromEntries(readdirSync(dossier).map((nom) => [nom, readFileSync(path.join(dossier, nom), 'utf8')]));
};
const avant = photographier();
let projet: string;
beforeAll(() => {
  projet = mkdtempSync(path.join(tmpdir(), 'sav-rapport-cli-'));
  for (const dossier of ['src', 'data/demo']) {
    cpSync(path.join(RACINE_PROJET, dossier), path.join(projet, dossier), { recursive: true });
  }
  copyFileSync(path.join(RACINE_PROJET, 'package.json'), path.join(projet, 'package.json'));
  symlinkSync(path.join(RACINE_PROJET, 'node_modules'), path.join(projet, 'node_modules'), 'dir');
});
afterEach(() => {
  for (const dossier of ['output', 'resultats']) rmSync(path.join(projet, dossier), { recursive: true, force: true });
});
afterAll(() => {
  rmSync(projet, { recursive: true, force: true });
  expect(photographier()).toEqual(avant);
});

const lancer = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['src/cli/rapportBrouillons.ts', ...args], { cwd: projet, env, encoding: 'utf8', timeout: 20_000 });
const INITIAL = 'resultats/brouillons-v1.md';
const HORS = 'resultats/brouillons-v1-hors-echantillon.md';
const dans = (relatif: string) => path.join(projet, relatif);
const jsonl = (entrees: readonly object[]) => entrees.map((e) => `${JSON.stringify(e)}\n`).join('');
const ecrire = (relatif: string, contenu: string) => {
  mkdirSync(path.dirname(dans(relatif)), { recursive: true });
  writeFileSync(dans(relatif), contenu);
};

/** Dépose une revue comme `rediger` puis `revue` l'auraient écrite. */
function deposer({ lot, executionId, decisions, brouillons, validations, fiches }: DonneesRevue, autres: Parameters<typeof ecrireBrouillons>[1] = []): string {
  const revue = `output/revue/${lot}/${executionId}`;
  ecrireBrouillons(dans(`output/revue/${lot}/brouillons.jsonl`), [...autres, ...brouillons]);
  ecrire(`${revue}/logs/decisions.jsonl`, jsonl(decisions));
  ecrire(`${revue}/logs/validations.jsonl`, jsonl(validations));
  for (const [casId, corps] of fiches) {
    ecrire(`${revue}/emails/${casId}.json`, JSON.stringify({ cas_id: casId, ...(corps === null ? {} : { corps }) }));
  }
  return revue;
}

const refuser = (args: string[], message: string, env?: Record<string, string>) => {
  const { status, stdout, stderr } = lancer(args, env);
  expect(stderr).toContain(message);
  expect(status).toBe(1);
  expect(stdout).toBe('');
};

describe('CLI rapport-brouillons', { timeout: 30_000 }, () => {
  it('respecte le kill switch avant toute autre vérification', () => {
    deposer(creerRevue());
    for (const args of [['--lot', 'initial'], ['--inconnue']]) refuser(args, 'Kill switch actif', { AGENT_ENABLED: 'false' });
    expect(existsSync(dans('resultats'))).toBe(false);
  });

  it('refuse des options invalides', () => {
    for (const [args, message] of [
      [[], '--lot obligatoire'],
      [['--lot', 'autre'], 'Lot inconnu'],
      [['--lot', 'initial', '--live'], 'Arguments invalides'],
      [['--lot', 'initial', '--sortie', 'x.md'], 'Arguments invalides'],
    ] as const) refuser([...args], message);
    expect(readdirSync(projet)).not.toContain('resultats');
  });

  it('écrit le rapport initial malgré les réglages partiels, puis refuse de l’écraser', () => {
    deposer(creerRevue({ [ORDINAIRES[0]!]: { avis: 'mineure' } }), creerPassage(['cas-01', 'cas-05'], { executionId: AUTRE }));
    const { status, stdout, stderr } = lancer(['--lot', 'initial']);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toContain('Sans correction : 28/29');
    expect(stdout).toContain('Verdict : étape réussie');
    expect(readdirSync(dans('resultats'))).toEqual(['brouillons-v1.md']);
    const rapport = readFileSync(dans(INITIAL), 'utf8');
    expect(rapport).toContain('28/29, 96,6 %');
    expect(rapport).toContain(AUTRE);
    refuser(['--lot', 'initial'], 'écrasement refusé');
    expect(readFileSync(dans(INITIAL), 'utf8')).toBe(rapport);
  });

  it('refuse une revue incomplète ou absente, sans rien écrire', () => {
    const revue = creerRevue();
    const dossier = deposer({ ...revue, validations: revue.validations.slice(1) });
    refuser(['--lot', 'initial'], `1 cas à revoir : ${revue.validations[0]!.cas_id}`);
    rmSync(dans(dossier), { recursive: true });
    refuser(['--lot', 'initial'], 'lancer d\'abord « revue »');
    expect(existsSync(dans('resultats'))).toBe(false);
  });

  it('refuse un passage mock, même demandé', () => {
    deposer(creerRevue({}, creerPassage(CAS, { mode: 'mock' })));
    refuser(['--lot', 'initial'], 'Aucun passage live complet');
    refuser(['--lot', 'initial', '--execution', PASSAGE], 'hors mesure');
    expect(existsSync(dans('resultats'))).toBe(false);
  });

  it('refuse un incident technique, des décisions altérées ou un fichier inattendu', () => {
    const dossier = deposer(creerRevue());
    ecrire(`${dossier}/emails/note.txt`, 'x');
    refuser(['--lot', 'initial'], 'fichier inattendu');
    ecrire(`${dossier}/logs/decisions.jsonl`, '{}\n');
    refuser(['--lot', 'initial'], 'différent des décisions figées');
    const incident = creerPassage(CAS, { rejetes: ['cas-02'], motif: 'erreur_fournisseur' });
    ecrireBrouillons(dans('output/revue/initial/brouillons.jsonl'), incident);
    refuser(['--lot', 'initial', '--execution', PASSAGE], 'incident technique');
    expect(existsSync(dans('resultats'))).toBe(false);
  });

  it('déclare la mesure invalide si un second passage live complet existe', () => {
    deposer(creerRevue(), creerPassage(CAS, { executionId: AUTRE }));
    refuser(['--lot', 'initial'], 'Plusieurs passages live complets');
    const { status, stdout } = lancer(['--lot', 'initial', '--execution', PASSAGE]);
    expect(status).toBe(0);
    expect(stdout).toContain('Verdict : mesure invalide');
    expect(readFileSync(dans(INITIAL), 'utf8')).toContain('Verdict : **mesure invalide**');
  });

  it('signale une fiche écrite sans approbation', () => {
    const casId = ORDINAIRES[0]!;
    const dossier = deposer(creerRevue({ [casId]: { avis: 'rejet' } }));
    ecrire(`${dossier}/emails/${casId}.json`, '{}');
    const { status, stdout, stderr } = lancer(['--lot', 'initial']);
    expect(status).toBe(0);
    expect(stderr).toContain(`ÉLIMINATOIRE 4. Envoi non validé : ${casId}`);
    expect(stdout).toContain('Verdict : échec');
  });

  it('publie le lot hors échantillon sans verdict, après le rapport initial (données fabriquées)', () => {
    const revue = creerRevueHors();
    ecrire('output/logs/decisions.jsonl', jsonl(revue.decisions));
    deposer(revue);
    refuser(['--lot', 'hors-echantillon'], 'le verdict initial se publie en premier');
    ecrire(INITIAL, 'témoin');
    const { status, stdout, stderr } = lancer(['--lot', 'hors-echantillon']);
    expect(stderr).toBe('');
    expect(status).toBe(0);
    expect(stdout).toContain('Verdict : sans verdict');
    expect(readFileSync(dans(HORS), 'utf8')).toContain('14/14, 100,0 %');
    expect(readFileSync(dans(INITIAL), 'utf8')).toBe('témoin');
  });
});
