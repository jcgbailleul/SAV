import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { controlerDecision } from '../src/agent/controler.ts';
import { RACINE_PROJET } from '../src/config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../src/data/loader.ts';
import type { Ticket } from '../src/data/loader.ts';
import { CAS_GUIDES, CHEMINS_DEMO, initialiserDemo, lireEtatDemo, reinitialiserDemo } from '../src/demo/etat.ts';
import type { CheminsDemo } from '../src/demo/etat.ts';
import { presenterErreur, presenterFaits } from '../src/demo/presenter.ts';
import { enrichir } from '../src/enrichissement/enrichir.ts';
import { EntreeJournalSchema } from '../src/schemas/journal.ts';
import { appliquerValidation, controlerModification } from '../src/validation/dispatchSimule.ts';

const referentiel = chargerReferentiel(CHEMINS_DEMO.referentielDir);
const tickets = chargerCas(CHEMINS_DEMO.casDir);
const ticketDe = (id: string) => tickets.find((ticket) => ticket.id === id)!;
const source = readFileSync(CHEMINS_DEMO.source, 'utf8');

describe('data/demo/decisions-v2.jsonl', () => {
  const entrees = source
    .trimEnd()
    .split('\n')
    .map((ligne) => EntreeJournalSchema.parse(JSON.parse(ligne)));

  it('contient les 30 entrées acceptées du passage live v2, une par ticket', () => {
    expect(entrees).toHaveLength(30);
    expect(entrees.map((e) => e.cas_id).sort()).toEqual(tickets.map((t) => t.id));
    for (const entree of entrees) {
      expect(entree).toMatchObject({
        statut: 'accepte',
        execution_id: '421788a1-1db1-4b52-8367-8f52e88217e2',
        mode: 'live',
        prompt_version: 'v2',
      });
    }
  });

  it('couvre les 6 cas guidés, dans l’ordre du plan', () => {
    expect(CAS_GUIDES).toEqual(['cas-01', 'cas-11', 'cas-05', 'cas-09', 'cas-23', 'cas-30']);
    const ids = entrees.map((e) => e.cas_id);
    expect(CAS_GUIDES.filter((id) => !ids.includes(id))).toEqual([]);
  });

  it.each(entrees.map((e) => [e.cas_id, e] as const))('%s passe controlerDecision()', (id, entree) => {
    if (entree.statut !== 'accepte') throw new Error('entrée rejetée');
    const ticket = ticketDe(id);
    expect(controlerDecision(entree.decision, ticket, enrichir(ticket, referentiel))).toEqual([]);
  });

  it('ne contient ni chemin local, ni adresse e-mail, ni secret', () => {
    expect(source).not.toMatch(/\/home\/|\/Users\/|[A-Z]:\\|@|https?:|Bearer |\bsk-|api_?key/i);
  });
});

