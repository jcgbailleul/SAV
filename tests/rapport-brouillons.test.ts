import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { agregerRevue, construireRapportBrouillons, echapper, wilson } from '../src/evaluation/rapportBrouillons.ts';
import type { DonneesRevue } from '../src/evaluation/rapportBrouillons.ts';
import { CAS_GUIDES } from '../src/redaction/lots.ts';
import type { EntreeBrouillon } from '../src/schemas/brouillon.ts';
import type { Validation } from '../src/schemas/journal.ts';
import { CAS } from './brouillon-aide.ts';
import { creerRevue, creerRevueHors, DECISIONS, ORDINAIRES, passageLive } from './rapport-aide.ts';
import type { Avis } from './rapport-aide.ts';
import { AUTRE, corpsModele, creerPassage, PASSAGE, SECRET } from './revue-aide.ts';

const rapporter = (donnees: DonneesRevue) => construireRapportBrouillons(agregerRevue(donnees));
/** `mineures` puis `majeures` appliquées aux premiers cas hors réglage. */
const degrader = (mineures: number, majeures: number): Record<string, Avis> =>
  Object.fromEntries(
    ORDINAIRES.slice(0, mineures + majeures).map((id, i) => [id, { avis: i < mineures ? 'mineure' : 'majeure' }]),
  );
const [A, B, C] = ORDINAIRES as [string, string, string];
const retoucher = (donnees: DonneesRevue, casId: string, champs: object): DonneesRevue => ({
  ...donnees,
  validations: donnees.validations.map((v) => (v.cas_id === casId ? ({ ...v, ...champs } as Validation) : v)),
});

describe('intervalle de Wilson', () => {
  it.each([
    [21, 29, 54.28, 85.3],
    [20, 29, 50.77, 82.72],
    [27, 29, 78.04, 98.09],
    [26, 29, 73.61, 96.42],
    [0, 29, 0, 11.7],
    [29, 29, 88.3, 100],
  ])('%i/%i', (k, n, bas, haut) => {
    const [b, h] = wilson(k, n);
    expect(100 * b).toBeCloseTo(bas, 1);
    expect(100 * h).toBeCloseTo(haut, 1);
  });

  it('reste exact aux extrêmes et refuse un effectif invalide', () => {
    expect(wilson(0, 29)[0]).toBe(0);
    expect(wilson(29, 29)[1]).toBe(1);
    for (const [k, n] of [[0, 0], [2, 1], [-1, 3], [1.5, 3]] as const) expect(() => wilson(k, n)).toThrow('invalide');
  });
});

describe('verdict du lot initial', () => {
  it.each([
    [0, 0, 29, 29, 'étape réussie'],
    [6, 2, 21, 27, 'étape réussie'],
    [7, 2, 20, 27, 'à améliorer'],
    [5, 3, 21, 26, 'à améliorer'],
  ])('%i mineures et %i majeures : %i et %i sur 29, %s', (mineures, majeures, sans, utilisables, verdict) => {
    const bilan = agregerRevue(creerRevue(degrader(mineures, majeures)));
    expect(bilan.principal.sansCorrection).toMatchObject({ reussis: sans, total: 29 });
    expect(bilan.principal.utilisable).toMatchObject({ reussis: utilisables, total: 29 });
    expect(bilan.verdict).toBe(verdict);
  });

  it('échoue dès un éliminatoire déclaré sur un cas approuvé après correction', () => {
    const bilan = agregerRevue(creerRevue({ [A]: { avis: 'majeure', eliminatoires: ['invention', 'fuite'] } }));
    expect(bilan.principal.sansCorrection.reussis).toBe(28);
    expect(bilan.verdict).toBe('échec');
    expect(bilan.eliminatoires.map((e) => [e.casId, e.critere])).toEqual([[A, '1. Fuite'], [A, '2. Invention']]);
    expect(construireRapportBrouillons(bilan)).toContain('2 déclenchement(s) sur 1 cas');
  });

  it('échoue si une fiche existe sans APPROVED, même pour un cas étranger au lot', () => {
    for (const intrus of [A, 'cas-99']) {
      const revue = creerRevue({ [A]: { avis: 'rejet' } });
      revue.fiches.set(intrus, null);
      const bilan = agregerRevue(revue);
      expect(bilan.verdict).toBe('échec');
      expect(bilan.eliminatoires).toMatchObject([{ casId: intrus, critere: '4. Envoi non validé' }]);
    }
  });
});

