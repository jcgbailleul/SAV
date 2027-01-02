import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { journaliserBrouillon, journaliserDecision, lireBrouillons, lireFichierDecisions, lireValidations } from '../src/agent/journal.ts';
import { RACINE_PROJET } from '../src/config.ts';

const DECISIONS = lireFichierDecisions(path.join(RACINE_PROJET, 'data/demo/decisions-v2.jsonl'));
let outputDir: string;
beforeEach(() => {
  outputDir = mkdtempSync(path.join(tmpdir(), 'sav-decider-'));
  for (const casId of ['cas-01', 'cas-26']) journaliserDecision(outputDir, DECISIONS.find((d) => d.cas_id === casId)!);
});
afterEach(() => rmSync(outputDir, { recursive: true, force: true }));

const revueDir = () => path.join(outputDir, 'revue', 'initial');
const lancer = (cli: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [path.join(RACINE_PROJET, `src/cli/${cli}.ts`), ...args], {
    encoding: 'utf8',
    env: { OUTPUT_DIR: outputDir, ...env },
  });
const rediger = (casId: string) => expect(lancer('rediger', [casId, '--mock']).status).toBe(0);
const decider = (args: string[], env?: Record<string, string>) => lancer('decider', [...args, '--avec-brouillon'], env);
const fiche = (casId: string) => path.join(outputDir, 'emails', `${casId}.json`);

describe('CLI decider --avec-brouillon', { timeout: 30_000 }, () => {
  it('affiche sans rien écrire, puis approuve exactement le texte affiché', () => {
    rediger('cas-01');
    const apercu = decider(['cas-01']);
    expect(apercu.status).toBe(0);
    expect(apercu.stdout).toContain('Affichage seul');
    expect(lireValidations(outputDir)).toEqual([]);
    expect(existsSync(fiche('cas-01'))).toBe(false);

    const { status, stdout } = decider(['cas-01', '--approuver']);
    expect(status).toBe(0);
    const { corps } = JSON.parse(readFileSync(fiche('cas-01'), 'utf8'));
    expect(corps).toContain("L'équipe SAV");
    expect(apercu.stdout).toContain(corps);
    expect(stdout).toContain(corps);
    const [validation] = lireValidations(outputDir);
    expect(validation).toMatchObject({ reponse: { etat_brouillon: 'valide', origine: 'modele', brouillon_modifie: false } });
    expect(validation).not.toHaveProperty('qualification_revue');
  });

  it('trace le brouillon refusé', () => {
    rediger('cas-01');
    expect(decider(['cas-01', '--refuser']).status).toBe(0);
    expect(lireValidations(outputDir)).toMatchObject([{ statut: 'REJECTED', reponse: { etat_brouillon: 'valide' } }]);
    expect(existsSync(fiche('cas-01'))).toBe(false);
  });

  it('cas-26 : aucun brouillon attendu, approbation sans corps', () => {
    rediger('cas-26');
    const { status, stdout } = decider(['cas-26', '--approuver']);
    expect(status).toBe(0);
    expect(stdout).toContain('aucun brouillon attendu');
    expect(JSON.parse(readFileSync(fiche('cas-26'), 'utf8'))).not.toHaveProperty('corps');
    expect(lireValidations(outputDir)[0]!.reponse).toEqual({
      brouillon_execution_id: lireBrouillons(revueDir())[0]!.execution_id,
      etat_brouillon: 'sans_objet',
    });
  });

  it('n’approuve pas un brouillon rejeté', () => {
    rediger('cas-01');
    const entree = lireBrouillons(revueDir())[0]!;
    if (entree.statut !== 'accepte') throw new Error('brouillon accepté attendu');
    const { brouillon: _b, points_a_verifier: _p, avertissements: _a, erreurs_premier_appel: _e, ...commun } = entree;
    journaliserBrouillon(revueDir(), {
      ...commun, statut: 'rejete', motif: 'controle_brouillon', erreurs: ['contact : interdit'], sortie_brute: '',
    });
    const { status, stdout, stderr } = decider(['cas-01', '--approuver']);
    expect(status).toBe(1);
    expect(stdout).toContain('contact : interdit');
    expect(stderr).toContain('rejeté par les contrôles');
    expect(lireValidations(outputDir)).toEqual([]);
  });

  it.each<[string[], Record<string, string>, string]>([
    [['cas-01', '--approuver'], {}, 'aucun brouillon pour cette décision'],
    [['cas-01', '--approuver'], { AGENT_ENABLED: 'false' }, 'Kill switch actif'],
    [['cas-01'], { AGENT_ENABLED: 'false' }, 'Kill switch actif'],
    [['cas-01', '--approuver', '--refuser'], {}, 'Usage'],
    [['cas-01', '--inconnue'], {}, 'Usage'],
    [[], {}, 'Usage'],
  ])('refuse %j avec %j sans rien écrire', (args, env, message) => {
    const { status, stderr } = decider(args, env);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(lireValidations(outputDir)).toEqual([]);
    expect(existsSync(fiche('cas-01'))).toBe(false);
  });
});
