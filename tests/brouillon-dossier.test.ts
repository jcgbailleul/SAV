import { describe, expect, it } from 'vitest';
import { extraireNumeroSuivi, filtrer, NOTES_CLASSEES } from '../src/redaction/dossier.ts';
import { TypeActionSchema } from '../src/schemas/referentiel.ts';
import { CAS, preparer, referentiel } from './brouillon-aide.ts';

/** Clés de tous les objets imbriqués. */
function cles(valeur: unknown, trouvees = new Set<string>()): Set<string> {
  if (valeur !== null && typeof valeur === 'object') {
    for (const [cle, contenu] of Object.entries(valeur)) {
      if (!Array.isArray(valeur)) trouvees.add(cle);
      cles(contenu, trouvees);
    }
  }
  return trouvees;
}

describe('liste blanche', () => {
  it('ne transmet que les champs prévus', () => {
    const toutes = new Set(CAS.flatMap((casId) => [...cles(preparer(casId).dossier)]));
    expect([...toutes].sort()).toEqual(
      [
        'date_ticket', 'decision', 'commande', 'produits', 'references_inconnues', 'references_hors_commande',
        'dossiers_sav', 'politique',
        'categorie', 'niveau_mecontentement', 'champs_manquants', 'type_action', 'suggestion_logistique',
        'situation', 'retenue', 'numeros_non_retrouves',
        'numero_commande', 'date_achat', 'date_livraison', 'statut', 'transporteur', 'facture_id', 'retractation', 'lignes',
        'jours_depuis_livraison', 'date_limite', 'dans_delai',
        'reference', 'quantite', 'prix_unitaire_eur', 'garantie', 'en_cause',
        'base', 'date_reference', 'date_fin', 'active', 'mois_entiers',
        'nom', 'garantie_mois', 'compatible_avec', 'cite_dans_ticket', 'consignes', 'usage', 'texte',
        'dossier_sav_id', 'date_ouverture', 'date_cloture', 'remplacement_expedie', 'numero_suivi',
        'retractation_jours', 'remboursement_jours_ouvres',
      ].sort(),
    );
  });

  it.each(CAS)('%s : aucune donnée exclue', (casId) => {
    const { dossier, decision, faits } = preparer(casId);
    const texte = JSON.stringify(dossier);
    expect(texte).not.toMatch(/CLI-\d|taux|stock|relance|example\.com/i);
    expect(texte).not.toContain(decision.justification);
    for (const candidate of faits.commande.candidates) expect(texte).not.toContain(candidate);
    for (const { resolution } of referentiel.resolutions) expect(texte).not.toContain(resolution);
    for (const client of referentiel.clients) {
      expect(texte).not.toContain(client.adresse_livraison.ligne1);
      expect(texte).not.toContain(client.email);
    }
  });

  it('confond une commande inexistante et celle d’un tiers', () => {
    const dossierPour = (numero: string) => {
      const { dossier } = preparer('cas-23', {}, { objet: 'Panne', corps: `Ma commande ${numero} est en panne.` });
      return JSON.parse(JSON.stringify(dossier).replaceAll(numero, '#X'));
    };
    expect(dossierPour('#2026-1190')).toEqual(dossierPour('#2026-9999'));
    expect(dossierPour('#2026-1190').commande).toMatchObject({ situation: 'non_retrouvee', numeros_non_retrouves: ['#X'] });
  });

  it('masque une livraison postérieure au ticket', () => {
    const avant = preparer('cas-01', {}, { date: '2026-11-16' });
    expect(avant.faits.commande.retenue?.date_livraison).toBe('2026-11-18');
    expect(avant.dossier.commande.retenue?.date_livraison).toBeNull();
  });

  it('retire les compatibilités d’une demande de précisions', () => {
    expect(JSON.stringify(preparer('cas-24').dossier)).not.toContain('PR-402');
    expect(preparer('cas-07').dossier.produits[0]?.compatible_avec).toEqual(['PR-402']);
  });

  it('ne retient que les dossiers SAV liés ou cités', () => {
    expect(preparer('cas-01').dossier.dossiers_sav).toEqual([]);
    const cite = preparer('cas-01', {}, { corps: 'Voir SAV-2025-019 pour ma PR-402 (commande #2026-1042).' });
    expect(cite.dossier.dossiers_sav.map((d) => d.dossier_sav_id)).toEqual(['SAV-2025-019']);
    // Dossier d'un tiers.
    const tiers = preparer('cas-01', {}, { corps: 'Voir SAV-2026-131 pour ma PR-402 (commande #2026-1042).' });
    expect(tiers.dossier.dossiers_sav).toEqual([]);
  });
});

describe('notes du catalogue', () => {
  it('chaque segment des 6 fiches est classé, et chaque segment classé existe', () => {
    expect(Object.keys(NOTES_CLASSEES).sort()).toEqual(referentiel.produits.map((p) => p.reference).sort());
    for (const { reference, notes_sav } of referentiel.produits) {
      expect(NOTES_CLASSEES[reference]!.map(({ segment }) => segment).join(' '), reference).toBe(notes_sav);
    }
  });

  it.each(TypeActionSchema.options)('%s : consigne d’information transmise pour une réponse d’information seulement', (type_action) => {
    const { consignes } = preparer('cas-01', { type_action }).dossier.produits[0]!;
    expect(consignes).toEqual(
      type_action === 'REPONSE_INFORMATION'
        ? [{ usage: 'information', texte: 'Connexion Wi-Fi 2,4 GHz uniquement.' }]
        : [],
    );
  });

  it.each(TypeActionSchema.options)('%s : consigne de retour toujours transmise', (type_action) => {
    const { consignes } = preparer('cas-05', { type_action }).dossier.produits[0]!;
    expect(consignes.map(({ usage }) => usage)).toEqual(['retour']);
  });

  it('une note modifiée n’est plus transmise', () => {
    const { faits, decision, ticket } = preparer('cas-15');
    expect(filtrer(faits, decision, ticket).produits[0]?.consignes).toHaveLength(1);
    const produits = faits.produits.map((p) => ({ ...p, notes_sav: 'Connexion Wi-Fi 5 GHz désormais acceptée.' }));
    expect(filtrer({ ...faits, produits }, decision, ticket).produits[0]?.consignes).toEqual([]);
  });
});

describe('numéro de suivi', () => {
  it('est isolé du texte interne', () => {
    const [dossier] = preparer('cas-30').dossier.dossiers_sav;
    expect(dossier).toEqual({
      dossier_sav_id: 'SAV-2026-131',
      date_ouverture: '2026-12-27',
      date_cloture: null,
      statut: 'prise en charge sous garantie déjà validée, remplacement déjà expédié',
      remplacement_expedie: true,
      numero_suivi: 'COL-98451230',
    });
  });

  it.each([
    ['remplacement_expedie', 'Expédié, suivi à venir.', null],
    ['remplacement_expedie', 'suivi COL-98451230 puis suivi COL-98451231', null],
    ['expedition_en_retard', 'suivi COL-98451230', null],
    ['remplacement_expedie', 'Parti (suivi CHR-12345678).', 'CHR-12345678'],
  ] as const)('%s, « %s » → %s', (statut, resolution, attendu) => {
    expect(extraireNumeroSuivi({ statut, resolution })).toBe(attendu);
  });
});
