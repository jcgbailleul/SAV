import { describe, expect, it } from 'vitest';
import { validerDecision } from '../src/schemas/decision.ts';
import type { Decision } from '../src/schemas/decision.ts';

const base: Decision = {
  categorie: 'SAV_PANNE',
  niveau_mecontentement: 'moyen',
  infos_manquantes: false,
  champs_manquants: [],
  type_action: 'PRISE_EN_CHARGE_GARANTIE',
  suggestion_logistique: true,
  justification: 'Panne constatée sous garantie.',
};
const valider = (modifs: Record<string, unknown> = {}) => validerDecision(JSON.stringify({ ...base, ...modifs }));

describe('validerDecision : sorties valides', () => {
  it.each<Partial<Decision>>([
    {},
    { categorie: 'RETRACTATION', type_action: 'PROCEDURE_RETRACTATION' },
    { categorie: 'LIVRAISON', type_action: 'PRISE_EN_CHARGE_LIVRAISON' },
    { categorie: 'DEMANDE_INFO', type_action: 'REPONSE_INFORMATION', suggestion_logistique: false },
    { categorie: 'RECLAMATION', type_action: 'ESCALADE_RECLAMATION', suggestion_logistique: false },
    { type_action: 'REFUS_HORS_POLITIQUE', suggestion_logistique: false },
    { type_action: 'INFORMATION_DOUBLON', suggestion_logistique: false },
    { categorie: 'A_QUALIFIER', type_action: 'CLASSEMENT_SANS_SUITE', suggestion_logistique: false },
    {
      type_action: 'DEMANDE_PRECISIONS',
      suggestion_logistique: false,
      infos_manquantes: true,
      champs_manquants: ['numero_commande', 'reference_produit'],
    },
  ])('accepte %j', (modifs) => {
    expect(valider(modifs)).toEqual({ valide: true, decision: { ...base, ...modifs } });
  });
});

describe('validerDecision : sorties rejetées', () => {
  it.each(['', '{"categorie":', `Voici : ${JSON.stringify(base)}`, `\`\`\`json\n${JSON.stringify(base)}\n\`\`\``])(
    'rejette le texte non JSON %j',
    (texte) => {
      expect(validerDecision(texte)).toMatchObject({ valide: false, motif: 'json_invalide' });
    },
  );

  it.each(['null', '[]', '"texte"', `[${JSON.stringify(base)}]`])('rejette le JSON non objet %s', (texte) => {
    expect(validerDecision(texte)).toMatchObject({ valide: false, motif: 'schema_invalide' });
  });

  it.each(Object.keys(base))("rejette l'absence de %s", (champ) => {
    expect(valider({ [champ]: undefined })).toMatchObject({
      valide: false,
      erreurs: [expect.stringContaining(champ)],
    });
  });

  it.each([
    [{ inconnu: 1 }, 'inconnu'],
    [{ categorie: 'PANNE' }, 'categorie'],
    [{ niveau_mecontentement: 'élevé' }, 'niveau_mecontentement'],
    [{ type_action: 'REMBOURSER' }, 'type_action'],
    [{ suggestion_logistique: 'true' }, 'suggestion_logistique'],
    [{ justification: '   ' }, 'justification'],
    [{ justification: 'x'.repeat(501) }, 'justification'],
    [{ infos_manquantes: true, suggestion_logistique: false, champs_manquants: ['Numéro commande'] }, 'snake_case'],
    [
      { infos_manquantes: true, suggestion_logistique: false, champs_manquants: ['date_achat', 'date_achat'] },
      'doublon',
    ],
    [{ infos_manquantes: true, suggestion_logistique: false }, 'champs_manquants'],
    [{ champs_manquants: ['date_achat'] }, 'champs_manquants'],
    [{ infos_manquantes: true, champs_manquants: ['date_achat'] }, 'bloquée'],
    [{ categorie: 'RECLAMATION' }, 'catégorie RECLAMATION'],
    [{ type_action: 'REFUS_HORS_POLITIQUE' }, 'action REFUS_HORS_POLITIQUE'],
    [{ type_action: 'INFORMATION_DOUBLON' }, 'action INFORMATION_DOUBLON'],
  ])('rejette %j', (modifs, extrait) => {
    expect(valider(modifs)).toEqual({
      valide: false,
      motif: 'schema_invalide',
      erreurs: [expect.stringContaining(extrait)],
    });
  });
});