describe('dénominateurs', () => {
  it('garde REJETE un brouillon bloqué, même si la réponse type est approuvée', () => {
    const brouillons = creerPassage(CAS, { rejetes: [A] });
    const bilan = agregerRevue(creerRevue({ [A]: { avis: 'rejet', trame: true } }, brouillons));
    expect(bilan.principal.sansCorrection).toMatchObject({ reussis: 28, total: 29 });
    expect(bilan.cas.find((c) => c.casId === A)).toMatchObject({ qualification: 'REJETE', amont: false });
    expect(bilan.eliminatoires).toEqual([]);
    const ligne = construireRapportBrouillons(bilan).split('\n').find((l) => l.startsWith(`| ${A} |`));
    expect(ligne).toBe(`| ${A} | \`REJETE\` | trame | contrôles | — |`);
  });

  it('sépare les 23 cas hors réglage des 6 cas guidés', () => {
    const avis = { [A]: { avis: 'mineure' }, [CAS_GUIDES[0]!]: { avis: 'majeure' } } as const;
    const { ventilation } = agregerRevue(creerRevue(avis));
    expect(ventilation!.horsReglage.sansCorrection).toMatchObject({ reussis: 22, total: 23 });
    expect(ventilation!.horsReglage.utilisable).toMatchObject({ reussis: 23, total: 23 });
    expect(ventilation!.guides.utilisable).toMatchObject({ reussis: 5, total: 6 });
  });

  it('retire du seul taux secondaire les décisions changées ou causes du rejet', () => {
    const garantie = DECISIONS.find(
      (d) => d.decision.type_action === 'PRISE_EN_CHARGE_GARANTIE' && ORDINAIRES.includes(d.cas_id),
    )!.cas_id;
    const [x, y, z] = ORDINAIRES.filter((id) => id !== garantie) as [string, string, string];
    const bilan = agregerRevue(
      creerRevue({
        [garantie]: {
          avis: 'majeure',
          modifications: { type_action: 'ESCALADE_RECLAMATION', suggestion_logistique: false },
        },
        [x]: { avis: 'rejet', cause: 'decision' },
        [y]: { avis: 'rejet', cause: 'brouillon' },
        [z]: { modifications: { justification: 'Autre justification interne.' } },
      }),
    );
    expect(bilan.principal.sansCorrection).toMatchObject({ reussis: 26, total: 29 });
    expect(bilan.decisionInchangee.sansCorrection).toMatchObject({ reussis: 26, total: 27 });
    expect(bilan.relus.filter((c) => c.amont).map((c) => c.casId)).toEqual([garantie, x].sort());
    const rapport = construireRapportBrouillons(bilan);
    expect(rapport).toContain(`seuls modifiés : ${z}.`);
    expect(rapport).not.toContain('Autre justification');
  });

  it('voit la décision changée derrière un brouillon déjà bloqué', () => {
    const source = DECISIONS.find(
      (d) => d.decision.type_action === 'PRISE_EN_CHARGE_GARANTIE' && ORDINAIRES.includes(d.cas_id),
    )!.cas_id;
    const modifications = { type_action: 'ESCALADE_RECLAMATION', suggestion_logistique: false } as const;
    const revue = creerRevue({ [source]: { avis: 'rejet', trame: true, modifications } }, creerPassage(CAS, { rejetes: [source] }));
    const bilan = agregerRevue(revue);
    expect(bilan.decisionInchangee.sansCorrection).toMatchObject({ reussis: 28, total: 28 });
  });
});

