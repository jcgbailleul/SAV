import { readFileSync } from 'node:fs';
import path from 'node:path';
import { baliser } from '../agent/prompt.ts';
import { ErreurConfig, RACINE_PROJET } from '../config.ts';
import type { Ticket } from '../data/loader.ts';
import type { RequeteLlm } from '../llm/provider.ts';
import type { DossierRedaction } from './dossier.ts';

export const PROMPT_BROUILLON_VERSION = 'brouillon-v1';

export function chargerPromptBrouillon(): string {
  const fichier = `prompts/${PROMPT_BROUILLON_VERSION}.md`;
  try {
    return readFileSync(path.join(RACINE_PROJET, fichier), 'utf8');
  } catch (cause) {
    throw new ErreurConfig(`${fichier} : lecture impossible (${(cause as Error).message})`, { cause });
  }
}

/**
 * `messages` : défauts d'une première rédaction refusée, vide au premier appel. Seul le texte des constats
 * est accepté ici : leur code distinguerait les données d'un autre client, leur extrait les répéterait.
 */
export function construireRequeteBrouillon(
  systeme: string,
  ticket: Pick<Ticket, 'objet' | 'corps'>,
  dossier: DossierRedaction,
  messages: readonly string[] = [],
): RequeteLlm {
  return {
    systeme,
    utilisateur: [
      baliser('dossier_verifie', dossier),
      baliser('ticket_client', { objet: ticket.objet, corps: ticket.corps }),
      ...(messages.length > 0 ? [baliser('erreurs_a_corriger', [...new Set(messages)])] : []),
    ].join('\n\n'),
  };
}
