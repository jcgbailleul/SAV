import { readFileSync } from 'node:fs';
import path from 'node:path';
import { RACINE_PROJET } from '../src/config.ts';
import { chargerCas, chargerReferentiel } from '../src/data/loader.ts';
import type { Ticket } from '../src/data/loader.ts';
import { enrichir } from '../src/enrichissement/enrichir.ts';
import type { FaitsEnrichis } from '../src/enrichissement/enrichir.ts';
import { controlerBrouillon } from '../src/redaction/controler.ts';
import type { Origine } from '../src/redaction/controler.ts';
import { filtrer } from '../src/redaction/dossier.ts';
import type { DossierRedaction } from '../src/redaction/dossier.ts';
import type { ResultatControle } from '../src/schemas/brouillon.ts';
import type { Decision } from '../src/schemas/decision.ts';
import { EntreeJournalSchema } from '../src/schemas/journal.ts';

// Lot initial et décisions v2 publiées : aucune réponse attendue n'est lue.
export const referentiel = chargerReferentiel(path.join(RACINE_PROJET, 'data/referentiel'));
const tickets = chargerCas(path.join(RACINE_PROJET, 'cas'));

const decisions = new Map(
  readFileSync(path.join(RACINE_PROJET, 'data/demo/decisions-v2.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((ligne) => EntreeJournalSchema.parse(JSON.parse(ligne)))
    .flatMap((entree) => (entree.statut === 'accepte' ? [[entree.cas_id, entree.decision] as const] : [])),
);

export const CAS = tickets.map(({ id }) => id);

export interface Situation {
  readonly ticket: Ticket;
  readonly faits: FaitsEnrichis;
  readonly decision: Decision;
  readonly dossier: DossierRedaction;
}

/** Situation d'un cas du lot initial, avec sa décision v2 ou une variante. */
export function preparer(casId: string, modifications: Partial<Decision> = {}, retouche: Partial<Ticket> = {}): Situation {
  const original = tickets.find(({ id }) => id === casId);
  const initiale = decisions.get(casId);
  if (!original || !initiale) throw new Error(`${casId} absent du lot initial`);
  const ticket = { ...original, ...retouche };
  const decision = { ...initiale, ...modifications };
  const faits = enrichir(ticket, referentiel);
  return { ticket, faits, decision, dossier: filtrer(faits, decision, ticket) };
}

export const controler = (
  corps: string,
  { ticket, dossier }: Situation,
  origine: Origine = 'modele',
  prompt?: string,
): ResultatControle => controlerBrouillon(corps, { origine, dossier, ticket, referentiel, prompt });

export const codes = (constats: ResultatControle['erreurs']): string[] => [...new Set(constats.map(({ code }) => code))];
