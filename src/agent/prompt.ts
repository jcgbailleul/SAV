import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ErreurConfig, RACINE_PROJET } from '../config.ts';
import type { Ticket } from '../data/loader.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import type { RequeteLlm } from '../llm/provider.ts';

/** Version utilisée sans option `--prompt`. */
export const PROMPT_VERSION = 'v2';

export function chargerPrompt(version: string = PROMPT_VERSION): string {
  // Contrôlé avant tout accès disque : la version sert à construire des chemins.
  if (!/^v\d+$/.test(version)) {
    throw new ErreurConfig(`Version de prompt invalide : « ${version} » (format attendu : v1, v2...).`);
  }
  try {
    return readFileSync(path.join(RACINE_PROJET, 'prompts', `${version}.md`), 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
    throw new ErreurConfig(`Version de prompt inconnue : prompts/${version}.md introuvable.`, { cause });
  }
}

/** `<` est échappé pour qu'un ticket ne puisse pas fermer sa balise et imiter des faits. */
export const baliser = (nom: string, donnees: unknown): string =>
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
