import { describe, expect, it } from 'vitest';
import { ValidationSchema } from '../src/schemas/journal.ts';

const ID = '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60';
const refus = { statut: 'REJECTED', horodatage: '2027-01-02T10:00:00.000Z', cas_id: 'cas-01', execution_id: ID };
const accord = { ...refus, statut: 'APPROVED', fichiers: ['emails/cas-01.json'] };
const decision = {
  categorie: 'DEMANDE_INFO',
  niveau_mecontentement: 'faible',
  infos_manquantes: false,
  champs_manquants: [],
  type_action: 'REPONSE_INFORMATION',
  suggestion_logistique: false,
  justification: 'Simple question.',
};
const classement = { ...decision, categorie: 'A_QUALIFIER', type_action: 'CLASSEMENT_SANS_SUITE' };

const etat = (etat_brouillon: string, texte: object = {}) => ({
  reponse: { brouillon_execution_id: ID, etat_brouillon, ...texte },
});
const intact = { origine: 'modele', brouillon_modifie: false };
const modifie = { origine: 'modele', brouillon_modifie: true };
const trame = { origine: 'trame', brouillon_modifie: false };
const revue = (qualification_revue: string, ...eliminatoires: string[]) => ({ qualification_revue, eliminatoires });
const SANS = 'VALIDE_SANS_CORRECTION';
const MINEURE = 'VALIDE_AVEC_CORRECTION_MINEURE';
const MAJEURE = 'VALIDE_AVEC_CORRECTION_MAJEURE';
const cause = (cause_rejet: string) => ({ cause_rejet });
const perime = { decision_modifiee: decision };

