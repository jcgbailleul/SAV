import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { chargerCas, chargerJson, chargerReferentiel, ErreurDonnees, parserTicket } from '../src/data/loader.ts';
import { ProduitsSchema } from '../src/schemas/referentiel.ts';

const ticket = (date = 'Date : 28/12/2026 09:14') =>
  ['De : test@example.com', date, 'Objet : Panne : écran noir', '', 'Bonjour,', '', 'Date : hier'].join('\n');

describe('parserTicket', () => {
  it('extrait les en-têtes et le corps', () => {
    expect(parserTicket('cas-99', ticket())).toEqual({
      id: 'cas-99',
      expediteur: 'test@example.com',
      date: '2026-12-28',
      heure: '09:14',
      objet: 'Panne : écran noir',
      corps: 'Bonjour,\n\nDate : hier',
    });
  });

  it('accepte les fins de ligne Windows et le BOM', () => {
    const contenu = `\uFEFF${ticket().replaceAll('\n', '\r\n')}`;
    expect(parserTicket('cas-99', contenu)).toEqual(parserTicket('cas-99', ticket()));
  });

  it("ne prend pas une date du corps pour l'en-tête absent", () => {
    expect(() => parserTicket('cas-99', ticket('X : y'))).toThrow(/cas-99 : en-tête « Date : » absent/);
  });

  it.each(['31/02/2026 09:14', '28/12/2026 24:00', '2026-12-28 09:14', '28/12/2026'])(
    'rejette la date « %s »',
    (valeur) => {
      expect(() => parserTicket('cas-99', ticket(`Date : ${valeur}`))).toThrow(/« Date : » invalide/);
    },
  );

  it('rejette un expéditeur invalide et un corps vide', () => {
    expect(() => parserTicket('cas-99', ticket().replace('test@example.com', 'test'))).toThrow(/« De : » invalide/);
    expect(() => parserTicket('cas-99', ticket().split('\n\n')[0]!)).toThrow(/corps du message vide/);
  });
});

describe('chargement des fichiers', () => {
  it('charge les 30 cas dans l’ordre', () => {
    const ids = chargerCas(path.join(RACINE_PROJET, 'cas')).map((cas) => cas.id);
    expect(ids).toEqual(Array.from({ length: 30 }, (_, i) => `cas-${String(i + 1).padStart(2, '0')}`));
  });

  it('nomme le fichier fautif', () => {
    expect(() => chargerReferentiel('/inexistant')).toThrow(/produits\.json : lecture impossible/);
    expect(() => chargerCas('/inexistant')).toThrow(ErreurDonnees);
    const lire = (nom: string) => () => chargerJson(path.join(RACINE_PROJET, nom), ProduitsSchema);
    expect(lire('CLAUDE.md')).toThrow(/CLAUDE\.md : JSON invalide/);
    expect(lire('package.json')).toThrow(/package\.json : schéma non respecté/);
  });
});
