import { existsSync } from 'node:fs';
import path from 'node:path';
import { lireFichierDecisions } from '../agent/journal.ts';
import { ErreurConfig, RACINE_PROJET } from '../config.ts';
import { ErreurDonnees } from '../data/loader.ts';
import type { EntreeAcceptee } from '../schemas/journal.ts';

// Sources figées par docs/grille-brouillons.md, section 1 : elles ne dépendent d'aucune option.

export interface Lot {
  readonly casDir: string;
  readonly decisions: string;
  /** Passage imposé : le journal peut en contenir plusieurs pour un même cas. */
  readonly executionId: string;
}

export const LOTS = {
  initial: {
    casDir: path.join(RACINE_PROJET, 'cas'),
    decisions: path.join(RACINE_PROJET, 'data/demo/decisions-v2.jsonl'),
    executionId: '421788a1-1db1-4b52-8367-8f52e88217e2',
  },
  'hors-echantillon': {
    casDir: path.join(RACINE_PROJET, 'cas-hors-echantillon'),
    decisions: path.join(RACINE_PROJET, 'output/logs/decisions.jsonl'),
    executionId: 'd17ae542-665f-4c15-bafa-48b45e04a52c',
  },
} as const satisfies Record<string, Lot>;
export type NomLot = keyof typeof LOTS;

export const estNomLot = (nom: string): nom is NomLot => Object.hasOwn(LOTS, nom);

/** Seuls cas admis pour régler le prompt (grille, section 8). */
export const CAS_GUIDES: readonly string[] = ['cas-01', 'cas-05', 'cas-09', 'cas-11', 'cas-23', 'cas-30'];

/** Verrou provisoire : avant le gel du prompt, un passage live hors réglage entamerait la mesure. */
export function verifierLive(nomLot: NomLot, cible: string): void {
  if (nomLot === 'initial' && (cible === 'guides' || CAS_GUIDES.includes(cible))) return;
  throw new ErreurConfig(
    `--live refusé pour « ${cible} » (lot ${nomLot}) : avant le gel du prompt, seuls les cas guidés du lot initial sont admis ` +
      `(guides, ${CAS_GUIDES.join(', ')}).`,
  );
}

/** Une décision acceptée par cas demandé, dans l'ordre ; toute anomalie interrompt avant le premier appel. */
export function chargerDecisions(
  { decisions, executionId }: Pick<Lot, 'decisions' | 'executionId'>,
  casIds: readonly string[],
): EntreeAcceptee[] {
  if (!existsSync(decisions)) throw new ErreurDonnees(`${decisions} : journal des décisions introuvable`);
  const passage = lireFichierDecisions(decisions).filter((entree) => entree.execution_id === executionId);
  return casIds.map((casId) => {
    const trouvees = passage.filter((entree) => entree.cas_id === casId);
    const [entree] = trouvees;
    if (!entree || trouvees.length > 1) {
      throw new ErreurDonnees(
        `${decisions} : ${trouvees.length} décision(s) pour ${casId} dans le passage ${executionId}, une seule attendue`,
      );
    }
    if (entree.statut !== 'accepte') {
      throw new ErreurDonnees(`${decisions} : décision rejetée pour ${casId} dans le passage ${executionId}`);
    }
    return entree;
  });
}
