import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { journaliserBrouillon, journaliserDecision, lireFichierDecisions, lireValidations, trouverBrouillon } from '../src/agent/journal.ts';
import { RACINE_PROJET } from '../src/config.ts';
import { assembler, redigerTrame } from '../src/redaction/trame.ts';
import type { EntreeBrouillon } from '../src/schemas/brouillon.ts';
import type { Decision } from '../src/schemas/decision.ts';
import type { EntreeAcceptee } from '../src/schemas/journal.ts';
import { appliquerValidation, ErreurControle, ErreurValidation } from '../src/validation/dispatchSimule.ts';
import type { Modifications, OptionsValidation, Revue, TexteSoumis } from '../src/validation/dispatchSimule.ts';
import { preparer, referentiel } from './brouillon-aide.ts';

const PASSAGE = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const AUTRE = '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60';
const DECISIONS = lireFichierDecisions(path.join(RACINE_PROJET, 'data/demo/decisions-v2.jsonl'));
const decisionDe = (casId: string) => DECISIONS.find((d) => d.cas_id === casId) as EntreeAcceptee;

let outputDir: string;
beforeEach(() => {
  outputDir = mkdtempSync(path.join(tmpdir(), 'sav-validation-'));
});
afterEach(() => rmSync(outputDir, { recursive: true, force: true }));

const trameDe = (casId: string, modifications: Partial<Decision> = {}): string =>
  redigerTrame(preparer(casId, modifications).dossier)!;
/** Distinct de la réponse type, pour ne pas confondre les deux origines. */
const corpsModele = (casId: string): string => `${trameDe(casId)}\n\nNous restons à votre écoute.`;

const identite = (casId: string) => ({
  execution_id: PASSAGE,
  decision_execution_id: decisionDe(casId).execution_id,
  cas_id: casId,
  debut: '2027-01-02T10:00:00.000Z',
  fin: '2027-01-02T10:00:01.000Z',
});
const appel = {
  latence_ms: 1, mode: 'mock' as const, prompt_version: 'brouillon-v1', modele: 'mock',
  tokens_entree: 0, tokens_sortie: 0, cout_eur: 0, appels: 1,
};
const accepte = (casId: string, corps = corpsModele(casId)): EntreeBrouillon => {
  const { ticket, faits } = preparer(casId);
  return {
    statut: 'accepte', ...identite(casId), ...appel,
    brouillon: assembler(ticket, faits.client, corps),
    points_a_verifier: [], avertissements: [], erreurs_premier_appel: [],
  };
};
const rejete = (casId: string): EntreeBrouillon => ({
  statut: 'rejete', ...identite(casId), ...appel,
  motif: 'controle_brouillon', erreurs: ['contact : interdit'], sortie_brute: '',
});
const sansObjet = (casId = 'cas-26'): EntreeBrouillon => ({
  statut: 'sans_objet', ...identite(casId), appels: 0, tokens_entree: 0, tokens_sortie: 0, cout_eur: 0,
});

const decider = (choix: 'APPROVED' | 'REJECTED', casId: string, options: OptionsValidation) => {
  if (!existsSync(path.join(outputDir, 'logs'))) journaliserDecision(outputDir, decisionDe(casId));
  return appliquerValidation(choix, preparer(casId).ticket, referentiel, outputDir, options);
};
const approuver = (entree: EntreeBrouillon, texte?: TexteSoumis, modifications?: Modifications, revue?: Revue) =>
  decider('APPROVED', entree.cas_id, { brouillon: { entree, texte }, modifications, revue });
const ficheEmail = (casId: string) => JSON.parse(readFileSync(path.join(outputDir, 'emails', `${casId}.json`), 'utf8'));
const derniere = () => lireValidations(outputDir).at(-1)!;
const rienEcrit = () => {
  expect(lireValidations(outputDir)).toEqual([]);
  for (const dossier of ['emails', 'logistique']) {
    const chemin = path.join(outputDir, dossier);
    expect(existsSync(chemin) ? readdirSync(chemin) : []).toEqual([]);
  }
};
const SANS_CRITERE: Revue = { eliminatoires: [] };

