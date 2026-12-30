import { readFileSync } from 'node:fs';
import path from 'node:path';
import { RACINE_PROJET } from '../config.ts';
import type { Ticket } from '../data/loader.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import type { RequeteLlm } from '../llm/provider.ts';

export const PROMPT_VERSION = 'v1';

export function chargerPrompt(): string {
  return readFileSync(path.join(RACINE_PROJET, 'prompts', `${PROMPT_VERSION}.md`), 'utf8');
}

/** `<` est échappé pour qu'un ticket ne puisse pas fermer sa balise et imiter des faits. */
const baliser = (nom: string, donnees: unknown): string =>
  `<${nom}>\n${JSON.stringify(donnees, null, 2).replaceAll('<', '\\u003c')}\n</${nom}>`;

export function construireRequete(systeme: string, ticket: Ticket, faits: FaitsEnrichis): RequeteLlm {
  // L'identifiant du cas et les sources servent au journal, pas au jugement.
  const { cas_id: _casId, sources_consultees: _sources, ...faitsUtiles } = faits;
  return {
    systeme,
    utilisateur: [
      baliser('faits_verifies', faitsUtiles),
      baliser('ticket_client', { objet: ticket.objet, corps: ticket.corps }),
    ].join('\n\n'),
  };
}
