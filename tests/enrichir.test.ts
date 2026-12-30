import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { chargerCas, chargerReferentiel } from '../src/data/loader.ts';
import type { Ticket } from '../src/data/loader.ts';
import {
  ajouterMois,
  calculerGarantie,
  calculerRetractation,
  enrichir,
  moisEntiersEntre,
} from '../src/enrichissement/enrichir.ts';

const referentiel = chargerReferentiel(path.join(RACINE_PROJET, 'data/referentiel'));
const tickets = chargerCas(path.join(RACINE_PROJET, 'cas'));
const enrichirCas = (id: string) => enrichir(tickets.find((ticket) => ticket.id === id)!, referentiel);
const enrichirTicket = (modifs: Partial<Ticket>) =>
  enrichir(
    {
      id: 'cas-99',
      expediteur: 'claire.martin@example.com',
      date: '2026-12-28',
      heure: '09:00',
      objet: 'Test',
      corps: 'Bonjour',
      ...modifs,
    },
    referentiel,
  );

afterEach(() => {
  vi.useRealTimers();
});

describe('calculs de dates', () => {
  it.each([
    ['2026-12-15', 0, true],
    ['2026-12-29', 14, true],
    ['2026-12-30', 15, false],
  ])('rétractation : livré le 15/12, ticket du %s', (date, jours, dansDelai) => {
    expect(calculerRetractation('2026-12-15', date)).toEqual({
      jours_depuis_livraison: jours,
      date_limite: '2026-12-29',
      dans_delai: dansDelai,
    });
  });

  it.each([
    ['2026-09-08', true, 23],
    ['2026-09-09', true, 24],
    ['2026-09-10', false, 24],
  ])('garantie : livré le 09/09/2024, ticket du %s', (date, active, mois) => {
    expect(calculerGarantie({ achat: '2024-09-05', livraison: '2024-09-09' }, 24, date)).toEqual({
      base: 'livraison',
      date_reference: '2024-09-09',
      date_fin: '2026-09-09',
      active,
      mois_entiers: mois,
    });
  });

  it('gère les fins de mois et les années bissextiles', () => {
    expect(ajouterMois('2024-02-29', 24)).toBe('2026-02-28');
    expect(ajouterMois('2026-01-31', 1)).toBe('2026-02-28');
    expect(ajouterMois('2026-12-31', 2)).toBe('2027-02-28');
    expect(moisEntiersEntre('2026-01-31', '2026-02-27')).toBe(0);
    expect(moisEntiersEntre('2026-01-31', '2026-02-28')).toBe(1);
  });
});

describe('cas critiques', () => {
  it('cas-11 : rétractation hors délai', () => {
    expect(enrichirCas('cas-11').commande).toMatchObject({
      statut: 'citee',
      retenue: { retractation: { jours_depuis_livraison: 20, dans_delai: false } },
    });
  });

  it('cas-12 : rétractation au dernier jour', () => {
    expect(enrichirCas('cas-12').commande.retenue?.retractation).toEqual({
      jours_depuis_livraison: 14,
      date_limite: '2026-12-29',
      dans_delai: true,
    });
  });

  it('cas-13 : garantie expirée', () => {
    expect(enrichirCas('cas-13').commande.retenue?.lignes).toMatchObject([
      { reference: 'PR-402', garantie: { date_fin: '2026-09-09', active: false, mois_entiers: 27 } },
    ]);
  });

  it("cas-16 : commande déduite de l'e-mail et de la référence", () => {
    expect(enrichirCas('cas-16').commande).toMatchObject({
      statut: 'deduite',
      numeros_cites: [],
      retenue: { numero_commande: '#2026-0910', lignes: [{ garantie: { active: true } }] },
    });
  });

  it('cas-22 : ambiguïté entre trois commandes, aucune retenue', () => {
    expect(enrichirCas('cas-22').commande).toEqual({
      statut: 'ambigue',
      numeros_cites: [],
      retenue: null,
      candidates: ['#2026-1110', '#2026-1180', '#2026-1209'],
    });
  });

  it('cas-23 : référence et commande inconnues, sans substitution', () => {
    const faits = enrichirCas('cas-23');
    expect(faits.client?.client_id).toBe('CLI-020');
    expect(faits.references_inconnues).toEqual(['PR-999']);
    expect(faits.produits).toEqual([]);
    expect(faits.commande).toEqual({
      statut: 'introuvable',
      numeros_cites: ['#2026-1155'],
      retenue: null,
      candidates: [],
    });
  });

  it('cas-24 : client et PR-403 inconnus, fiche PR-090 complète', () => {
    const faits = enrichirCas('cas-24');
    expect(faits.client).toBeNull();
    expect(faits.commande.statut).toBe('non_identifiee');
    expect(faits.references_inconnues).toEqual(['PR-403']);
    expect(faits.produits).toEqual([
      {
        reference: 'PR-090',
        nom: 'Support mural orientable',
        prix_unitaire_eur: 24.9,
        garantie_mois: 24,
        taux_sav_pourcent: 0.6,
        fragile: false,
        stock_disponible: 145,
        compatible_avec: ['PR-402'],
        notes_sav: 'Livré avec kit de visserie standard. Aucun défaut récurrent signalé.',
        cite_dans_ticket: true,
      },
    ]);
    expect(faits.sources_consultees).toEqual([
      { source: 'clients', identifiants: [] },
      { source: 'produits', identifiants: ['PR-090'] },
    ]);
  });

  it('cas-30 : remplacement déjà expédié', () => {
    const faits = enrichirCas('cas-30');
    expect(faits.doublons_expedition).toEqual(['SAV-2026-131']);
    expect(faits.dossiers_sav[0]?.resolution).toContain('COL-98451230');
    expect(faits.sources_consultees).toEqual([
      { source: 'clients', identifiants: ['CLI-024'] },
      { source: 'commandes', identifiants: ['#2026-1148'] },
      { source: 'produits', identifiants: ['PR-208'] },
      { source: 'resolutions_sav', identifiants: ['SAV-2026-131'] },
    ]);
  });
});