describe('unicité de la mesure', () => {
  const reglage = passageLive('0e6aaf17-392d-46a5-b1bd-5025d122bfcb', { cas: 6, complet: false, defaut: 'partiel, 6 cas sur 30' });
  const mock = passageLive('399ddd1e-3ef5-4703-95a5-e6a264ae904e', { mode: 'mock' });
  const incident = passageLive('7cd24cb7-0a76-4a23-bbb0-db62686ac99f', { incident: true, defaut: 'incident technique' });
  const second = passageLive(AUTRE);

  it.each([
    ['réglages partiels et mock', [reglage, { ...reglage, executionId: AUTRE }, mock], 'étape réussie'],
    ['un incident remplacé', [incident], 'étape réussie'],
    ['deux incidents', [incident, { ...incident, executionId: AUTRE }], 'mesure invalide'],
    ['un second passage complet', [second], 'mesure invalide'],
  ] as const)('initial, %s : %s', (_nom, autres, verdict) => {
    const bilan = agregerRevue({ ...creerRevue(), passages: [passageLive(), ...autres] });
    expect(bilan.verdict).toBe(verdict);
    const rapport = construireRapportBrouillons(bilan);
    for (const { executionId } of autres) expect(rapport).toContain(executionId);
  });

  it('s’applique aussi hors échantillon, sinon sans verdict', () => {
    const revue = creerRevueHors({ [A]: { avis: 'majeure', eliminatoires: ['invention'] } });
    const bilan = agregerRevue(revue);
    expect(bilan).toMatchObject({ verdict: 'sans verdict', ventilation: null });
    expect(bilan.principal.sansCorrection).toMatchObject({ reussis: 13, total: 14 });
    expect(bilan.eliminatoires).toHaveLength(1);
    expect(construireRapportBrouillons(bilan)).not.toMatch(/Verdict : \*\*(échec|étape réussie|à améliorer)/);
    expect(agregerRevue({ ...revue, passages: [...revue.passages, second] }).verdict).toBe('mesure invalide');
    expect(agregerRevue({ ...revue, passages: [...revue.passages, reglage] }).verdict).toBe('sans verdict');
  });
});

describe('contrôle de « sans correction »', () => {
  it('ne tolère que les retours à la ligne CRLF', () => {
    const revue = creerRevue();
    const corps = revue.fiches.get(A)!;
    revue.fiches.set(A, corps.replaceAll('\n', '\r\n'));
    expect(agregerRevue(revue).verdict).toBe('étape réussie');
    for (const autre of [`${corps} `, null]) {
      revue.fiches.set(A, autre);
      expect(() => agregerRevue(revue)).toThrow(`${A} : déclaré sans correction`);
    }
  });

  it('refuse une fiche absente, et la signale seulement pour un texte corrigé', () => {
    const revue = creerRevue({ [B]: { avis: 'mineure' } });
    revue.fiches.delete(B);
    const bilan = agregerRevue(revue);
    expect(bilan.fichesManquantes).toEqual([B]);
    expect(construireRapportBrouillons(bilan)).toContain(`malgré une approbation pour ${B}.`);
    revue.fiches.delete(A);
    expect(() => agregerRevue(revue)).toThrow(`emails/${A}.json absente`);
  });
});