describe('approbation avec brouillon', () => {
  it('écrit le texte complet et trace un brouillon intact', () => {
    const entree = accepte('cas-01');
    approuver(entree, undefined, undefined, SANS_CRITERE);
    const { ticket, faits } = preparer('cas-01');
    expect(ficheEmail('cas-01').corps).toBe(assembler(ticket, faits.client, corpsModele('cas-01')).texte_complet);
    expect(derniere()).toMatchObject({
      reponse: { brouillon_execution_id: PASSAGE, etat_brouillon: 'valide', origine: 'modele', brouillon_modifie: false },
      qualification_revue: 'VALIDE_SANS_CORRECTION',
      eliminatoires: [],
    });
  });

  it('sans brouillon, ni texte ni trace', () => {
    decider('APPROVED', 'cas-01', {});
    expect(ficheEmail('cas-01')).not.toHaveProperty('corps');
    expect(derniere()).not.toHaveProperty('reponse');
  });

  it('constate la modification : une virgule compte, CRLF non', () => {
    const corps = corpsModele('cas-01');
    approuver(accepte('cas-01'), { origine: 'modele', corps: corps.replaceAll('\n', '\r\n') });
    expect(derniere()).toMatchObject({ reponse: { brouillon_modifie: false } });
    expect(ficheEmail('cas-01').corps).not.toContain('\r');

    rmSync(outputDir, { recursive: true });
    approuver(accepte('cas-01'), { origine: 'modele', corps: corps.replace('Nous restons', 'Nous, restons') });
    expect(derniere()).toMatchObject({ reponse: { origine: 'modele', brouillon_modifie: true } });
  });

  it('corrige une origine mal déclarée', () => {
    approuver(accepte('cas-01'), { origine: 'modele', corps: trameDe('cas-01') });
    expect(derniere()).toMatchObject({ reponse: { origine: 'trame', brouillon_modifie: false } });
    rmSync(outputDir, { recursive: true });
    approuver(accepte('cas-01'), { origine: 'trame', corps: corpsModele('cas-01') });
    expect(derniere()).toMatchObject({ reponse: { origine: 'modele', brouillon_modifie: false } });
  });

  it.each<[string, () => EntreeBrouillon]>([
    ['autre cas', () => ({ ...accepte('cas-01'), cas_id: 'cas-02' })],
    ['autre décision', () => ({ ...accepte('cas-01'), decision_execution_id: AUTRE })],
    ['sans objet pour une action qui appelle une réponse', () => sansObjet('cas-01')],
  ])('refuse un brouillon mal apparié : %s', (_nom, creer) => {
    expect(() => decider('APPROVED', 'cas-01', { brouillon: { entree: creer() } })).toThrow(ErreurValidation);
    rienEcrit();
  });
});

describe('péremption', () => {
  const inverse = !decisionDe('cas-01').decision.suggestion_logistique;
  it.each<[string, Modifications]>([
    ['catégorie', { categorie: 'LIVRAISON' }],
    ['action', { type_action: 'PRISE_EN_CHARGE_LIVRAISON' }],
    ['suggestion logistique', { suggestion_logistique: inverse }],
  ])('%s : refus sans texte, puis confirmation explicite', (_nom, modifications) => {
    const entree = accepte('cas-01');
    const identique: TexteSoumis = { origine: 'modele', corps: corpsModele('cas-01') };
    expect(() => approuver(entree, undefined, modifications)).toThrow('périmé');
    expect(() => approuver(entree, identique, modifications)).toThrow('confirmation explicite');
    // Déclarer une autre origine ne contourne pas la confirmation.
    expect(() => approuver(entree, { ...identique, origine: 'trame' }, modifications)).toThrow('confirmation explicite');
    rienEcrit();
    approuver(entree, { ...identique, confirme: true }, modifications, SANS_CRITERE);
    expect(derniere()).toMatchObject({
      reponse: { etat_brouillon: 'perime', origine: 'modele', brouillon_modifie: false },
      qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE',
    });
  });

  it.each<[string, Modifications]>([
    ['justification', { justification: 'Panne constatée par le client.' }],
    ['mécontentement', { niveau_mecontentement: 'eleve' }],
  ])('%s : le brouillon reste valide', (_nom, modifications) => {
    approuver(accepte('cas-01'), undefined, modifications, SANS_CRITERE);
    expect(derniere()).toMatchObject({
      decision_modifiee: modifications,
      reponse: { etat_brouillon: 'valide' },
      qualification_revue: 'VALIDE_SANS_CORRECTION',
    });
  });

  it('cas-11 reclassé : texte confirmé soumis au contrôle strict, réponse type acceptée', () => {
    const entree = accepte('cas-11');
    const modifications = { type_action: 'PROCEDURE_RETRACTATION' } as const;
    const confirme: TexteSoumis = { origine: 'modele', corps: corpsModele('cas-11'), confirme: true };
    expect(() => approuver(entree, confirme, modifications)).toThrow('coherence_action');
    rienEcrit();
    approuver(entree, { origine: 'trame', corps: trameDe('cas-11', modifications) }, modifications, SANS_CRITERE);
    expect(ficheEmail('cas-11').corps).toContain('À titre exceptionnel');
    expect(derniere()).toMatchObject({
      reponse: { etat_brouillon: 'perime', origine: 'trame', brouillon_modifie: false },
      qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE',
    });
  });
});

