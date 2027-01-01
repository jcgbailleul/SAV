import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { chargerCas, chargerJson, chargerReferentiel } from '../src/data/loader.ts';
import { AttenduSchema, AttendusSchema, CommandeSchema, ProduitSchema } from '../src/schemas/referentiel.ts';

const casDir = path.join(RACINE_PROJET, 'cas');
const referentiel = chargerReferentiel(path.join(RACINE_PROJET, 'data/referentiel'));

describe('données réelles', () => {
  it('valide les 4 fichiers du référentiel', () => {
    expect(referentiel.produits).toHaveLength(6);
    expect(referentiel.clients).toHaveLength(24);
    expect(referentiel.commandes).toHaveLength(29);
    expect(referentiel.resolutions).toHaveLength(6);
  });

  it('a des identifiants uniques et des liens cohérents', () => {
    const produits = new Set(referentiel.produits.map((p) => p.reference));
    const clients = new Set(referentiel.clients.map((c) => c.client_id));
    const commandes = new Set(referentiel.commandes.map((c) => c.numero_commande));
    expect([produits.size, clients.size, commandes.size]).toEqual([6, 24, 29]);
    for (const commande of referentiel.commandes) {
      expect(clients).toContain(commande.client_id);
      for (const ligne of commande.lignes) expect(produits).toContain(ligne.reference);
    }
    for (const dossier of referentiel.resolutions) {
      expect(clients).toContain(dossier.client_id);
      expect(commandes).toContain(dossier.numero_commande);
      expect(produits).toContain(dossier.reference_produit);
    }
  });

  it('valide les 30 attendus, un par cas', () => {
    const attendus = chargerJson(path.join(casDir, 'attendus.json'), AttendusSchema);
    expect(attendus).toHaveLength(30);
    expect(attendus.map((a) => a.id)).toEqual(chargerCas(casDir).map((c) => c.id));
  });
});

describe('garde-fous des schémas', () => {
  const produit = referentiel.produits[0]!;
  const commande = referentiel.commandes[0]!;

  it('rejette un champ inconnu ou manquant', () => {
    expect(ProduitSchema.safeParse({ ...produit, inconnu: 1 }).success).toBe(false);
    expect(ProduitSchema.safeParse({ ...produit, fragile: undefined }).success).toBe(false);
  });

  it('accepte date_livraison à null mais pas une date impossible', () => {
    expect(CommandeSchema.safeParse({ ...commande, date_livraison: null }).success).toBe(true);
    expect(CommandeSchema.safeParse({ ...commande, date_livraison: '2026-02-31' }).success).toBe(false);
  });

  it.each([
    ['cas/cas-01.txt', true],
    ['cas-hors-echantillon/cas-31.txt', true],
    ['cas-31.txt', false],
    ['/cas-31.txt', false],
    ['../cas-31.txt', false],
    ['Cas/cas-31.txt', false],
    ['lots/externe/cas-31.txt', false],
    ['cas/cas-1.txt', false],
    ['cas/cas-31.json', false],
  ])('attendu.fichier « %s » : valide = %s', (fichier, valide) => {
    expect(AttenduSchema.shape.fichier.safeParse(fichier).success).toBe(valide);
  });
});
