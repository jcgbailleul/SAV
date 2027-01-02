import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { lireDecisions, lireFichierBrouillons, lireValidations } from '../agent/journal.ts';
import { RACINE_PROJET } from '../config.ts';
import { chargerCas, chargerJson, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import type { Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import type { EntreeBrouillon } from '../schemas/brouillon.ts';
import { EntreeJournalSchema } from '../schemas/journal.ts';
import type { EntreeAcceptee, Validation } from '../schemas/journal.ts';

/** Cas de la démo guidée, dans l'ordre de présentation. */
export const CAS_GUIDES = ['cas-01', 'cas-11', 'cas-05', 'cas-09', 'cas-23', 'cas-30'] as const;

export interface CheminsDemo {
  readonly casDir: string;
  readonly referentielDir: string;
  /** Décisions figées, jamais modifiées. */
  readonly source: string;
  /** Seul dossier où la démo écrit ou efface. */
  readonly sortieDir: string;
}

/** Chemins fixes : `CAS_DIR`, `REFERENTIEL_DIR` et `OUTPUT_DIR` sont volontairement ignorés. */
export const CHEMINS_DEMO: CheminsDemo = {
  casDir: path.join(RACINE_PROJET, 'cas'),
  referentielDir: path.join(RACINE_PROJET, 'data/referentiel'),
  source: path.join(RACINE_PROJET, 'data/demo/decisions-v2.jsonl'),
  sortieDir: path.join(RACINE_PROJET, 'output/demo'),
};

/** Brouillons figés de la démo, ajoutés après la mesure (B5b) ; d'ici là, elle fonctionne sans. */
export const BROUILLONS_DEMO = path.join(RACINE_PROJET, 'data/demo/brouillons-v1.jsonl');

/** Un seul passage de rédaction : les autres du même fichier sont ignorés. */
export interface SourceBrouillons {
  readonly fichier: string;
  readonly executionId: string;
}

/** `null` si le fichier n'existe pas encore ; il ne doit contenir qu'un seul passage. */
export function trouverBrouillonsDemo(fichier: string = BROUILLONS_DEMO): SourceBrouillons | null {
  if (!existsSync(fichier)) return null;
  const passages = [...new Set(lireFichierBrouillons(fichier).map((e) => e.execution_id))];
  const [executionId] = passages;
  if (executionId === undefined || passages.length > 1) {
    throw new ErreurDonnees(`${fichier} : ${passages.length} passage(s) de rédaction, un seul attendu`);
  }
  return { fichier, executionId };
}

/** Seuls fichiers que la démo crée, donc seuls fichiers qu'elle efface. */
const FICHIERS_ATTENDUS = {
  logs: /^(decisions|validations)\.jsonl$/,
  emails: /^cas-\d{2}\.json$/,
  logistique: /^cas-\d{2}\.json$/,
} as const;

/** Lit les décisions figées et les contrôle avant tout effacement. */
function lireSource(source: string): string {
  let contenu: string;
  try {
    contenu = readFileSync(source, 'utf8');
    for (const ligne of contenu.split('\n')) {
      if (ligne !== '') EntreeJournalSchema.parse(JSON.parse(ligne));
    }
  } catch (cause) {
    throw new ErreurDonnees(`${source} : décisions de démo illisibles ou non conformes`, { cause });
  }
  return contenu;
}

/** Faux si rien n'existe. Un lien symbolique ferait sortir la démo de son dossier : il est refusé. */
export function estDossierReel(chemin: string): boolean {
  const infos = lstatSync(chemin, { throwIfNoEntry: false });
  if (!infos) return false;
  if (!infos.isDirectory()) throw new ErreurDonnees(`${chemin} : dossier réel attendu, rien n'a été modifié`);
  return true;
}

/** Sous-dossiers de la démo déjà présents, tous contrôlés avant la première écriture. */
function sousDossiersPresents(sortieDir: string): { dossier: string; motif: RegExp }[] {
  if (!estDossierReel(sortieDir)) return [];
  return Object.entries(FICHIERS_ATTENDUS)
    .map(([nom, motif]) => ({ dossier: path.join(sortieDir, nom), motif }))
    .filter(({ dossier }) => estDossierReel(dossier));
}

/** Refuse tout lien symbolique à l'emplacement des sorties. */
export const controlerSousDossiers = (sortieDir: string): void => void sousDossiersPresents(sortieDir);

/** Remet la démo à zéro. Tout fichier étranger à la démo est conservé. */
export function reinitialiserDemo({ source, sortieDir }: CheminsDemo = CHEMINS_DEMO): void {
  const contenu = lireSource(source);
  for (const { dossier, motif } of sousDossiersPresents(sortieDir)) {
    for (const nom of readdirSync(dossier)) {
      if (motif.test(nom)) rmSync(path.join(dossier, nom));
    }
    if (readdirSync(dossier).length === 0) rmdirSync(dossier);
  }

  const logs = path.join(sortieDir, 'logs');
  mkdirSync(logs, { recursive: true });
  writeFileSync(path.join(logs, 'decisions.jsonl'), contenu, { encoding: 'utf8', flag: 'wx' });
}

/** Prépare la démo au premier lancement ; un état déjà présent est conservé. */
export function initialiserDemo(chemins: CheminsDemo = CHEMINS_DEMO): void {
  sousDossiersPresents(chemins.sortieDir);
  if (!existsSync(path.join(chemins.sortieDir, 'logs', 'decisions.jsonl'))) reinitialiserDemo(chemins);
}

export type StatutDossier = 'en_attente' | 'approuve' | 'refuse';

const FicheSchema = z.record(z.string(), z.unknown());
export type Fiche = z.infer<typeof FicheSchema>;

export interface DossierDemo {
  readonly ticket: Ticket;
  readonly faits: FaitsEnrichis;
  /** Entrée du journal portant la proposition initiale de l'agent. */
  readonly proposition: EntreeAcceptee;
  /** Brouillon rédigé pour cette décision précise ; `null` sans passage de rédaction. */
  readonly brouillon: EntreeBrouillon | null;
  readonly statut: StatutDossier;
  /** `null` tant qu'aucun humain n'a décidé. */
  readonly validation: Validation | null;
  /** Fiches simulées ; `null` si elles n'ont pas été générées. */
  readonly fiches: { readonly email: Fiche | null; readonly logistique: Fiche | null };
}

export interface EtatDemo {
  /** Un dossier par ticket, dans l'ordre des identifiants. */
  readonly dossiers: readonly DossierDemo[];
  readonly casGuides: readonly string[];
  /** Décisions humaines, de la plus ancienne à la plus récente. */
  readonly journal: readonly Validation[];
}

const STATUTS = { APPROVED: 'approuve', REJECTED: 'refuse' } as const;

/** Relit tout l'état depuis le disque, sans rien écrire. */
export function lireEtatDemo(
  { casDir, referentielDir, sortieDir }: CheminsDemo = CHEMINS_DEMO,
  source: SourceBrouillons | null = null,
): EtatDemo {
  const referentiel = chargerReferentiel(referentielDir);
  const decisions = lireDecisions(sortieDir);
  const journal = lireValidations(sortieDir);
  const brouillons = source
    ? lireFichierBrouillons(source.fichier).filter((e) => e.execution_id === source.executionId)
    : [];

  const dossiers = chargerCas(casDir).map((ticket): DossierDemo => {
    const proposition = decisions.findLast((entree) => entree.cas_id === ticket.id);
    if (proposition?.statut !== 'accepte') {
      throw new ErreurDonnees(`${sortieDir} : aucune proposition à présenter pour ${ticket.id}`);
    }
    const validation =
      journal.findLast((v) => v.cas_id === ticket.id && v.execution_id === proposition.execution_id) ?? null;
    const fichiers = validation?.statut === 'APPROVED' ? validation.fichiers : [];
    const lireFiche = (dossier: 'emails' | 'logistique'): Fiche | null => {
      const relatif = `${dossier}/${ticket.id}.json`;
      return fichiers.includes(relatif) ? chargerJson(path.join(sortieDir, relatif), FicheSchema) : null;
    };
    return {
      ticket,
      faits: enrichir(ticket, referentiel),
      proposition,
      brouillon:
        brouillons.find((e) => e.cas_id === ticket.id && e.decision_execution_id === proposition.execution_id) ?? null,
      statut: validation ? STATUTS[validation.statut] : 'en_attente',
      validation,
      fiches: { email: lireFiche('emails'), logistique: lireFiche('logistique') },
    };
  });
  return { dossiers, casGuides: CAS_GUIDES, journal };
}