describe('ValidationSchema : revue de brouillon', () => {
  it.each<[string, object]>([
    ['anciens journaux, approbation', accord],
    ['anciens journaux, décision modifiée', { ...accord, decision_modifiee: decision }],
    ['anciens journaux, refus', refus],
    ['hors revue, sans qualification', { ...accord, ...etat('valide', intact) }],
    ['intact', { ...accord, ...etat('valide', intact), ...revue(SANS) }],
    ['intact, justification modifiée', { ...accord, ...perime, ...etat('valide', intact), ...revue(SANS) }],
    ['corrigé, mineure', { ...accord, ...etat('valide', modifie), ...revue(MINEURE) }],
    ['corrigé, majeure avec éliminatoire', { ...accord, ...etat('valide', modifie), ...revue(MAJEURE, 'fuite') }],
    ['trame, majeure', { ...accord, ...etat('valide', trame), ...revue(MAJEURE) }],
    ['trame, rejeté', { ...accord, ...etat('valide', trame), ...revue('REJETE', 'invention') }],
    ['périmé', { ...accord, ...perime, ...etat('perime', trame), ...revue(MAJEURE) }],
    ['périmé, classement sans suite', { ...accord, decision_modifiee: classement, ...etat('perime'), ...revue(MAJEURE) }],
    ['bloqué, trame approuvée', { ...accord, ...etat('rejete', trame), ...revue('REJETE') }],
    ['bloqué, classement sans suite', { ...accord, decision_modifiee: classement, ...etat('rejete'), ...revue('REJETE') }],
    ['sans objet, approuvé', { ...accord, ...etat('sans_objet') }],
    ['sans objet, reclassé', { ...accord, ...perime, ...etat('sans_objet', trame) }],
    ['sans objet, refusé', { ...refus, ...etat('sans_objet'), ...cause('decision') }],
    ['refus en revue', { ...refus, ...etat('valide'), ...revue('REJETE', 'fuite', 'invention'), ...cause('brouillon') }],
    ['refus hors revue', { ...refus, ...etat('valide') }],
  ])('accepte : %s', (_nom, entree) => {
    expect(ValidationSchema.parse(entree)).toEqual(entree);
  });

  it.each<[string, object]>([
    ['sans correction, texte modifié', { ...accord, ...etat('valide', modifie), ...revue(SANS) }],
    ['sans correction, trame', { ...accord, ...etat('valide', trame), ...revue(SANS) }],
    ['sans correction, décision changée de sens', { ...accord, ...perime, ...etat('perime', intact), ...revue(SANS) }],
    ['sans correction, éliminatoire', { ...accord, ...etat('valide', intact), ...revue(SANS, 'fuite') }],
    ['sans correction, brouillon bloqué', { ...accord, ...etat('rejete', trame), ...revue(SANS) }],
    ['sans correction, refus', { ...refus, ...etat('valide'), ...revue(SANS), ...cause('brouillon') }],
    ['mineure, éliminatoire', { ...accord, ...etat('valide', modifie), ...revue(MINEURE, 'invention') }],
    ['mineure, trame', { ...accord, ...etat('valide', trame), ...revue(MINEURE) }],
    ['mineure, périmé', { ...accord, ...perime, ...etat('perime', modifie), ...revue(MINEURE) }],
    ['majeure, texte intact', { ...accord, ...etat('valide', intact), ...revue(MAJEURE) }],
    ['éliminatoire approuvé tel quel', { ...accord, ...perime, ...etat('perime', intact), ...revue(MAJEURE, 'fuite') }],
    ['bloqué mais requalifié', { ...accord, ...etat('rejete', trame), ...revue(MAJEURE) }],
    ['bloqué avec éliminatoire', { ...accord, ...etat('rejete', trame), ...revue('REJETE', 'fuite') }],
    ['bloqué, texte du modèle', { ...accord, ...etat('rejete', intact) }],
    ['périmé sans décision modifiée', { ...accord, ...etat('perime', trame) }],
    ['périmé, autre action, sans texte', { ...accord, ...perime, ...etat('perime') }],
    ['classement sans suite avec texte', { ...accord, decision_modifiee: classement, ...etat('perime', trame) }],
    ['classement sans suite, brouillon dit valide', { ...accord, decision_modifiee: classement, ...etat('valide') }],
    ['valide sans texte', { ...accord, ...etat('valide') }],
    ['origine seule', { ...accord, ...etat('valide', { origine: 'modele' }) }],
    ['sans objet avec texte', { ...accord, ...etat('sans_objet', trame) }],
    ['sans objet, reclassé sans texte', { ...accord, ...perime, ...etat('sans_objet') }],
    ['sans objet, qualifié', { ...accord, ...etat('sans_objet'), ...revue('REJETE') }],
    ['sans objet, refusé et qualifié', { ...refus, ...etat('sans_objet'), ...revue('REJETE'), ...cause('decision') }],
    ['sans objet, brouillon en cause', { ...refus, ...etat('sans_objet'), ...cause('brouillon') }],
    ['refus avec texte', { ...refus, ...etat('valide', intact) }],
    ['refus périmé', { ...refus, ...etat('perime') }],
    ['refus qualifié sans cause', { ...refus, ...etat('valide'), ...revue('REJETE') }],
    ['cause sans qualification', { ...refus, ...etat('valide'), ...cause('decision') }],
    ['cause sur une approbation REJETE', { ...accord, ...etat('rejete', trame), ...revue('REJETE'), ...cause('brouillon') }],
    ['qualification sans réponse', { ...accord, ...revue(SANS) }],
    ['cause sans réponse', { ...refus, ...cause('decision') }],
    ['qualification sans éliminatoires', { ...accord, ...etat('valide', intact), qualification_revue: SANS }],
    ['éliminatoires sans qualification', { ...accord, ...etat('valide', intact), eliminatoires: [] }],
    ['éliminatoire en double', { ...accord, ...etat('valide', modifie), ...revue(MAJEURE, 'fuite', 'fuite') }],
    ['éliminatoire inconnu', { ...accord, ...etat('valide', modifie), ...revue(MAJEURE, 'envoi') }],
  ])('refuse : %s', (_nom, entree) => {
    expect(ValidationSchema.safeParse(entree).success).toBe(false);
  });
});
