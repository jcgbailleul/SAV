import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { journaliserDecision, lireValidations } from '../src/agent/journal.ts';
import { RACINE_PROJET } from '../src/config.ts';
import { chargerCas, chargerReferentiel } from '../src/data/loader.ts';
import type { Ticket } from '../src/data/loader.ts';
import { enrichir } from '../src/enrichissement/enrichir.ts';
import type { Decision } from '../src/schemas/decision.ts';
import type { Modifications, OptionsValidation } from '../src/validation/dispatchSimule.ts';
import {
  appliquerValidation,
  AVERTISSEMENT_EXCEPTION,
  CONSIGNE_LITHIUM,
  CONSIGNE_RENFORCE,
  controlerModification,
  ErreurControle,
  ErreurValidation,
} from '../src/validation/dispatchSimule.ts';

const referentiel = chargerReferentiel(path.join(RACINE_PROJET, 'data/referentiel'));
const LOT_1 = '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60';
const LOT_2 = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const ticket: Ticket = {
  id: 'cas-01',
  expediteur: 'claire.martin@example.com',
  date: '2026-12-28',
  heure: '09:00',
  objet: 'Panne',
  corps: 'Mon PR-402 de la commande #2026-1042 est en panne.',
};
const panne: Decision = {
  categorie: 'SAV_PANNE',
  niveau_mecontentement: 'faible',
  infos_manquantes: false,
  champs_manquants: [],
  type_action: 'PRISE_EN_CHARGE_GARANTIE',
  suggestion_logistique: true,
  justification: 'Panne sous garantie.',
};
const livraison: Decision = { ...panne, categorie: 'LIVRAISON', type_action: 'PRISE_EN_CHARGE_LIVRAISON' };
const info: Decision = {
  ...panne,
  categorie: 'DEMANDE_INFO',
  type_action: 'REPONSE_INFORMATION',
  suggestion_logistique: false,
};

let outputDir: string;
beforeEach(() => {
  outputDir = mkdtempSync(path.join(tmpdir(), 'sav-dispatch-'));
});
afterEach(() => rmSync(outputDir, { recursive: true, force: true }));

const commun = (executionId: string) => ({
  execution_id: executionId,
  cas_id: ticket.id,
  debut: '2026-12-30T10:00:00.000Z',
  fin: '2026-12-30T10:00:01.000Z',
  latence_ms: 1000,
  mode: 'mock' as const,
  prompt_version: 'v1',
  modele: 'mock',
  sources_consultees: [{ source: 'clients' as const, identifiants: ['CLI-001'] }],
  appels: 1,
  tokens_entree: 0,
  tokens_sortie: 0,
  cout_eur: 0,
});
const accepter = (decision: Decision, executionId = LOT_1) =>
  journaliserDecision(outputDir, { statut: 'accepte', ...commun(executionId), decision });
const rejeter = (executionId = LOT_1) =>
  journaliserDecision(outputDir, {
    statut: 'rejete',
    ...commun(executionId),
    motif: 'json_invalide',
    erreurs: ['illisible'],
    sortie_brute: '',
  });

const valider = (choix: 'APPROVED' | 'REJECTED', modifs: Partial<Ticket> = {}, options?: OptionsValidation) =>
  appliquerValidation(choix, { ...ticket, ...modifs }, referentiel, outputDir, options);
const lireFiche = (dossier: string) =>
  JSON.parse(readFileSync(path.join(outputDir, dossier, 'cas-01.json'), 'utf8'));
const fichesEcrites = () =>
  ['emails', 'logistique'].flatMap((dossier) => {
    const chemin = path.join(outputDir, dossier);
    return existsSync(chemin) ? readdirSync(chemin).map((nom) => `${dossier}/${nom}`) : [];
  });