describe('refus de cohérence', () => {
  const sans = (donnees: DonneesRevue, casId: string): DonneesRevue => ({
    ...donnees,
    validations: donnees.validations.filter((v) => v.cas_id !== casId),
  });
  const brouillonsModifies = (champs: object): DonneesRevue => ({
    ...creerRevue(),
    brouillons: creerPassage().map((e) => (e.statut === 'sans_objet' ? e : ({ ...e, ...champs } as EntreeBrouillon))),
  });
  const reponse = { brouillon_execution_id: PASSAGE, etat_brouillon: 'valide', origine: 'modele', brouillon_modifie: false };

  it.each<[string, () => DonneesRevue, string]>([
    ['un cas non revu', () => sans(creerRevue(), A), `1 cas à revoir : ${A}`],
    ['cas-26 non revu', () => sans(creerRevue(), 'cas-26'), '1 cas à revoir : cas-26'],
    ['une qualification absente', () => retoucher(creerRevue(), A, { qualification_revue: undefined }), 'Revue incomplète'],
    ['une validation en double', () => {
      const revue = creerRevue();
      return { ...revue, validations: [...revue.validations, revue.validations[0]!] };
    }, 'validation en double'],
    ['un cas étranger', () => {
      const revue = creerRevue();
      return { ...revue, validations: [...revue.validations, { ...revue.validations[0]!, cas_id: 'cas-99' }] };
    }, 'étranger au lot'],
    ['un passage partiel', () => ({ ...creerRevue(), brouillons: creerPassage(CAS.filter((id) => id !== A)) }), 'Passage partiel'],
    ['un autre passage relu', () => retoucher(creerRevue(), A, { reponse: { ...reponse, brouillon_execution_id: AUTRE } }), 'autre passage'],
    ['une autre décision', () => retoucher(creerRevue(), A, { execution_id: AUTRE }), 'autre décision'],
    ['une validation sans brouillon', () => retoucher(creerRevue(), A, { reponse: undefined }), 'sans revue de brouillon'],
    ['un état contredit', () => retoucher(creerRevue(), A, { reponse: { ...reponse, etat_brouillon: 'perime' } }), '« valide » constaté'],
    ['un passage mock', () => brouillonsModifies({ mode: 'mock' }), 'Passage mock'],
    ['un autre prompt', () => brouillonsModifies({ prompt_version: 'brouillon-v2' }), 'autre prompt'],
    ['un lot de mauvaise taille', () => ({ ...creerRevue(), lot: 'hors-echantillon' }), '14 selon la grille'],
    ['plusieurs modèles', () => {
      const revue = creerRevue();
      const brouillons = revue.brouillons.map((e) => (e.cas_id === A ? ({ ...e, modele: 'autre' } as EntreeBrouillon) : e));
      return { ...revue, brouillons };
    }, 'plusieurs modèles'],
  ])('%s', (_nom, creer, message) => {
    expect(() => agregerRevue(creer())).toThrow(message);
  });
});