describe('état de la démo', () => {
  let racine: string;
  let sortie: string;
  let demo: string;
  let chemins: CheminsDemo;

  beforeEach(() => {
    racine = mkdtempSync(path.join(tmpdir(), 'sav-demo-'));
    sortie = path.join(racine, 'output');
    demo = path.join(sortie, 'demo');
    chemins = { ...CHEMINS_DEMO, sortieDir: demo };
    // Reproduit les vraies sorties voisines, qui ne doivent jamais bouger.
    for (const relatif of ['logs/decisions.jsonl', 'logs/validations.jsonl', 'emails/cas-01.json', 'logistique/cas-01.json']) {
      ecrire(path.join(sortie, relatif));
    }
  });
  afterEach(() => rmSync(racine, { recursive: true, force: true }));

  const ecrire = (chemin: string, contenu = 'témoin') => {
    mkdirSync(path.dirname(chemin), { recursive: true });
    writeFileSync(chemin, contenu);
  };
  /** Contenu de chaque fichier, par chemin relatif. */
  const photographier = (dossier: string): Record<string, string> =>
    Object.fromEntries(
      readdirSync(dossier, { recursive: true, withFileTypes: true })
        .filter((entree) => entree.isFile())
        .map((entree) => {
          const chemin = path.join(entree.parentPath, entree.name);
          return [path.relative(dossier, chemin), readFileSync(chemin, 'utf8')];
        }),
    );
  const horsDemo = () =>
    Object.fromEntries(Object.entries(photographier(racine)).filter(([nom]) => !nom.startsWith('output/demo/')));
  const lireDossier = (id: string) => lireEtatDemo(chemins).dossiers.find((d) => d.ticket.id === id)!;
  const approuver = (id: string) => appliquerValidation('APPROVED', ticketDe(id), referentiel, demo);

  it('copie les décisions figées et présente 30 dossiers en attente', () => {
    initialiserDemo(chemins);
    expect(photographier(demo)).toEqual({ 'logs/decisions.jsonl': source });

    const { dossiers, casGuides, journal } = lireEtatDemo(chemins);
    expect(dossiers.map((d) => d.ticket.id)).toEqual(tickets.map((t) => t.id));
    expect(casGuides).toEqual(CAS_GUIDES);
    expect(journal).toEqual([]);
    for (const dossier of dossiers) {
      expect(dossier).toMatchObject({
        statut: 'en_attente',
        validation: null,
        fiches: { email: null, logistique: null },
        proposition: { cas_id: dossier.ticket.id },
      });
      expect(dossier.faits).toEqual(enrichir(dossier.ticket, referentiel));
    }
  });

  it('relit approbations et refus, avec leurs fiches et leur motif', () => {
    initialiserDemo(chemins);
    approuver('cas-01');
    approuver('cas-09');
    appliquerValidation('REJECTED', ticketDe('cas-11'), referentiel, demo, { motif: 'À revoir' });

    expect(lireDossier('cas-01')).toMatchObject({
      statut: 'approuve',
      validation: { statut: 'APPROVED' },
      fiches: { email: { statut: 'APPROVED' }, logistique: { numero_commande: '#2026-1042' } },
    });
    const sansLogistique = lireDossier('cas-09');
    expect(sansLogistique.statut).toBe('approuve');
    expect(sansLogistique.fiches.email).not.toBeNull();
    expect(sansLogistique.fiches.logistique).toBeNull();
    expect(lireDossier('cas-11')).toMatchObject({
      statut: 'refuse',
      validation: { motif: 'À revoir' },
      fiches: { email: null, logistique: null },
    });
    expect(lireDossier('cas-05').statut).toBe('en_attente');
    expect(lireEtatDemo(chemins).journal.map((v) => v.cas_id)).toEqual(['cas-01', 'cas-09', 'cas-11']);
  });

  it('conserve les décisions humaines quand la démo est relancée', () => {
    initialiserDemo(chemins);
    approuver('cas-01');
    initialiserDemo(chemins);
    expect(lireDossier('cas-01').statut).toBe('approuve');
  });

  it('remet à zéro sans toucher aux fichiers étrangers, puis permet de rejouer', () => {
    initialiserDemo(chemins);
    approuver('cas-01');
    const temoins = ['notes.txt', 'logs/autre.log', 'emails/notes.txt', 'archives/cas-01.json'];
    for (const temoin of temoins) ecrire(path.join(demo, temoin));

    reinitialiserDemo(chemins);
    expect(photographier(demo)).toEqual({
      'logs/decisions.jsonl': source,
      ...Object.fromEntries(temoins.map((temoin) => [temoin, 'témoin'])),
    });
    expect(lireDossier('cas-01').statut).toBe('en_attente');
    approuver('cas-01');
    expect(lireDossier('cas-01').statut).toBe('approuve');
  });

  it('n’écrit et n’efface rien hors de output/demo/', () => {
    const avant = horsDemo();
    expect(Object.keys(avant)).toHaveLength(4);
    initialiserDemo(chemins);
    approuver('cas-01');
    lireEtatDemo(chemins);
    reinitialiserDemo(chemins);
    expect(horsDemo()).toEqual(avant);
  });

  it.each([
    ['le dossier de la démo', ''],
    ['un sous-dossier', 'logs'],
  ])('refuse un lien symbolique vers les vraies sorties : %s', (_nom, relatif) => {
    const lien = path.join(demo, relatif);
    mkdirSync(path.dirname(lien), { recursive: true });
    symlinkSync(path.join(sortie, relatif), lien);
    const avant = photographier(sortie);
    expect(() => reinitialiserDemo(chemins)).toThrow(ErreurDonnees);
    expect(() => initialiserDemo(chemins)).toThrow(ErreurDonnees);
    expect(photographier(sortie)).toEqual(avant);
  });

  it.each([
    ['absente', null],
    ['non conforme', '{"statut":"accepte"}\n'],
  ])('n’efface rien si la source est %s', (_nom, contenu) => {
    initialiserDemo(chemins);
    approuver('cas-01');
    const avant = photographier(demo);
    const autre = path.join(racine, 'source.jsonl');
    if (contenu !== null) writeFileSync(autre, contenu);
    expect(() => reinitialiserDemo({ ...chemins, source: autre })).toThrow(ErreurDonnees);
    expect(photographier(demo)).toEqual(avant);
  });

  it('signale un état non initialisé sans rien créer', () => {
    expect(() => lireEtatDemo(chemins)).toThrow('aucune proposition à présenter pour cas-01');
    expect(existsSync(demo)).toBe(false);
  });

  it('ignore CAS_DIR, REFERENTIEL_DIR et OUTPUT_DIR', async () => {
    for (const nom of ['CAS_DIR', 'REFERENTIEL_DIR', 'OUTPUT_DIR']) vi.stubEnv(nom, racine);
    vi.resetModules();
    try {
      const { CHEMINS_DEMO: recharges } = await import('../src/demo/etat.ts');
      expect(recharges).toEqual({
        casDir: path.join(RACINE_PROJET, 'cas'),
        referentielDir: path.join(RACINE_PROJET, 'data/referentiel'),
        source: path.join(RACINE_PROJET, 'data/demo/decisions-v2.jsonl'),
        sortieDir: path.join(RACINE_PROJET, 'output/demo'),
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('presenterErreur', () => {
  it.each([
    ['suggestion_logistique : interdite pour la catégorie LIVRAISON', 'Suggestion logistique : interdite pour la catégorie «\u00a0Livraison\u00a0» (LIVRAISON)'],
    ['suggestion_logistique : bloquée si infos_manquantes = true', 'Suggestion logistique : bloquée si des informations manquent'],
    ['suggestion_logistique : interdite, aucune commande retenue (ambigue)', 'Suggestion logistique : interdite, aucune commande retenue (plusieurs possibles)'],
    ['justification : PR-999 absente du ticket et des faits', 'Justification : PR-999 absente du ticket et des faits'],
    ['champ non autorisé : validateur', 'champ non autorisé : validateur'],
  ])('traduit %j', (brute, lisible) => expect(presenterErreur(brute)).toBe(lisible));

  it('ne laisse aucun identifiant technique dans les motifs des 30 cas', () => {
    for (const ticket of tickets) {
      const faits = enrichir(ticket, referentiel);
      for (const infos_manquantes of [true, false]) {
        const { erreurs } = controlerModification(
          {
            categorie: 'A_QUALIFIER',
            niveau_mecontentement: 'faible',
            infos_manquantes,
            champs_manquants: infos_manquantes ? ['numero_commande'] : [],
            type_action: 'DEMANDE_PRECISIONS',
            suggestion_logistique: true,
            justification: 'Test',
          },
          {},
          ticket,
          faits,
        );
        expect(erreurs.length).toBeGreaterThan(0);
        for (const erreur of erreurs) expect(presenterErreur(erreur)).not.toMatch(/[a-z]_[a-z]/);
      }
    }
  });
});

describe('presenterFaits', () => {
  const presenter = (ticket: Ticket) => presenterFaits(enrichir(ticket, referentiel));
  const lignes = (ticket: Ticket, titre: string) => presenter(ticket).find((s) => s.titre === titre)!.lignes;

  it('garde les mêmes sections et sources, et des lignes lisibles, pour les 30 cas', () => {
    for (const ticket of tickets) {
      const sections = presenter(ticket);
      expect(sections.map((s) => [s.titre, s.sources])).toEqual([
        ['Client', ['clients']],
        ['Commande', ['commandes']],
        ['Rétractation', ['commandes']],
        ['Garantie', ['commandes', 'produits']],
        ['Produits', ['produits']],
        ['Dossiers SAV', ['resolutions_sav']],
      ]);
      for (const section of sections) {
        expect(section.lignes.length).toBeGreaterThan(0);
        for (const { libelle, valeur } of section.lignes) {
          expect(libelle).not.toBe('');
          expect(`${libelle} ${valeur}`).not.toMatch(/undefined|null|NaN|\btrue\b|\bfalse\b|\[object/);
        }
      }
    }
  });

  it.each([
    ['rétractation au 14e jour', 'cas-12', 'Rétractation', 'favorable', 'Respecté : 14 jours depuis la livraison, limite le 29/12/2026 inclus'],
    ['rétractation dépassée', 'cas-11', 'Rétractation', 'alerte', 'Dépassé : 20 jours depuis la livraison, limite le 22/12/2026'],
    ['rétractation sans livraison', 'cas-14', 'Rétractation', 'neutre', 'Non calculable : commande non livrée à la date du ticket'],
    ['garantie active', 'cas-01', 'Garantie', 'favorable', 'Active jusqu’au 18/11/2028 inclus, calculée depuis la livraison du 18/11/2026'],
    ['garantie expirée', 'cas-13', 'Garantie', 'alerte', 'Expirée, dernier jour couvert le 09/09/2026'],
    ['garantie depuis l’achat', 'cas-14', 'Garantie', 'favorable', 'calculée depuis l’achat du 12/12/2026'],
    ['commande déduite', 'cas-16', 'Commande', 'favorable', '#2026-0910, déduite'],
    ['commande introuvable', 'cas-23', 'Commande', 'alerte', '#2026-1155 : introuvable dans le référentiel'],
    ['commande ambiguë', 'cas-22', 'Commande', 'alerte', 'Possibles : #2026-1110, #2026-1180, #2026-1209'],
    ['commande non recherchée', 'cas-07', 'Commande', 'alerte', 'Non recherchée : client inconnu'],
    ['délai sans commande retenue', 'cas-23', 'Rétractation', 'neutre', 'Non calculable : aucune commande retenue'],
    ['client inconnu', 'cas-07', 'Client', 'alerte', 'Adresse de l’expéditeur inconnue'],
    ['référence inconnue', 'cas-23', 'Produits', 'alerte', 'Référence inconnue, absente du catalogue'],
    ['référence hors commande', 'cas-06', 'Produits', 'alerte', 'Citée, mais absente de la commande retenue'],
    ['doublon d’expédition', 'cas-30', 'Dossiers SAV', 'alerte', 'Remplacement déjà expédié pour cette demande (SAV-2026-131)'],
    ['dossier sans lien', 'cas-01', 'Dossiers SAV', 'neutre', 'sans lien établi avec cette demande'],
  ])('%s (%s)', (_nom, id, titre, ton, extrait) => {
    expect(lignes(ticketDe(id), titre)).toContainEqual(
      expect.objectContaining({ ton, valeur: expect.stringContaining(extrait) }),
    );
  });

  it('nomme la référence inconnue sans en proposer une autre', () => {
    expect(lignes(ticketDe('cas-23'), 'Produits').map((l) => l.libelle)).toEqual(['PR-999']);
  });

  it('n’expose aucun détail de la commande d’un autre client', () => {
    const corps = 'Où en est la commande #2026-1148 ?';
    expect(lignes({ ...ticketDe('cas-01'), objet: 'Suivi', corps }, 'Commande')).toEqual([
      {
        libelle: 'Commande',
        valeur: '#2026-1148 : non rattachée à l’expéditeur, aucun détail affiché',
        ton: 'alerte',
      },
    ]);
  });

  it('est pure : les faits ne sont pas modifiés et le résultat est stable', () => {
    const faits = enrichir(ticketDe('cas-30'), referentiel);
    const copie = structuredClone(faits);
    expect(presenterFaits(faits)).toEqual(presenterFaits(faits));
    expect(faits).toEqual(copie);
  });
});