describe('cas limites', () => {
  it('cas-14 : colis non livré, garantie basée sur la date d’achat', () => {
    expect(enrichirCas('cas-14').commande.retenue).toMatchObject({
      date_livraison: null,
      retractation: null,
      lignes: [{ garantie: { base: 'achat', date_reference: '2026-12-12' } }],
    });
  });

  it('ignore une livraison postérieure au ticket', () => {
    const { retenue } = enrichirTicket({ date: '2026-11-16', corps: 'Commande #2026-1042' }).commande;
    expect(retenue).toMatchObject({ retractation: null, lignes: [{ garantie: { base: 'achat' } }] });
  });

  it('cas-27 : décrit une référence citée hors commande', () => {
    const faits = enrichirCas('cas-27');
    expect(faits.references_hors_commande).toEqual(['PR-090']);
    expect(faits.produits.map((produit) => produit.reference)).toEqual(['PR-402', 'PR-090']);
  });

  it('décrit les produits de la commande retenue même non cités', () => {
    expect(enrichirTicket({ corps: 'Commande #2026-1042' }).produits).toMatchObject([
      { reference: 'PR-402', cite_dans_ticket: false },
    ]);
  });

  it("n'expose rien de la commande d'un autre client", () => {
    const faits = enrichirTicket({ corps: 'Ma commande #2026-1148 est en panne' });
    expect(faits.commande).toMatchObject({ statut: 'autre_client', retenue: null, candidates: [] });
    expect(faits.produits).toEqual([]);
    expect(JSON.stringify(faits)).not.toMatch(/CLI-024|SAV-2026-131/);
  });

  it('ne retient rien si deux commandes du client sont citées', () => {
    expect(enrichirTicket({ corps: '#2026-1042 et #2025-0740' }).commande).toMatchObject({
      statut: 'ambigue',
      retenue: null,
      candidates: ['#2025-0740', '#2026-1042'],
    });
  });

  it('ne déduit pas la commande unique d’un client sans référence citée', () => {
    expect(enrichirTicket({ expediteur: 'amelie.roy@example.com' }).commande).toMatchObject({
      statut: 'non_identifiee',
      retenue: null,
      candidates: ['#2026-1148'],
    });
  });

  it('ne compte pas comme doublon un dossier d’une autre commande', () => {
    const faits = enrichirCas('cas-01');
    expect(faits.dossiers_sav).toMatchObject([
      { dossier_sav_id: 'SAV-2025-019', concerne_la_demande: false },
    ]);
    expect(faits.doublons_expedition).toEqual([]);
  });

  it('tolère la casse et les variantes d’écriture', () => {
    const faits = enrichirTicket({
      expediteur: 'Claire.Martin@Example.com',
      corps: 'Commande n° 2026-1042, pr 402, PR-4021, garantie 2026-2028',
    });
    expect(faits.client?.client_id).toBe('CLI-001');
    expect(faits.commande.numeros_cites).toEqual(['#2026-1042']);
    expect(faits.produits.map((produit) => produit.reference)).toEqual(['PR-402']);
    expect(faits.references_inconnues).toEqual(['PR-4021']);
  });

  it("ne dépend pas de l'horloge système", () => {
    const avant = tickets.map((ticket) => enrichir(ticket, referentiel));
    vi.useFakeTimers({ now: Date.UTC(2040, 0, 1) });
    expect(tickets.map((ticket) => enrichir(ticket, referentiel))).toEqual(avant);
  });
});