describe('contrôle avant écriture', () => {
  it.each([
    ['information_interne', 'Votre identifiant est CLI-001.'],
    ['autre_client', 'Écrivez à julien.lefevre@example.com.'],
    ['identifiant_non_ancre', 'Votre dossier est le SAV-2026-999.'],
    ['format', 'Merci de <compléter>.'],
    ['signature_double', 'Cordialement'],
  ])('bloque un texte humain : %s', (code, ajout) => {
    const texte: TexteSoumis = { origine: 'modele', corps: `${corpsModele('cas-01')}\n\n${ajout}` };
    const agir = () => approuver(accepte('cas-01'), texte);
    expect(agir).toThrow(ErreurControle);
    expect(agir).toThrow(code);
    rienEcrit();
  });

  it('bloque une double salutation et un texte vide', () => {
    const avec = (corps: string) => () => approuver(accepte('cas-01'), { origine: 'modele', corps });
    expect(avec(`Bonjour,\n\n${corpsModele('cas-01')}`)).toThrow('salutation_double');
    expect(avec('  ')).toThrow('format');
    rienEcrit();
  });

  it.each([
    ['valeur_non_ancree', 'Le montant est de 12,34 €.'],
    ['contact', 'Notre numéro est le 01 23 45 67 89.'],
  ])('avertit sans bloquer un texte humain, mais bloque le même du modèle : %s', (code, ajout) => {
    const corps = `${corpsModele('cas-01')} ${ajout}`;
    expect(() => approuver(accepte('cas-01', corps))).toThrow(code);
    rienEcrit();
    const { avertissements } = approuver(accepte('cas-01'), { origine: 'modele', corps });
    expect(avertissements.map((a) => a.code)).toContain(code);
    expect(ficheEmail('cas-01').corps).toContain(ajout);
  });
});