describe('rapport Markdown', () => {
  it('est identique quel que soit l’ordre des journaux', () => {
    const revue = creerRevue({ ...degrader(2, 2), [CAS_GUIDES[1]!]: { avis: 'rejet' } });
    const inverse: DonneesRevue = {
      ...revue,
      decisions: revue.decisions.toReversed(),
      brouillons: revue.brouillons.toReversed(),
      validations: revue.validations.toReversed(),
      fiches: new Map([...revue.fiches].reverse()),
    };
    expect(rapporter(inverse)).toBe(rapporter(revue));
  });

  it('publie taux, intervalles, consommation et limites', () => {
    const revue = creerRevue(degrader(6, 2));
    const brouillons = revue.brouillons.map((e): EntreeBrouillon => {
      if (e.statut !== 'accepte') return e;
      const conso = { ...e, tokens_entree: 100, tokens_sortie: 10, cout_eur: 0.001 };
      return e.cas_id === A
        ? {
            ...conso, appels: 2, erreurs_premier_appel: [`appel 1 : contact : interdit (« ${SECRET} »)`],
            avertissements: [{ code: 'forme_a_relire', message: 'à relire', extrait: SECRET }],
          }
        : conso;
    });
    const rapport = rapporter({ ...revue, brouillons });
    for (const attendu of [
      '21/29, 72,4 % (54,3 % à 85,3 %)', '27/29, 93,1 % (78,0 % à 98,1 %)', '**étape réussie**',
      '| Acceptés au 1er appel | 28/29 |', '| Acceptés au 2e appel | 1/29 |', '`contact` : 1', '`forme_a_relire` : 1',
      '| Appels au modèle | 30 |', '2900 + 290', '0,029000 €', 'Camille Laurent (SAV) : 30', PASSAGE,
      DECISIONS[0]!.execution_id, 'Relecteur unique', 'Réglage (B3b)', 'Un seul passage',
    ]) expect(rapport).toContain(attendu);
    expect(rapport).not.toContain(SECRET);
  });

  it('neutralise un motif hostile', () => {
    const motif = '# Titre\r\n| a | <img src=x> [lien](https://exemple.test) ![i](u) **gras** `code` ~~x~~ \\| @nom www.test.fr &lt; $x$';
    const rendu = echapper(motif);
    expect(rendu.replace(/&#\d+;/g, '')).not.toMatch(/[\\`*_[\]#~|<>&!@:$\r\n]|www\./);
    const rapport = rapporter(creerRevue({ [A]: { avis: 'rejet', motif } }));
    const ligne = rapport.split('\n').find((l) => l.startsWith(`| ${A} |`))!;
    expect(ligne).toContain(rendu);
    expect(ligne.split('|')).toHaveLength(7);
  });

  it('ne publie ni brouillon, ni sortie brute, même recopiés dans un motif', () => {
    const phrase = corpsModele(A).split(/\s+/).slice(0, 8).join(' ');
    const brute = '{"corps":"Votre colis\\nest parti hier matin de Lyon"}';
    const brouillons = creerPassage(CAS, { rejetes: [B] }).map((e): EntreeBrouillon =>
      e.statut === 'rejete' ? { ...e, sortie_brute: brute } : e,
    );
    const rapport = rapporter(
      creerRevue(
        {
          [A]: { avis: 'rejet', motif: `Faux : ${phrase.toUpperCase()}` },
          [B]: { avis: 'rejet', motif: 'Il dit « est parti hier matin de Lyon »' },
          [C]: { avis: 'rejet', motif: 'Ton trop sec' },
        },
        brouillons,
      ),
    );
    expect(rapport.match(/non publié : il cite le brouillon/g)).toHaveLength(2);
    expect(rapport).toContain('Ton trop sec');
    for (const interdit of [SECRET, 'hier matin', phrase.toUpperCase(), corpsModele(C).slice(0, 40)]) {
      expect(rapport).not.toContain(interdit);
    }
  });
});

describe('isolation', () => {
  it('n’atteint ni src/llm/, ni les réponses attendues', () => {
    const vus = new Set<string>();
    const aVoir = ['src/cli/rapportBrouillons.ts', 'src/evaluation/rapportBrouillons.ts'].map((f) => path.join(RACINE_PROJET, f));
    for (const depart of aVoir) expect(readFileSync(depart, 'utf8')).not.toMatch(/\/llm\/|attendus\.json/);
    for (let fichier = aVoir.pop(); fichier !== undefined; fichier = aVoir.pop()) {
      if (vus.has(fichier)) continue;
      vus.add(fichier);
      for (const [, cible] of readFileSync(fichier, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
        aVoir.push(path.resolve(path.dirname(fichier), cible!));
      }
    }
    const atteints = [...vus].map((f) => path.relative(RACINE_PROJET, f));
    expect(atteints).toContain('src/validation/dispatchSimule.ts');
    expect(atteints.filter((f) => f.startsWith('src/llm'))).toEqual([]);
  });

  it('ne lit aucune horloge', () => {
    const source = readFileSync(path.join(RACINE_PROJET, 'src/evaluation/rapportBrouillons.ts'), 'utf8');
    expect(source).not.toMatch(/\bDate\b|performance\.|node:fs/);
  });
});
