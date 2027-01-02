import { describe, expect, it } from 'vitest';
import {
  BrouillonSchema,
  EntreeBrouillonSchema,
  ResultatControleSchema,
  SortieBrouillonSchema,
} from '../src/schemas/brouillon.ts';

const brouillon = { destinataire: 'a@example.com', objet: 'Re: Panne', corps: 'Corps.', texte_complet: 'Bonjour,\n\nCorps.' };
const identite = {
  execution_id: '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60',
  decision_execution_id: '421788a1-1db1-4b52-8367-8f52e88217e2',
  cas_id: 'cas-01',
  debut: '2027-01-02T10:00:00.000Z',
  fin: '2027-01-02T10:00:01.000Z',
};
const appel = {
  latence_ms: 1000,
  mode: 'mock',
  prompt_version: 'brouillon-v1',
  modele: 'mock',
  tokens_entree: 0,
  tokens_sortie: 0,
  cout_eur: 0,
};
const accepte = {
  statut: 'accepte',
  ...identite,
  ...appel,
  appels: 1,
  brouillon,
  points_a_verifier: [],
  avertissements: [{ code: 'forme_a_relire', message: 'à relire' }],
  erreurs_premier_appel: [],
};
const rejete = {
  statut: 'rejete',
  ...identite,
  ...appel,
  appels: 2,
  motif: 'controle_brouillon',
  erreurs: ['montant absent'],
  sortie_brute: '{}',
};
const sansObjet = { statut: 'sans_objet', ...identite, appels: 0, tokens_entree: 0, tokens_sortie: 0, cout_eur: 0 };

describe('sortie du modèle', () => {
  it('garde le corps au caractère près', () => {
    const corps = '  Corps avec espaces. \n';
    expect(SortieBrouillonSchema.parse({ corps, points_a_verifier: [] }).corps).toBe(corps);
  });

  it.each([
    { corps: ' ', points_a_verifier: [] },
    { corps: 'Corps.' },
    { corps: 'Corps.', points_a_verifier: [''] },
    { corps: 'Corps.', points_a_verifier: [], objet: 'ajouté' },
    { corps: 'Corps.', points_a_verifier: Array(11).fill('point') },
  ])('refuse %j', (sortie) => expect(SortieBrouillonSchema.safeParse(sortie).success).toBe(false));
});

describe('brouillon assemblé', () => {
  it('accepte un brouillon complet', () => expect(BrouillonSchema.parse(brouillon)).toEqual(brouillon));

  it.each([
    { objet: 'Re: Panne\nCc: x@example.com' },
    { objet: 'Re: Panne\r' },
    { destinataire: 'a@example.com\n' },
    { destinataire: 'inconnu' },
    { texte_complet: 'Bonjour,' },
  ])('refuse %j', (champs) => expect(BrouillonSchema.safeParse({ ...brouillon, ...champs }).success).toBe(false));
});

describe('journal et contrôle', () => {
  it.each([accepte, rejete, sansObjet])('accepte une entrée $statut', (entree) => {
    expect(EntreeBrouillonSchema.parse(entree)).toEqual(entree);
  });

  it.each([
    ['3 appels', { ...accepte, appels: 3 }],
    ['accepté sans appel', { ...accepte, appels: 0 }],
    ['rejet sans erreur', { ...rejete, erreurs: [] }],
    ['motif inconnu', { ...rejete, motif: 'autre' }],
    ['sans objet facturé', { ...sansObjet, cout_eur: 0.01 }],
    ['sans objet avec brouillon', { ...sansObjet, brouillon }],
  ])('refuse : %s', (_nom, entree) => expect(EntreeBrouillonSchema.safeParse(entree).success).toBe(false));

  it('refuse un code de contrôle inconnu', () => {
    const resultat = { erreurs: [{ code: 'autre', message: 'x' }], avertissements: [] };
    expect(ResultatControleSchema.safeParse(resultat).success).toBe(false);
  });
});