describe('appliquerValidation', () => {
  it('écrit les deux fiches après approbation, avec l’adresse du référentiel', () => {
    accepter(panne);
    expect(fichesEcrites()).toEqual([]);
    valider('APPROVED');

    expect(fichesEcrites()).toEqual(['emails/cas-01.json', 'logistique/cas-01.json']);
    expect(lireFiche('emails')).toMatchObject({
      statut: 'APPROVED',
      execution_id: LOT_1,
      destinataire: ticket.expediteur,
      decision: panne,
    });
    const client = referentiel.clients.find((c) => c.email === ticket.expediteur);
    expect(lireFiche('logistique')).toMatchObject({
      statut: 'APPROVED',
      numero_commande: '#2026-1042',
      destinataire: { client_id: client?.client_id, adresse_livraison: client?.adresse_livraison },
      articles: [{ reference: 'PR-402', quantite_commandee: 1 }],
      consignes: [CONSIGNE_RENFORCE],
    });
    expect(lireValidations(outputDir)).toMatchObject([
      { statut: 'APPROVED', execution_id: LOT_1, fichiers: ['emails/cas-01.json', 'logistique/cas-01.json'] },
    ]);
  });

  it("n'écrit pas de fiche logistique sans suggestion", () => {
    accepter(info);
    valider('APPROVED');
    expect(fichesEcrites()).toEqual(['emails/cas-01.json']);
  });

  const nadia = 'nadia.benali@example.com';
  it.each([
    ['article ordinaire', panne, nadia, 'PR-505, commande #2026-0412', []],
    ['article ordinaire, livraison', livraison, nadia, 'PR-505, commande #2026-0412', [CONSIGNE_RENFORCE]],
    ['lithium', panne, nadia, 'PR-208, commande #2026-1204', [CONSIGNE_LITHIUM]],
    ['lithium, livraison', livraison, nadia, 'PR-208, commande #2026-1204', [CONSIGNE_RENFORCE, CONSIGNE_LITHIUM]],
    [
      'lithium reçu par erreur',
      livraison,
      'thomas.girard@example.com',
      'Reçu PR-208 au lieu du PR-505, commande #2026-1175',
      [CONSIGNE_RENFORCE, CONSIGNE_LITHIUM],
    ],
    [
      'fragile dans la commande mais hors de cause',
      panne,
      'celine.barbier@example.com',
      'PR-505, commande #2026-1201',
      [],
    ],
  ])('calcule les consignes : %s', (_nom, decision, expediteur, corps, consignes) => {
    accepter(decision);
    valider('APPROVED', { expediteur, corps });
    expect(lireFiche('logistique').consignes).toEqual(consignes);
  });

  it('trace un refus sans rien écrire, et exige un nouveau traitement pour approuver', () => {
    accepter(panne);
    valider('REJECTED');
    expect(lireValidations(outputDir)).toMatchObject([{ statut: 'REJECTED', execution_id: LOT_1 }]);
    expect(() => valider('APPROVED')).toThrow('déjà refusée');
    expect(fichesEcrites()).toEqual([]);

    accepter(panne, LOT_2);
    valider('APPROVED');
    expect(fichesEcrites()).toHaveLength(2);
  });

  it('interdit une seconde approbation, même après un nouveau traitement', () => {
    accepter(panne);
    valider('APPROVED');
    accepter(panne, LOT_2);
    // Même si les fiches ont été retirées, le journal suffit à bloquer.
    rmSync(path.join(outputDir, 'logistique'), { recursive: true });
    expect(() => valider('APPROVED')).toThrow('déjà approuvé');
    expect(lireValidations(outputDir)).toHaveLength(1);
    expect(fichesEcrites()).toEqual(['emails/cas-01.json']);
  });

  it.each([
    ['cas jamais traité', () => {}, 'aucune décision journalisée'],
    ['dernière sortie rejetée', () => (accepter(panne), rejeter(LOT_2)), 'dernière sortie rejetée'],
    [
      'décision contraire aux faits',
      () => accepter({ ...panne, categorie: 'RETRACTATION', type_action: 'PROCEDURE_RETRACTATION' }),
      'délai de rétractation dépassé',
    ],
  ])('bloque sans rien écrire : %s', (_nom, preparer, message) => {
    preparer();
    expect(() => valider('APPROVED')).toThrow(ErreurValidation);
    expect(() => valider('APPROVED')).toThrow(message);
    expect(lireValidations(outputDir)).toEqual([]);
    expect(fichesEcrites()).toEqual([]);
  });

  it("n'écrase pas une fiche existante", () => {
    accepter(panne);
    mkdirSync(path.join(outputDir, 'logistique'));
    writeFileSync(path.join(outputDir, 'logistique', 'cas-01.json'), 'original');
    expect(() => valider('APPROVED')).toThrow('écrasement refusé');
    expect(readFileSync(path.join(outputDir, 'logistique', 'cas-01.json'), 'utf8')).toBe('original');
    expect(lireValidations(outputDir)).toEqual([]);
    expect(existsSync(path.join(outputDir, 'emails', 'cas-01.json'))).toBe(false);
  });
});