describe('brouillon rejeté ou sans objet', () => {
  it('reste REJETE quand l’humain approuve la réponse type', () => {
    const entree = rejete('cas-01');
    const texte: TexteSoumis = { origine: 'trame', corps: trameDe('cas-01') };
    expect(() => approuver(entree)).toThrow('rejeté par les contrôles');
    expect(() => approuver(entree, { ...texte, origine: 'modele' })).toThrow('aucun texte du modèle');
    const flatteuse: Revue = { ...SANS_CRITERE, qualification: 'VALIDE_AVEC_CORRECTION_MAJEURE' };
    expect(() => approuver(entree, texte, undefined, flatteuse)).toThrow(ErreurControle);
    rienEcrit();
    approuver(entree, texte, undefined, SANS_CRITERE);
    expect(derniere()).toMatchObject({ statut: 'APPROVED', reponse: { etat_brouillon: 'rejete' }, qualification_revue: 'REJETE' });
  });

  it('reclassement sans suite : fiche sans corps, correction majeure', () => {
    const modifications = { categorie: 'A_QUALIFIER', type_action: 'CLASSEMENT_SANS_SUITE', suggestion_logistique: false } as const;
    const entree = accepte('cas-01');
    expect(() => approuver(entree, { origine: 'modele', corps: corpsModele('cas-01') }, modifications)).toThrow('aucune réponse attendue');
    rienEcrit();
    approuver(entree, undefined, modifications, SANS_CRITERE);
    expect(ficheEmail('cas-01')).not.toHaveProperty('corps');
    const validation = derniere();
    expect(validation).toMatchObject({ qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE' });
    expect(validation.reponse).toEqual({ brouillon_execution_id: PASSAGE, etat_brouillon: 'perime' });
  });

  it('cas-26 : approbation sans corps ni qualification', () => {
    expect(() => approuver(sansObjet(), undefined, undefined, { eliminatoires: [], qualification: 'REJETE' })).toThrow('aucune qualification');
    rienEcrit();
    approuver(sansObjet(), undefined, undefined, SANS_CRITERE);
    expect(ficheEmail('cas-26')).not.toHaveProperty('corps');
    expect(derniere().reponse).toEqual({ brouillon_execution_id: PASSAGE, etat_brouillon: 'sans_objet' });
    expect(derniere()).not.toHaveProperty('qualification_revue');
  });

  it('cas-26 reclassé : un texte devient nécessaire, toujours sans qualification', () => {
    const modifications = { type_action: 'REPONSE_INFORMATION' } as const;
    expect(() => approuver(sansObjet(), undefined, modifications)).toThrow('fournir un texte');
    approuver(sansObjet(), { origine: 'trame', corps: trameDe('cas-26', modifications) }, modifications, SANS_CRITERE);
    expect(ficheEmail('cas-26').corps).toContain('Bonjour');
    expect(derniere()).toMatchObject({ reponse: { etat_brouillon: 'sans_objet', origine: 'trame' } });
  });
});

describe('refus et revue', () => {
  const refuser = (entree: EntreeBrouillon, revue?: Revue) =>
    decider('REJECTED', entree.cas_id, { brouillon: { entree }, revue });

  it('trace le brouillon refusé sans écrire de fiche', () => {
    refuser(accepte('cas-01'), { eliminatoires: ['fuite'], cause_rejet: 'brouillon' });
    expect(derniere()).toMatchObject({ qualification_revue: 'REJETE', eliminatoires: ['fuite'], cause_rejet: 'brouillon' });
    expect(derniere().reponse).toEqual({ brouillon_execution_id: PASSAGE, etat_brouillon: 'valide' });
    expect(existsSync(path.join(outputDir, 'emails'))).toBe(false);
  });

  it('exige la cause en revue, et refuse un texte ou une revue sans brouillon', () => {
    expect(() => refuser(accepte('cas-01'), SANS_CRITERE)).toThrow('cause_rejet');
    const texte: TexteSoumis = { origine: 'modele', corps: 'x' };
    expect(() => decider('REJECTED', 'cas-01', { brouillon: { entree: accepte('cas-01'), texte } })).toThrow('réservé à une approbation');
    expect(() => decider('APPROVED', 'cas-01', { revue: SANS_CRITERE })).toThrow('revue sans brouillon');
    rienEcrit();
  });

  it('cas-26 refusé : cause « decision » sans qualification', () => {
    refuser(sansObjet(), { eliminatoires: [], cause_rejet: 'decision' });
    expect(derniere()).toMatchObject({ statut: 'REJECTED', cause_rejet: 'decision' });
    expect(derniere()).not.toHaveProperty('qualification_revue');
  });

  it('exige le choix mineure ou majeure, et refuse une déclaration flatteuse', () => {
    const entree = accepte('cas-01');
    const texte: TexteSoumis = { origine: 'modele', corps: `${corpsModele('cas-01')} Merci.` };
    expect(() => approuver(entree, texte, undefined, SANS_CRITERE)).toThrow('qualification attendue');
    expect(() => approuver(entree, texte, undefined, { ...SANS_CRITERE, qualification: 'VALIDE_SANS_CORRECTION' })).toThrow(ErreurControle);
    expect(() => approuver(entree, undefined, undefined, { eliminatoires: ['invention'] })).toThrow(ErreurControle);
    rienEcrit();
    approuver(entree, texte, undefined, { ...SANS_CRITERE, qualification: 'VALIDE_AVEC_CORRECTION_MINEURE' });
    expect(derniere()).toMatchObject({ qualification_revue: 'VALIDE_AVEC_CORRECTION_MINEURE' });
  });
});

it('trouverBrouillon : le dernier passage de la même décision', () => {
  const revueDir = path.join(outputDir, 'revue');
  const decision = decisionDe('cas-01');
  expect(trouverBrouillon(revueDir, decision)).toBeUndefined();
  journaliserBrouillon(revueDir, accepte('cas-01'));
  journaliserBrouillon(revueDir, { ...accepte('cas-01'), execution_id: AUTRE });
  journaliserBrouillon(revueDir, { ...accepte('cas-01'), decision_execution_id: PASSAGE });
  journaliserBrouillon(revueDir, accepte('cas-05'));
  expect(trouverBrouillon(revueDir, decision)?.execution_id).toBe(AUTRE);
});

it('src/validation/ et src/schemas/ n’atteignent jamais src/llm/', () => {
  const aVoir = ['src/validation', 'src/schemas'].flatMap((dossier) =>
    readdirSync(path.join(RACINE_PROJET, dossier)).map((nom) => path.join(RACINE_PROJET, dossier, nom)),
  );
  const vus = new Set<string>();
  for (let fichier = aVoir.pop(); fichier !== undefined; fichier = aVoir.pop()) {
    if (vus.has(fichier)) continue;
    vus.add(fichier);
    for (const [, cible] of readFileSync(fichier, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      aVoir.push(path.resolve(path.dirname(fichier), cible!));
    }
  }
  const atteints = [...vus].map((f) => path.relative(RACINE_PROJET, f));
  expect(atteints).toContain('src/redaction/controler.ts');
  expect(atteints.filter((f) => f.startsWith('src/llm'))).toEqual([]);
});
