import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lireBrouillons } from '../src/agent/journal.ts';
import { Budget } from '../src/agent/traiterCas.ts';
import { creerDeepSeek } from '../src/llm/live.ts';
import { ErreurLlm } from '../src/llm/provider.ts';
import type { LlmProvider, ReponseLlm, RequeteLlm } from '../src/llm/provider.ts';
import { chargerPromptBrouillon } from '../src/redaction/prompt.ts';
import { rediger } from '../src/redaction/rediger.ts';
import type { ContexteRedaction } from '../src/redaction/rediger.ts';
import { redigerTrame } from '../src/redaction/trame.ts';
import type { EntreeAcceptee } from '../src/schemas/journal.ts';
import { preparer, referentiel } from './brouillon-aide.ts';

const EXECUTION = '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60';
const DECISION = '421788a1-1db1-4b52-8367-8f52e88217e2';

let revueDir: string;
beforeEach(() => {
  revueDir = mkdtempSync(path.join(tmpdir(), 'sav-rediger-'));
});
afterEach(() => {
  rmSync(revueDir, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

const situation = preparer('cas-01');
const CORPS = redigerTrame(situation.dossier)!;
const json = (corps: string, points: string[] = []): string => JSON.stringify({ corps, points_a_verifier: points });
const VALIDE = json(CORPS, ['Vérifier la référence.']);
const tiers = referentiel.clients.find(({ email }) => email !== situation.ticket.expediteur)!;
const BLOQUE = json(`${CORPS} Bien reçu de ${tiers.prenom} ${tiers.nom}. Montant : 7 777 €, puis 8 888 €.`);

const source = (casId: string): EntreeAcceptee => ({
  statut: 'accepte',
  execution_id: DECISION,
  cas_id: casId,
  debut: '2026-12-31T10:00:00.000Z',
  fin: '2026-12-31T10:00:01.000Z',
  latence_ms: 1,
  mode: 'mock',
  prompt_version: 'v2',
  modele: 'test',
  sources_consultees: [],
  appels: 1,
  tokens_entree: 0,
  tokens_sortie: 0,
  cout_eur: 0,
  decision: preparer(casId).decision,
});

type Reponse = string | Partial<ReponseLlm> | Error;

/** Fournisseur factice : une réponse par appel ; un appel de trop fait échouer le test. */
function simuler(reponses: Reponse[], options: Partial<ContexteRedaction> = {}) {
  const requetes: RequeteLlm[] = [];
  const pause = vi.fn(async () => undefined);
  const provider: LlmProvider = {
    modele: 'factice',
    coutMaxEur: () => 0.01,
    async generer(requete) {
      const reponse = reponses[requetes.length];
      requetes.push(requete);
      if (reponse === undefined) throw new Error('appel en trop');
      if (reponse instanceof Error) throw reponse;
      const partielle = typeof reponse === 'string' ? { contenu: reponse } : reponse;
      return { contenu: '', complete: true, raisonArret: 'stop', tokensEntree: 100, tokensSortie: 10, coutEur: 0.001, ...partielle };
    },
  };
  const creerProvider = vi.fn(() => provider);
  const contexte: ContexteRedaction = {
    executionId: EXECUTION,
    mode: 'live',
    creerProvider,
    promptSysteme: chargerPromptBrouillon(),
    referentiel,
    budget: new Budget(1),
    maxAppels: 2,
    revueDir,
    pause,
    ...options,
  };
  const lancer = (casId = 'cas-01') => rediger(preparer(casId).ticket, source(casId), contexte);
  return { lancer, requetes, pause, creerProvider, contexte };
}

const transitoire = (coutEur = 0) => new ErreurLlm('HTTP 503', { transitoire: true, coutEur });

describe('rediger', () => {
  it('accepte dès le premier appel et journalise le brouillon intact', async () => {
    const { lancer, requetes, contexte } = simuler([VALIDE]);
    const { entree, journal } = await lancer();
    expect(requetes).toHaveLength(1);
    expect(entree).toMatchObject({
      statut: 'accepte',
      execution_id: EXECUTION,
      decision_execution_id: DECISION,
      prompt_version: 'brouillon-v1',
      modele: 'factice',
      appels: 1,
      tokens_entree: 100,
      tokens_sortie: 10,
      cout_eur: 0.001,
      points_a_verifier: ['Vérifier la référence.'],
      erreurs_premier_appel: [],
      brouillon: { corps: CORPS, destinataire: situation.ticket.expediteur },
    });
    expect(journal).toBe(path.join(revueDir, 'brouillons.jsonl'));
    expect(lireBrouillons(revueDir)).toEqual([entree]);
    expect(contexte.budget.depenseEur).toBe(0.001);
  });

  it('corrige au second appel avec les seuls messages', async () => {
    const { lancer, requetes, pause } = simuler([BLOQUE, VALIDE]);
    const { entree } = await lancer();
    expect(entree).toMatchObject({ statut: 'accepte', appels: 2, tokens_entree: 200, cout_eur: 0.002 });
    expect(pause).not.toHaveBeenCalled();

    const [premiere, seconde] = requetes.map(({ utilisateur }) => utilisateur) as [string, string];
    expect(seconde.startsWith(premiere)).toBe(true);
    const ajout = seconde.slice(premiere.length);
    // Ni code, ni extrait, ni brouillon refusé ; un message répété n'apparaît qu'une fois.
    expect(ajout).not.toMatch(/autre_client|valeur_non_ancree|7 777|8 888/);
    expect(ajout).not.toContain(tiers.nom);
    expect(ajout.split('montant ou pourcentage absent du dossier fourni')).toHaveLength(2);
    expect(ajout).toContain('donnée personnelle absente du dossier fourni');
    // Le journal local garde le détail utile au réglage.
    expect(entree.statut === 'accepte' && entree.erreurs_premier_appel.join('\n')).toMatch(/appel 1 : valeur_non_ancree : .*7 777/);
  });

  it.each<[string, Reponse, string]>([
    ['JSON illisible', 'SECRET pas du JSON', 'json_invalide'],
    ['bloc de code', `\`\`\`json\n${VALIDE}\n\`\`\``, 'json_invalide'],
    ['contenu vide', '', 'json_invalide'],
    ['champ en trop', JSON.stringify({ corps: CORPS, points_a_verifier: [], objet: 'x' }), 'schema_invalide'],
    ['réponse tronquée', { contenu: VALIDE, complete: false, raisonArret: 'length' }, 'reponse_incomplete'],
    ['contrôle bloquant', BLOQUE, 'controle_brouillon'],
  ])('%s deux fois : rejet après 2 appels, sans trame de secours', async (_nom, reponse, motif) => {
    const { lancer, requetes } = simuler([reponse, reponse]);
    const { entree } = await lancer();
    expect(requetes).toHaveLength(2);
    expect(entree).toMatchObject({ statut: 'rejete', motif, appels: 2 });
    expect(entree).not.toHaveProperty('brouillon');
    expect(requetes[1]!.utilisateur).toContain('<erreurs_a_corriger>');
    expect(requetes[1]!.utilisateur).not.toContain('SECRET');
    expect(lireBrouillons(revueDir)).toEqual([entree]);
  });

  it('tronque la sortie brute à 2 000 caractères', async () => {
    const { entree } = await simuler(['x'.repeat(5000), 'y'.repeat(5000)]).lancer();
    expect(entree).toMatchObject({ statut: 'rejete', sortie_brute: 'y'.repeat(2000) });
  });

  it('classement sans suite : ni fournisseur, ni appel, ni coût', async () => {
    const { lancer, creerProvider } = simuler([]);
    const { entree } = await lancer('cas-26');
    expect(entree).toMatchObject({ statut: 'sans_objet', appels: 0, tokens_entree: 0, tokens_sortie: 0, cout_eur: 0 });
    expect(creerProvider).not.toHaveBeenCalled();
    expect(lireBrouillons(revueDir)).toEqual([entree]);
  });

  it('erreur transitoire : même requête après 1 s', async () => {
    const { lancer, requetes, pause } = simuler([transitoire(0.01), VALIDE]);
    const { entree } = await lancer();
    expect(entree).toMatchObject({ statut: 'accepte', appels: 2, erreurs_premier_appel: ['appel 1 : HTTP 503'] });
    expect(entree.cout_eur).toBeCloseTo(0.011);
    expect(requetes[1]).toEqual(requetes[0]);
    expect(pause.mock.calls).toEqual([[1000]]);
  });

  it('la relance réseau et la correction partagent les 2 appels', async () => {
    const reseauPuisBlocage = simuler([transitoire(), BLOQUE, VALIDE]);
    expect((await reseauPuisBlocage.lancer()).entree).toMatchObject({ statut: 'rejete', motif: 'controle_brouillon', appels: 2 });
    expect(reseauPuisBlocage.requetes).toHaveLength(2);

    const blocagePuisReseau = simuler([BLOQUE, transitoire(), VALIDE]);
    expect((await blocagePuisReseau.lancer()).entree).toMatchObject({ statut: 'rejete', motif: 'erreur_fournisseur', appels: 2, sortie_brute: '' });
    expect(blocagePuisReseau.requetes).toHaveLength(2);
    // Aucune attente inutile après le dernier appel.
    expect(blocagePuisReseau.pause).not.toHaveBeenCalled();
  });

  it('erreur définitive : rejet sans relance', async () => {
    const { lancer, requetes, pause } = simuler([new ErreurLlm('HTTP 401', { transitoire: false }), VALIDE]);
    expect((await lancer()).entree).toMatchObject({ statut: 'rejete', motif: 'erreur_fournisseur', appels: 1 });
    expect(requetes).toHaveLength(1);
    expect(pause).not.toHaveBeenCalled();
  });

  it('plafond de coût : vérifié avant chaque appel', async () => {
    const aucun = simuler([VALIDE], { budget: new Budget(0.005) });
    expect((await aucun.lancer()).entree).toMatchObject({ statut: 'rejete', motif: 'plafond_cout', appels: 0, cout_eur: 0 });
    expect(aucun.requetes).toHaveLength(0);

    const second = simuler([BLOQUE, VALIDE], { budget: new Budget(0.0105) });
    expect((await second.lancer()).entree).toMatchObject({ statut: 'rejete', motif: 'plafond_cout', appels: 1 });
    expect(second.requetes).toHaveLength(1);
  });

  it('maxAppels restreint le budget, sans jamais l’étendre', async () => {
    const un = simuler([BLOQUE, VALIDE], { maxAppels: 1 });
    expect((await un.lancer()).entree).toMatchObject({ statut: 'rejete', appels: 1 });
    const cinq = simuler([BLOQUE, BLOQUE, VALIDE], { maxAppels: 5 });
    expect((await cinq.lancer()).entree).toMatchObject({ statut: 'rejete', appels: 2 });
  });
});

describe('avec le fournisseur live', () => {
  it.each([
    ['erreur 503', async () => new Response('', { status: 503 })],
    ['échec réseau', async () => Promise.reject(new TypeError('fetch failed'))],
  ])('%s : 2 requêtes HTTP au maximum', async (_nom, repondre) => {
    const fetchSimule = vi.fn(repondre);
    vi.stubGlobal('fetch', fetchSimule);
    const provider = creerDeepSeek({ cleApi: 'factice', modele: 'deepseek-flash', raisonnement: 'none' });
    const { entree } = await simuler([], { creerProvider: () => provider }).lancer();
    expect(entree).toMatchObject({ statut: 'rejete', motif: 'erreur_fournisseur', appels: 2 });
    expect(fetchSimule).toHaveBeenCalledTimes(2);
  });
});

it('n’écrit que brouillons.jsonl dans le dossier du lot', async () => {
  await simuler([VALIDE]).lancer();
  expect(readdirSync(revueDir)).toEqual(['brouillons.jsonl']);
});