describe('appliquerValidation : motif et modifications', () => {
  const approuverAvec = (modifications: Modifications) => valider('APPROVED', {}, { modifications });
  const lireDecisionsBrutes = () => readFileSync(path.join(outputDir, 'logs', 'decisions.jsonl'), 'utf8');

  it('trace le motif du refus, sans en exiger un', () => {
    accepter(panne);
    valider('REJECTED', {}, { motif: ' Action inadaptée ' });
    accepter(panne, LOT_2);
    valider('REJECTED');
    const [motive, simple] = lireValidations(outputDir);
    expect(motive).toMatchObject({ statut: 'REJECTED', motif: 'Action inadaptée' });
    expect(simple).not.toHaveProperty('motif');
  });

  it('écrit la décision finale dans les fiches et laisse decisions.jsonl intact', () => {
    accepter(panne);
    const avant = lireDecisionsBrutes();
    approuverAvec({
      categorie: 'LIVRAISON',
      type_action: 'PRISE_EN_CHARGE_LIVRAISON',
      niveau_mecontentement: 'moyen',
      justification: 'Casse constatée à la réception.',
    });

    const finale = { ...livraison, niveau_mecontentement: 'moyen', justification: 'Casse constatée à la réception.' };
    expect(lireFiche('emails').decision).toEqual(finale);
    expect(lireFiche('logistique')).toMatchObject({
      type_action: 'PRISE_EN_CHARGE_LIVRAISON',
      justification: 'Casse constatée à la réception.',
    });
    expect(lireValidations(outputDir)).toMatchObject([{ statut: 'APPROVED', decision_modifiee: finale }]);
    expect(lireDecisionsBrutes()).toBe(avant);
  });

  it('suit la suggestion logistique finale, retirée ou ajoutée', () => {
    accepter(panne);
    approuverAvec({ suggestion_logistique: false });
    expect(fichesEcrites()).toEqual(['emails/cas-01.json']);

    rmSync(outputDir, { recursive: true });
    accepter({ ...panne, suggestion_logistique: false });
    approuverAvec({ suggestion_logistique: true });
    expect(fichesEcrites()).toEqual(['emails/cas-01.json', 'logistique/cas-01.json']);
  });

  it.each<[string, Modifications]>([
    ['aucun champ', {}],
    ['valeurs identiques', { categorie: panne.categorie, suggestion_logistique: true }],
    ['espaces autour de la justification', { justification: `  ${panne.justification} ` }],
    ['champ indéfini', { categorie: undefined }],
  ])('ne trace pas de modification sans différence réelle : %s', (_nom, modifications) => {
    accepter(panne);
    approuverAvec(modifications);
    expect(lireValidations(outputDir)[0]).not.toHaveProperty('decision_modifiee');
    expect(lireFiche('emails').decision).toEqual(panne);
  });

  it.each<[string, () => unknown, string]>([
    ['modification interdite', () => approuverAvec({ type_action: 'REPONSE_INFORMATION' }), "interdite pour l'action"],
    ['motif vide', () => valider('REJECTED', {}, { motif: ' ' }), 'motif vide'],
    ['motif sur une approbation', () => valider('APPROVED', {}, { motif: 'x' }), 'réservé à un refus'],
    ['modifications sur un refus', () => valider('REJECTED', {}, { modifications: {} }), 'réservées à une approbation'],
  ])('bloque sans rien écrire : %s', (_nom, agir, message) => {
    accepter(panne);
    expect(agir).toThrow(ErreurValidation);
    expect(agir).toThrow(message);
    expect(lireValidations(outputDir)).toEqual([]);
    expect(fichesEcrites()).toEqual([]);
  });

  it('expose chaque motif de contrôle séparément', () => {
    accepter(panne);
    let erreur: unknown;
    try {
      approuverAvec({ type_action: 'REPONSE_INFORMATION', justification: 'Voir PR-999.' });
    } catch (cause) {
      erreur = cause;
    }
    expect(erreur).toBeInstanceOf(ErreurControle);
    expect((erreur as ErreurControle).erreurs).toHaveLength(2);
  });
});

