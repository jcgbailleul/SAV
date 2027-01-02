import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lireValidations } from '../src/agent/journal.ts';
import { CHEMINS_DEMO, initialiserDemo } from '../src/demo/etat.ts';
import { initialiserRevue, selectionnerPassage } from '../src/demo/revue.ts';
import { demarrerServeur } from '../src/demo/serveur.ts';
import type { ServeurDemo } from '../src/demo/serveur.ts';
import { LOTS } from '../src/redaction/lots.ts';
import { CAS } from './brouillon-aide.ts';
import { corpsModele, creerPassage, ecrireBrouillons, PASSAGE, SECRET, trameDe } from './revue-aide.ts';

let racine: string;
let sortieDir: string;
let serveur: ServeurDemo;
beforeEach(() => {
  racine = mkdtempSync(path.join(tmpdir(), 'sav-revue-serveur-'));
});
afterEach(async () => {
  await serveur.fermer();
  rmSync(racine, { recursive: true, force: true });
});

const creerPassageComplet = () => creerPassage(CAS, { rejetes: ['cas-02'] });

async function ouvrirDemo(): Promise<void> {
  const fichier = path.join(racine, 'brouillons-v1.jsonl');
  ecrireBrouillons(fichier, creerPassageComplet());
  sortieDir = path.join(racine, 'output/demo');
  initialiserDemo({ ...CHEMINS_DEMO, sortieDir });
  serveur = await demarrerServeur({ port: 0, outputDir: sortieDir, brouillons: { fichier, executionId: PASSAGE } });
}
async function ouvrirRevue(): Promise<void> {
  const lotDir = path.join(racine, 'output/revue/initial');
  ecrireBrouillons(path.join(lotDir, 'brouillons.jsonl'), creerPassageComplet());
  const passage = selectionnerPassage(LOTS.initial, lotDir);
  const { chemins, brouillons } = initialiserRevue(LOTS.initial, lotDir, passage, CHEMINS_DEMO.referentielDir);
  sortieDir = chemins.sortieDir;
  serveur = await demarrerServeur({ port: 0, outputDir: sortieDir, brouillons, revue: { lot: 'initial', mode: 'live' } });
}

