import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LOTS } from '../src/redaction/lots.ts';
import { assembler, redigerTrame } from '../src/redaction/trame.ts';
import type { EntreeBrouillon } from '../src/schemas/brouillon.ts';
import type { Decision } from '../src/schemas/decision.ts';
import { CAS, preparer } from './brouillon-aide.ts';

// Passages de rédaction fabriqués sur le lot initial : aucun appel au modèle.

export const PASSAGE = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
export const AUTRE = '3f0b8a52-6c1d-4e7a-9b8f-2d5c7e1a4b60';
export const SECRET = 'SORTIE-BRUTE-SECRETE';

export const trameDe = (casId: string, modifications: Partial<Decision> = {}): string =>
  redigerTrame(preparer(casId, modifications).dossier)!;
/** Distinct de la réponse type, pour ne pas confondre les deux origines. */
export const corpsModele = (casId: string): string => `${trameDe(casId)}\n\nNous restons à votre écoute.`;

interface Variantes {
  readonly executionId?: string;
  readonly mode?: 'live' | 'mock';
  readonly rejetes?: readonly string[];
  readonly motif?: 'controle_brouillon' | 'erreur_fournisseur' | 'plafond_cout';
}

/** Un brouillon par cas ; `cas-26`, classé sans suite, est toujours sans objet. */
export function creerPassage(
  casIds: readonly string[] = CAS,
  { executionId = PASSAGE, mode = 'live', rejetes = [], motif = 'controle_brouillon' }: Variantes = {},
): EntreeBrouillon[] {
  return casIds.map((casId): EntreeBrouillon => {
    const { ticket, faits, decision } = preparer(casId);
    const identite = {
      execution_id: executionId,
      decision_execution_id: LOTS.initial.executionId,
      cas_id: casId,
      debut: '2027-01-02T10:00:00.000Z',
      fin: '2027-01-02T10:00:01.000Z',
    };
    if (decision.type_action === 'CLASSEMENT_SANS_SUITE') {
      return { statut: 'sans_objet', ...identite, appels: 0, tokens_entree: 0, tokens_sortie: 0, cout_eur: 0 };
    }
    const appel = {
      latence_ms: 1, mode, prompt_version: 'brouillon-v1', modele: 'test',
      tokens_entree: 0, tokens_sortie: 0, cout_eur: 0, appels: 1,
    };
    if (rejetes.includes(casId)) {
      return {
        statut: 'rejete', ...identite, ...appel, motif,
        erreurs: [`appel 1 : json invalide « ${SECRET} »`, `appel 2 : contact : interdit (« ${SECRET} »)`],
        sortie_brute: SECRET,
      };
    }
    return {
      statut: 'accepte', ...identite, ...appel,
      brouillon: assembler(ticket, faits.client, corpsModele(casId)),
      points_a_verifier: [`Vérifier ${casId}`], avertissements: [], erreurs_premier_appel: [SECRET],
    };
  });
}

export function ecrireBrouillons(fichier: string, entrees: readonly EntreeBrouillon[]): void {
  mkdirSync(path.dirname(fichier), { recursive: true });
  writeFileSync(fichier, entrees.map((e) => `${JSON.stringify(e)}\n`).join(''));
}