describe('controlerModification', () => {
  const tickets = chargerCas(path.join(RACINE_PROJET, 'cas'));
  const controler = (casId: string, initiale: Decision, modifications: unknown) => {
    const cas = tickets.find((t) => t.id === casId)!;
    return controlerModification(initiale, modifications, cas, enrichir(cas, referentiel));
  };
  const sansLogistique = { ...panne, suggestion_logistique: false };
  const doublon: Decision = { ...sansLogistique, type_action: 'INFORMATION_DOUBLON' };
  const refus: Decision = { ...sansLogistique, type_action: 'REFUS_HORS_POLITIQUE' };
  const refusRetour: Decision = { ...refus, categorie: 'RETRACTATION' };

  it.each<[string, string, Decision, Modifications, string[]]>([
    [
      'doublon, logistique seule',
      'cas-30',
      doublon,
      { suggestion_logistique: true },
      ["interdite pour l'action INFORMATION_DOUBLON", 'remplacement déjà expédié (SAV-2026-131)'],
    ],
    [
      'doublon, action changée aussi',
      'cas-30',
      doublon,
      { suggestion_logistique: true, type_action: 'PRISE_EN_CHARGE_GARANTIE' },
      ['remplacement déjà expédié (SAV-2026-131)'],
    ],
    [
      'hors délai',
      'cas-11',
      refusRetour,
      { suggestion_logistique: true },
      ["interdite pour l'action REFUS_HORS_POLITIQUE", 'délai de rétractation dépassé'],
    ],
    [
      'hors garantie',
      'cas-13',
      refus,
      { suggestion_logistique: true },
      ["interdite pour l'action REFUS_HORS_POLITIQUE", 'garantie expirée'],
    ],
  ])('remonte tous les motifs : %s', (_nom, casId, initiale, modifications, motifs) => {
    const { erreurs } = controler(casId, initiale, modifications);
    expect(erreurs).toHaveLength(motifs.length);
    motifs.forEach((motif, i) => expect(erreurs[i]).toContain(motif));
  });

  it.each<[string, unknown]>([
    ['type invalide', { suggestion_logistique: 'true' }],
    ['catégorie inconnue', { categorie: 'AUTRE' }],
    ['justification nulle', { justification: null }],
    ['champ non modifiable', { champs_manquants: [] }],
    ['pas un objet', 'texte'],
    ['valeur nulle', null],
  ])('refuse une saisie mal formée sans lancer le contrôle métier : %s', (_nom, modifications) => {
    const { decision, modifiee, erreurs } = controler('cas-30', doublon, modifications);
    expect(decision).toBeNull();
    expect(modifiee).toBe(false);
    expect(erreurs).toHaveLength(1);
    expect(erreurs[0]).not.toContain('déjà expédié');
  });

  it('signale une exception à la politique sans la bloquer', () => {
    const exception = { type_action: 'PROCEDURE_RETRACTATION' };
    expect(controler('cas-11', refusRetour, exception)).toMatchObject({
      modifiee: true,
      erreurs: [],
      avertissements: [AVERTISSEMENT_EXCEPTION],
    });
    expect(controler('cas-11', refusRetour, { niveau_mecontentement: 'moyen' }).avertissements).toEqual([]);
  });
});

describe('CLI decider', { timeout: 30_000 }, () => {
  const cli = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [path.join(RACINE_PROJET, 'src/cli/decider.ts'), ...args], {
      encoding: 'utf8',
      env: { OUTPUT_DIR: outputDir, ...env },
    });

  it('approuve un cas, sans exiger de clé API en LLM_MODE=live', () => {
    accepter(info);
    const { status, stdout } = cli(['cas-01', '--approuver'], { LLM_MODE: 'live' });
    expect(status).toBe(0);
    expect(stdout).toContain('cas-01 : APPROVED');
    expect(fichesEcrites()).toEqual(['emails/cas-01.json']);
  });

  it.each([
    [['cas-01', '--approuver'], { AGENT_ENABLED: 'false' }, 'Kill switch actif'],
    [['cas-01'], {}, 'Usage'],
    [['--approuver'], {}, 'Usage'],
    [['cas-01', '--approuver', '--refuser'], {}, 'Usage'],
    [['cas-98', '--approuver'], {}, 'introuvable'],
    [['cas-02', '--approuver'], {}, 'aucune décision journalisée'],
  ])('refuse %j avec %j sans rien écrire', (args, env, message) => {
    accepter(info);
    const { status, stderr } = cli(args, env);
    expect(status).toBe(1);
    expect(stderr).toContain(message);
    expect(lireValidations(outputDir)).toEqual([]);
    expect(fichesEcrites()).toEqual([]);
  });
});