const poster = async (chemin: string, corps: object = {}) => {
  const reponse = await fetch(`${serveur.url}${chemin}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: serveur.url },
    body: JSON.stringify(corps),
  });
  return { statut: reponse.status, json: (await reponse.json()) as any };
};
const agir = (casId: string, action: string, corps?: object) => poster(`/api/cas/${casId}/${action}`, corps);
const lireEtat = async () => (await fetch(`${serveur.url}/api/etat`)).json() as Promise<any>;
const lireDossier = async (id: string) => (await lireEtat()).dossiers.find((d: any) => d.ticket.id === id);
const ficheEmail = (id: string) => JSON.parse(readFileSync(path.join(sortieDir, 'emails', `${id}.json`), 'utf8'));
const rienEcrit = () => {
  expect(lireValidations(sortieDir)).toEqual([]);
  expect(existsSync(path.join(sortieDir, 'emails'))).toBe(false);
};
const modele = (corps: string, confirme?: boolean) => ({ origine: 'modele', corps, ...(confirme ? { confirme } : {}) });
const RETRACTATION = { type_action: 'PROCEDURE_RETRACTATION' } as const;
const SANS_SUITE = { type_action: 'CLASSEMENT_SANS_SUITE', suggestion_logistique: false } as const;

describe('démo avec brouillons', () => {
  beforeEach(ouvrirDemo);

  it('expose chaque brouillon prêt à afficher', async () => {
    expect((await lireEtat()).revue).toBeNull();
    expect((await lireDossier('cas-01')).brouillon).toEqual({
      statut: 'accepte',
      execution_id: PASSAGE,
      entete: {
        destinataire: expect.stringContaining('@'),
        objet: expect.stringMatching(/^Re: /),
        salutation: expect.stringMatching(/^Bonjour .+,$/),
        signature: "Cordialement,\nL'équipe SAV",
      },
      corps: corpsModele('cas-01'),
      points_a_verifier: ['Vérifier cas-01'],
      avertissements: [],
      rejet: null,
      trame: trameDe('cas-01'),
    });
    expect((await lireDossier('cas-26')).brouillon).toMatchObject({ statut: 'sans_objet', corps: null, trame: null });
  });

  it('n’expose ni la sortie brute d’un rejet, ni les extraits cités dans ses erreurs', async () => {
    expect((await lireDossier('cas-02')).brouillon).toMatchObject({
      statut: 'rejete',
      corps: null,
      rejet: { motif: 'Texte bloqué par les contrôles', controles: ['Coordonnées'] },
      trame: trameDe('cas-02'),
    });
    const reponses = [
      await lireEtat(),
      await agir('cas-02', 'controler'),
      await agir('cas-02', 'approuver'),
      await agir('cas-02', 'rejeter', { motif: 'Non' }),
    ];
    expect(JSON.stringify(reponses)).not.toMatch(new RegExp(`${SECRET}|sortie_brute`));
  });

  it('approuve le brouillon intact sans aucun champ de revue', async () => {
    const { statut, json } = await agir('cas-01', 'approuver');
    expect(statut).toBe(200);
    expect(json.validation.reponse).toEqual({
      brouillon_execution_id: PASSAGE, etat_brouillon: 'valide', origine: 'modele', brouillon_modifie: false,
    });
    expect(json.validation).not.toHaveProperty('qualification_revue');
    expect(json.dossier.fiches.email.corps).toContain(corpsModele('cas-01'));
  });

  it('approuve un texte modifié sans toucher à la décision', async () => {
    const corps = corpsModele('cas-01').replace('à votre écoute', 'à votre disposition');
    const controle = await agir('cas-01', 'controler', { texte: modele(corps) });
    expect(controle.json).toMatchObject({ valide: true, reponse: { etat: 'valide', erreurs: [] } });
    const { statut, json } = await agir('cas-01', 'approuver', { texte: modele(corps) });
    expect(statut).toBe(200);
    expect(json.validation).not.toHaveProperty('decision_modifiee');
    expect(json.validation.reponse).toMatchObject({ origine: 'modele', brouillon_modifie: true });
    expect(ficheEmail('cas-01').corps).toContain('à votre disposition');
  });

  it('cas-11 reclassé : péremption signalée, 422 sans confirmation, réponse type acceptée', async () => {
    const trame = trameDe('cas-11', RETRACTATION);
    const sansTexte = (await agir('cas-11', 'controler', { modifications: RETRACTATION })).json;
    expect(sansTexte).toMatchObject({
      valide: false,
      erreurs: [],
      reponse: { etat: 'perime', trame, qualifications: ['VALIDE_AVEC_CORRECTION_MAJEURE'] },
    });
    expect(sansTexte.reponse.erreurs).toEqual([expect.stringContaining('périmé')]);

    const identique = { modifications: RETRACTATION, texte: modele(corpsModele('cas-11')) };
    for (const corps of [{ modifications: RETRACTATION }, identique]) {
      const { statut, json } = await agir('cas-11', 'approuver', corps);
      expect(statut).toBe(422);
      expect(json.erreurs[0]).toMatch(/^brouillon périmé/);
    }
    // Même confirmé, un texte contraire à la nouvelle décision reste bloqué.
    const confirme = await agir('cas-11', 'approuver', {
      modifications: RETRACTATION,
      texte: modele(corpsModele('cas-11'), true),
    });
    expect(confirme.statut).toBe(422);
    expect(confirme.json.erreurs.join()).toContain('Cohérence avec l’action');
    rienEcrit();

    const accord = { modifications: RETRACTATION, texte: { origine: 'trame', corps: trame } };
    const controle = await agir('cas-11', 'controler', accord);
    expect(controle.json).toMatchObject({ valide: true, reponse: { etat: 'perime', erreurs: [] } });
    expect((await agir('cas-11', 'approuver', accord)).statut).toBe(200);
    expect(ficheEmail('cas-11').corps).toContain('À titre exceptionnel');
  });

  it.each([
    ['fuite', `Votre identifiant est CLI-001. ${'x'.repeat(80)}`, 'Information interne'],
    ['autre client', `Écrivez à julien.lefevre@example.com. ${'x'.repeat(80)}`, 'Autre client'],
    ['texte vide', ' ', 'Format'],
  ])('refuse en 422 un texte bloqué : %s', async (_nom, corps, libelle) => {
    const { json } = await agir('cas-01', 'controler', { texte: modele(corps) });
    expect(json.valide).toBe(false);
    expect(json.reponse.erreurs.join()).toContain(libelle);
    const refus = await agir('cas-01', 'approuver', { texte: modele(corps) });
    expect(refus.statut).toBe(422);
    expect(refus.json.erreurs).toEqual(json.reponse.erreurs);
    rienEcrit();
  });

  it('refuse un texte mal formé et tout champ de revue', async () => {
    for (const texte of [{}, { origine: 'autre', corps: 'a' }, { ...modele('a'), inconnu: 1 }]) {
      expect((await agir('cas-01', 'approuver', { texte })).statut).toBe(422);
      expect((await agir('cas-01', 'controler', { texte })).json.valide).toBe(false);
    }
    expect((await agir('cas-01', 'approuver', { texte: 'a' })).statut).toBe(400);
    for (const champ of [{ qualification_revue: 'REJETE' }, { eliminatoires: [] }, { cause_rejet: 'decision' }]) {
      expect((await agir('cas-01', 'rejeter', { motif: 'Non', ...champ })).statut).toBe(400);
      expect((await agir('cas-01', 'approuver', champ)).statut).toBe(400);
    }
    rienEcrit();
  });

  it('permet toujours la réinitialisation, sans toucher aux brouillons', async () => {
    await agir('cas-01', 'approuver');
    const { statut, json } = await poster('/api/demo/reinitialiser');
    expect(statut).toBe(200);
    expect(json.journal).toEqual([]);
    expect(json.dossiers[0].brouillon.corps).toBe(corpsModele('cas-01'));
  });
});

describe('démo sans brouillon', () => {
  it('ne présente aucun brouillon et refuse un texte', async () => {
    sortieDir = path.join(racine, 'output/demo');
    initialiserDemo({ ...CHEMINS_DEMO, sortieDir });
    serveur = await demarrerServeur({ port: 0, outputDir: sortieDir });
    expect((await lireEtat()).dossiers.every((d: any) => d.brouillon === null)).toBe(true);
    expect((await agir('cas-01', 'controler', { texte: modele('a') })).json).toMatchObject({ valide: false });
    expect((await agir('cas-01', 'approuver', { texte: modele('a') })).statut).toBe(422);
    rienEcrit();
    const sansPassage = demarrerServeur({ port: 0, outputDir: sortieDir, revue: { lot: 'initial', mode: 'live' } });
    await expect(sansPassage).rejects.toThrow('passage');
  });
});

describe('mode revue', () => {
  beforeEach(ouvrirRevue);
  const VIDE = { eliminatoires: [] };
  const corrige = () => modele(`${corpsModele('cas-01')} Merci.`);

  it('annonce le lot, le passage et le mode', async () => {
    expect((await lireEtat()).revue).toEqual({ lot: 'initial', mode: 'live', execution_id: PASSAGE });
  });

  it('refuse la réinitialisation en 403, sans rien effacer', async () => {
    await agir('cas-01', 'approuver', VIDE);
    expect((await poster('/api/demo/reinitialiser')).statut).toBe(403);
    expect(lireValidations(sortieDir)).toHaveLength(1);
    expect(existsSync(path.join(sortieDir, 'emails/cas-01.json'))).toBe(true);
  });

  it('exige les champs de revue, puis constate « sans correction »', async () => {
    const sans = await agir('cas-01', 'approuver');
    expect(sans).toEqual({ statut: 422, json: { erreurs: ['Critères éliminatoires : obligatoire'] } });
    rienEcrit();
    const { statut, json } = await agir('cas-01', 'approuver', { ...VIDE, qualification_revue: 'VALIDE_SANS_CORRECTION' });
    expect(statut).toBe(200);
    expect(json.validation).toMatchObject({ qualification_revue: 'VALIDE_SANS_CORRECTION', eliminatoires: [] });
  });

  it.each(['VALIDE_AVEC_CORRECTION_MINEURE', 'VALIDE_AVEC_CORRECTION_MAJEURE'])(
    'accepte %s pour un texte modifié',
    async (qualification_revue) => {
      const { json: controle } = await agir('cas-01', 'controler', { texte: corrige() });
      expect(controle.reponse.qualifications).toEqual(['VALIDE_AVEC_CORRECTION_MINEURE', 'VALIDE_AVEC_CORRECTION_MAJEURE']);
      const { json } = await agir('cas-01', 'approuver', { texte: corrige(), ...VIDE, qualification_revue });
      expect(json.validation.qualification_revue).toBe(qualification_revue);
    },
  );

  it.each([
    ['qualification absente', {}],
    ['« sans correction » sur un texte modifié', { qualification_revue: 'VALIDE_SANS_CORRECTION' }],
    ['rejet sur un texte corrigé', { qualification_revue: 'REJETE' }],
    ['valeur inconnue', { qualification_revue: 'PARFAIT' }],
    ['éliminatoire avec une correction mineure', { qualification_revue: 'VALIDE_AVEC_CORRECTION_MINEURE', eliminatoires: ['fuite'] }],
    ['éliminatoire inconnu', { qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE', eliminatoires: ['autre'] }],
    ['éliminatoire en double', { qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE', eliminatoires: ['fuite', 'fuite'] }],
  ])('refuse en 422 : %s', async (_nom, champs) => {
    const { statut, json } = await agir('cas-01', 'approuver', { texte: corrige(), ...VIDE, ...champs });
    expect(statut).toBe(422);
    expect(json.erreurs.length).toBeGreaterThan(0);
    for (const erreur of json.erreurs) expect(erreur).not.toMatch(/^[a-z]+_[a-z]+ :/);
    rienEcrit();
  });

  it('refuse un éliminatoire sur un texte approuvé sans changement', async () => {
    expect((await agir('cas-01', 'approuver', { eliminatoires: ['invention'] })).statut).toBe(422);
    rienEcrit();
  });

  it('trace un éliminatoire corrigé en correction majeure', async () => {
    const { json } = await agir('cas-01', 'approuver', {
      texte: corrige(), qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE', eliminatoires: ['invention'],
    });
    expect(json.validation.eliminatoires).toEqual(['invention']);
  });

  it('laisse choisir majeure ou rejeté quand la réponse type remplace un brouillon valide', async () => {
    const texte = { origine: 'trame', corps: trameDe('cas-01') };
    const { json } = await agir('cas-01', 'controler', { texte });
    expect(json.reponse.qualifications).toEqual(['VALIDE_AVEC_CORRECTION_MAJEURE', 'REJETE']);
    expect((await agir('cas-01', 'approuver', { texte, ...VIDE, qualification_revue: 'REJETE' })).statut).toBe(200);
  });

  it('impose la correction majeure après un reclassement', async () => {
    const texte = { origine: 'trame', corps: trameDe('cas-11', RETRACTATION) };
    const corps = { modifications: RETRACTATION, texte, ...VIDE };
    const mineure = { ...corps, qualification_revue: 'VALIDE_AVEC_CORRECTION_MINEURE' };
    expect((await agir('cas-11', 'approuver', mineure)).statut).toBe(422);
    const { json } = await agir('cas-11', 'approuver', corps);
    expect(json.validation).toMatchObject({
      qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE',
      reponse: { etat_brouillon: 'perime' },
    });
  });

  it.each([
    ['cas-01', 'VALIDE_AVEC_CORRECTION_MAJEURE', 'perime'],
    ['cas-02', 'REJETE', 'rejete'],
  ])('classement sans suite de %s : aucun texte, %s imposé', async (casId, qualification, etat) => {
    const modifications = SANS_SUITE;
    const { json: controle } = await agir(casId, 'controler', { modifications });
    expect(controle.reponse).toMatchObject({ trame: null, erreurs: [], qualifications: [qualification] });
    expect((await agir(casId, 'approuver', { modifications, texte: modele('a'), ...VIDE })).statut).toBe(422);
    rienEcrit();
    const { statut, json } = await agir(casId, 'approuver', { modifications, ...VIDE, qualification_revue: qualification });
    expect(statut).toBe(200);
    expect(json.validation).toMatchObject({ qualification_revue: qualification, reponse: { etat_brouillon: etat } });
    expect(json.validation.reponse).not.toHaveProperty('origine');
    expect(ficheEmail(casId)).not.toHaveProperty('corps');
  });

  it('brouillon rejeté : réponse type approuvée, mais toujours REJETE et sans éliminatoire', async () => {
    expect((await agir('cas-02', 'approuver', VIDE)).statut).toBe(422);
    const texte = { origine: 'trame', corps: trameDe('cas-02') };
    expect((await agir('cas-02', 'approuver', { texte, eliminatoires: ['fuite'] })).statut).toBe(422);
    const majeure = { texte, ...VIDE, qualification_revue: 'VALIDE_AVEC_CORRECTION_MAJEURE' };
    expect((await agir('cas-02', 'approuver', majeure)).statut).toBe(422);
    rienEcrit();
    expect((await agir('cas-02', 'approuver', { texte, ...VIDE })).json.validation.qualification_revue).toBe('REJETE');
  });

  it('refus : motif et cause obligatoires, REJETE imposé', async () => {
    expect((await agir('cas-05', 'rejeter', { motif: 'Ton', ...VIDE })).statut).toBe(422);
    expect((await agir('cas-05', 'rejeter', { motif: 'Ton', ...VIDE, cause_rejet: 'autre' })).statut).toBe(422);
    expect((await agir('cas-05', 'rejeter', { ...VIDE, cause_rejet: 'brouillon' })).statut).toBe(422);
    rienEcrit();
    const { json } = await agir('cas-05', 'rejeter', {
      motif: 'Ton', eliminatoires: ['fuite'], cause_rejet: 'brouillon', qualification_revue: 'REJETE',
    });
    expect(json.validation).toMatchObject({
      statut: 'REJECTED', qualification_revue: 'REJETE', eliminatoires: ['fuite'], cause_rejet: 'brouillon',
    });
  });

  it('sans objet : aucune qualification attendue ni admise', async () => {
    expect((await agir('cas-26', 'approuver', { ...VIDE, qualification_revue: 'REJETE' })).statut).toBe(422);
    const { statut, json } = await agir('cas-26', 'approuver');
    expect(statut).toBe(200);
    expect(json.validation).not.toHaveProperty('qualification_revue');
  });

  it('un cas déjà décidé répond 409', async () => {
    await agir('cas-01', 'approuver', VIDE);
    expect((await agir('cas-01', 'rejeter')).statut).toBe(409);
  });

  it('n’écrit que dans le dossier du passage', async () => {
    const output = path.join(racine, 'output');
    for (const temoin of ['logs/validations.jsonl', 'demo/logs/validations.jsonl', 'emails/cas-01.json']) {
      mkdirSync(path.dirname(path.join(output, temoin)), { recursive: true });
      writeFileSync(path.join(output, temoin), `témoin ${temoin}`);
    }
    const photographier = () =>
      Object.fromEntries(
        readdirSync(output, { recursive: true, withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => path.join(e.parentPath, e.name))
          .filter((f) => !f.startsWith(sortieDir + path.sep))
          .map((f) => [f, readFileSync(f, 'utf8')]),
      );
    const avant = photographier();
    await agir('cas-01', 'approuver', VIDE);
    await agir('cas-05', 'rejeter', { motif: 'Ton', ...VIDE, cause_rejet: 'decision' });
    expect(photographier()).toEqual(avant);
    expect(lireValidations(sortieDir)).toHaveLength(2);
    expect(existsSync(path.join(sortieDir, 'emails/cas-01.json'))).toBe(true);
  });
});
