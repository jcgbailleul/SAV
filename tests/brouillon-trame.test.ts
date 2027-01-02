import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { textesAutorises, textesInternes, trouverExtraitInterne } from '../src/redaction/controler.ts';
import { assembler, formaterDate, redigerTrame } from '../src/redaction/trame.ts';
import { TypeActionSchema } from '../src/schemas/referentiel.ts';
import { CAS, codes, controler, preparer, referentiel } from './brouillon-aide.ts';

const AVEC_REPONSE = CAS.filter((casId) => casId !== 'cas-26');

describe('réponses types du lot initial', () => {
  it('couvre les 29 cas éligibles', () => expect(AVEC_REPONSE).toHaveLength(29));

  it.each(AVEC_REPONSE)('%s passe les contrôles', (casId) => {
    const situation = preparer(casId);
    const corps = redigerTrame(situation.dossier);
    expect(corps).not.toBeNull();
    for (const origine of ['modele', 'humain'] as const) {
      const { erreurs, avertissements } = controler(corps!, situation, origine);
      expect(erreurs).toEqual([]);
      expect(codes(avertissements).filter((code) => code !== 'forme_a_relire')).toEqual([]);
    }
  });

  it('cas-26 : aucune réponse', () => expect(redigerTrame(preparer('cas-26').dossier)).toBeNull());

  it.each(CAS)('%s : la trame de chaque autre action passe aussi', (casId) => {
    for (const type_action of TypeActionSchema.options) {
      const situation = preparer(casId, { type_action, suggestion_logistique: false });
      const corps = redigerTrame(situation.dossier);
      if (type_action === 'CLASSEMENT_SANS_SUITE') expect(corps).toBeNull();
      else expect(controler(corps!, situation).erreurs, type_action).toEqual([]);
    }
  });

  it('ne reprend aucun texte interne, sans s’exempter elle-même', () => {
    for (const casId of AVEC_REPONSE) {
      const { dossier, ticket } = preparer(casId);
      const corps = redigerTrame(dossier)!;
      expect(trouverExtraitInterne(corps, textesInternes(referentiel), textesAutorises(dossier, ticket)), casId).toBeUndefined();
    }
  });
});

describe('contenu', () => {
  const trame = (...args: Parameters<typeof preparer>): string => redigerTrame(preparer(...args).dossier)!;

  it('cas-11 reclassé : retour accepté à titre exceptionnel, sans expédition', () => {
    const corps = trame('cas-11', { type_action: 'PROCEDURE_RETRACTATION' });
    expect(corps).toContain('a pris fin le 22 décembre 2026. À titre exceptionnel, nous acceptons tout de même votre retour.');
    expect(corps).not.toMatch(/expédi|envo/);
  });

  it('cas-13 reclassé : garantie accordée à titre exceptionnel', () => {
    expect(trame('cas-13', { type_action: 'PRISE_EN_CHARGE_GARANTIE' })).toMatch(/9 septembre 2026\. À titre exceptionnel/);
  });

  it('motive chaque refus par le bon délai', () => {
    expect(trame('cas-11')).toMatch(/rétractation de 14 jours .* 22 décembre 2026/);
    expect(trame('cas-13')).toMatch(/garantie de 24 mois .* 9 septembre 2026/);
  });

  it('donne le suivi d’un doublon connu et n’invente pas d’envoi sinon', () => {
    expect(trame('cas-30')).toContain('COL-98451230');
    expect(trame('cas-01', { type_action: 'INFORMATION_DOUBLON', suggestion_logistique: false })).not.toMatch(/expédi|suivi/);
  });

  it('rappelle la consigne lithium au retour de PR-208', () => {
    expect(trame('cas-16', { type_action: 'PROCEDURE_RETRACTATION' })).toContain('étiquetage de transport réglementaire');
  });

  it('demande commande et référence si aucun champ ne manque', () => {
    expect(trame('cas-01', { type_action: 'DEMANDE_PRECISIONS' })).toMatch(/numéro de votre commande[\s\S]*référence du produit/);
  });
});

describe('assemblage', () => {
  const client = { client_id: 'CLI-001', prenom: 'Claire', nom: 'Martin' };
  const ticket = { expediteur: 'claire.martin@example.com', objet: 'Panne' };

  it('pose salutation, corps et signature', () => {
    expect(assembler(ticket, client, 'Corps.')).toEqual({
      destinataire: 'claire.martin@example.com',
      objet: 'Re: Panne',
      corps: 'Corps.',
      texte_complet: "Bonjour Claire Martin,\n\nCorps.\n\nCordialement,\nL'équipe SAV",
    });
    expect(assembler(ticket, null, 'Corps.').texte_complet).toMatch(/^Bonjour,\n\nCorps\./);
  });

  it.each(['Re: Panne', 'RE: Panne', 're : Panne', '  Re: Panne'])('ne double pas le préfixe de « %s »', (objet) => {
    expect(assembler({ ...ticket, objet }, null, 'Corps.').objet).toBe(objet);
  });

  it('ajoute le préfixe à un objet qui commence seulement par les mêmes lettres', () => {
    expect(assembler({ ...ticket, objet: 'Retour : PR-505' }, null, 'Corps.').objet).toBe('Re: Retour : PR-505');
  });

  it.each(['\n', '\r', '\r\n'])('refuse un retour à la ligne (%j) dans les en-têtes', (saut) => {
    for (const position of [`Panne${saut}Cc: x@example.com`, `Panne${saut}`]) {
      expect(() => assembler({ ...ticket, objet: position }, null, 'Corps.')).toThrow(/retour à la ligne/);
    }
    expect(() => assembler({ ...ticket, expediteur: `a@example.com${saut}` }, null, 'Corps.')).toThrow(/retour à la ligne/);
  });

  it('écrit les dates en français', () => {
    expect([formaterDate('2026-11-18'), formaterDate('2026-11-01')]).toEqual(['18 novembre 2026', '1er novembre 2026']);
  });
});

describe('déterminisme et isolation', () => {
  it('rend deux fois le même résultat', () => {
    for (const casId of AVEC_REPONSE) {
      const lancer = () => {
        const situation = preparer(casId);
        const corps = redigerTrame(situation.dossier)!;
        return { corps, controle: controler(corps, situation) };
      };
      expect(lancer()).toEqual(lancer());
    }
  });

  it('ne lit ni l’heure courante ni src/llm/, même indirectement', () => {
    const aVoir = ['dossier', 'trame', 'controler'].map((nom) => path.join(RACINE_PROJET, `src/redaction/${nom}.ts`));
    for (const fichier of aVoir) {
      expect(readFileSync(fichier, 'utf8')).not.toMatch(/Date\.now|new Date\(\s*\)|attendus\.json/);
    }
    const vus = new Set<string>();
    for (let fichier = aVoir.pop(); fichier !== undefined; fichier = aVoir.pop()) {
      if (vus.has(fichier)) continue;
      vus.add(fichier);
      for (const [, cible] of readFileSync(fichier, 'utf8').matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
        aVoir.push(path.resolve(path.dirname(fichier), cible!));
      }
    }
    const relatifs = [...vus].map((fichier) => path.relative(RACINE_PROJET, fichier));
    expect(relatifs).toContain('src/enrichissement/enrichir.ts');
    expect(relatifs.filter((fichier) => fichier.startsWith('src/llm'))).toEqual([]);
  });
});
