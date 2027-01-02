import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lireFichierBrouillons, lireFichierDecisions } from '../agent/journal.ts';
import { ErreurDonnees } from '../data/loader.ts';
import { chargerDecisions } from '../redaction/lots.ts';
import type { Lot } from '../redaction/lots.ts';
import type { EntreeBrouillon } from '../schemas/brouillon.ts';
import type { EntreeAcceptee } from '../schemas/journal.ts';
import { controlerSousDossiers, estDossierReel, lireEtatDemo } from './etat.ts';
import type { CheminsDemo, SourceBrouillons } from './etat.ts';

export interface Passage {
  readonly executionId: string;
  readonly mode: 'live' | 'mock';
  /** Décisions figées du lot, une par cas. */
  readonly decisions: readonly EntreeAcceptee[];
}

/** Incidents techniques : un passage qui en contient est écarté avant toute revue (grille, section 8). */
const INCIDENTS: readonly string[] = ['erreur_fournisseur', 'plafond_cout'];

export interface PassageTrouve {
  readonly executionId: string;
  readonly mode: 'live' | 'mock' | null;
  readonly debut: string;
  readonly cas: number;
  /** Tous les cas du lot sont présents, incident technique ou non. */
  readonly complet: boolean;
  readonly incident: boolean;
  /** Raison d'écarter le passage ; `null` s'il peut être relu. */
  readonly defaut: string | null;
}

function examinerPassage(
  executionId: string,
  entrees: readonly EntreeBrouillon[],
  decisionId: string,
  attendus: readonly string[],
): PassageTrouve {
  const modes = new Set(entrees.flatMap((e) => (e.statut === 'sans_objet' ? [] : [e.mode])));
  const cas = new Set(entrees.map((e) => e.cas_id));
  const incident = entrees.find((e) => e.statut === 'rejete' && INCIDENTS.includes(e.motif));
  const trouverDefaut = (): string | null => {
    if (entrees.some((e) => e.decision_execution_id !== decisionId)) return 'rédigé pour d’autres décisions';
    if (cas.size !== entrees.length) return 'plusieurs brouillons pour un même cas';
    if (entrees.some((e) => !attendus.includes(e.cas_id))) return 'cas étranger au lot';
    if (cas.size !== attendus.length) return `partiel, ${cas.size} cas sur ${attendus.length}`;
    if (modes.size !== 1) return 'mode live ou mock indéterminé';
    if (incident?.statut === 'rejete') return `incident technique (${incident.motif}, ${incident.cas_id})`;
    return null;
  };
  return {
    executionId,
    mode: modes.size === 1 ? [...modes][0]! : null,
    debut: entrees[0]!.debut,
    cas: cas.size,
    complet: attendus.every((id) => cas.has(id)),
    incident: incident !== undefined,
    defaut: trouverDefaut(),
  };
}

const decrirePassage = ({ executionId, mode, debut, cas, defaut }: PassageTrouve): string =>
  `  - ${executionId} | ${mode ?? 'mode inconnu'} | ${debut} | ${cas} cas | ${defaut ? `écarté : ${defaut}` : 'complet'}`;

/** Examine tous les passages de rédaction du lot, sans ouvrir aucun ticket. */
export function examinerPassages(
  lot: Pick<Lot, 'decisions' | 'executionId'>,
  lotDir: string,
): { readonly fichier: string; readonly casAttendus: readonly string[]; readonly passages: readonly PassageTrouve[] } {
  const fichier = path.join(lotDir, 'brouillons.jsonl');
  const entrees = lireFichierBrouillons(fichier);
  if (entrees.length === 0) throw new ErreurDonnees(`${fichier} : aucun brouillon, lancer d'abord « rediger »`);

  const casAttendus = [
    ...new Set(
      lireFichierDecisions(lot.decisions)
        .filter((e) => e.execution_id === lot.executionId)
        .map((e) => e.cas_id),
    ),
  ];
  if (casAttendus.length === 0) {
    throw new ErreurDonnees(`${lot.decisions} : passage ${lot.executionId} introuvable`);
  }
  const passages = [...Map.groupBy(entrees, (e) => e.execution_id)].map(([id, groupe]) =>
    examinerPassage(id, groupe, lot.executionId, casAttendus),
  );
  return { fichier, casAttendus, passages };
}

/**
 * Choisit le passage à relire, sans ouvrir aucun ticket. Par défaut, le seul passage live complet ;
 * un passage mock ou un choix entre plusieurs exige `executionId`. Un passage écarté ne peut jamais être relu.
 */
export function selectionnerPassage(
  lot: Pick<Lot, 'decisions' | 'executionId'>,
  lotDir: string,
  executionId?: string,
): Passage {
  const { fichier, casAttendus, passages } = examinerPassages(lot, lotDir);
  const refuser = (message: string): never => {
    throw new ErreurDonnees(`${message}\nPassages de ${fichier} :\n${passages.map(decrirePassage).join('\n')}`);
  };

  let choisi: PassageTrouve | undefined;
  if (executionId === undefined) {
    const candidats = passages.filter(({ mode, defaut }) => mode === 'live' && defaut === null);
    if (candidats.length === 0) refuser('Aucun passage live complet à relire ; un passage mock se choisit avec --execution.');
    if (candidats.length > 1) refuser('Plusieurs passages live complets : en choisir un avec --execution.');
    choisi = candidats[0];
  } else {
    choisi = passages.find((p) => p.executionId === executionId);
    if (!choisi) refuser(`Passage ${executionId} introuvable.`);
    if (choisi?.defaut) refuser(`Passage ${executionId} écarté : ${choisi.defaut}.`);
  }
  const { executionId: id, mode } = choisi!;
  return { executionId: id, mode: mode!, decisions: chargerDecisions(lot, casAttendus) };
}

/** Prépare `<lotDir>/<passage>/` au premier lancement ; une revue commencée est reprise, jamais effacée. */
export function initialiserRevue(
  lot: Pick<Lot, 'casDir' | 'decisions'>,
  lotDir: string,
  { executionId, decisions }: Passage,
  referentielDir: string,
): { readonly chemins: CheminsDemo; readonly brouillons: SourceBrouillons } {
  const sortieDir = path.join(lotDir, executionId);
  const chemins: CheminsDemo = { casDir: lot.casDir, referentielDir, source: lot.decisions, sortieDir };
  const brouillons: SourceBrouillons = { fichier: path.join(lotDir, 'brouillons.jsonl'), executionId };

  estDossierReel(lotDir);
  controlerSousDossiers(sortieDir);
  const copie = path.join(sortieDir, 'logs', 'decisions.jsonl');
  const contenu = decisions.map((entree) => `${JSON.stringify(entree)}\n`).join('');
  if (!existsSync(copie)) {
    mkdirSync(path.dirname(copie), { recursive: true });
    writeFileSync(copie, contenu, { encoding: 'utf8', flag: 'wx' });
  } else if (readFileSync(copie, 'utf8') !== contenu) {
    throw new ErreurDonnees(`${copie} : différent des décisions figées du lot, revue interrompue`);
  }

  // Un ticket manquant réduirait le lot en silence.
  const { dossiers } = lireEtatDemo(chemins, brouillons);
  if (dossiers.length !== decisions.length || dossiers.some(({ brouillon }) => brouillon === null)) {
    throw new ErreurDonnees(`${lot.casDir} : ${dossiers.length} ticket(s) pour ${decisions.length} décision(s) à relire`);
  }
  return { chemins, brouillons };
}
