import type { LlmProvider } from '../llm/provider.ts';
import type { SortieBrouillon } from '../schemas/brouillon.ts';
import type { DossierRedaction } from './dossier.ts';
import { redigerTrame } from './trame.ts';

/** Mode mock de la rédaction : la réponse type du dossier, au format attendu du modèle. */
export function creerMockBrouillon(dossier: DossierRedaction): LlmProvider {
  return {
    modele: 'trame',
    coutMaxEur: () => 0,
    generer: async () => {
      const sortie: SortieBrouillon = { corps: redigerTrame(dossier) ?? '', points_a_verifier: [] };
      return {
        contenu: JSON.stringify(sortie),
        complete: true,
        raisonArret: 'stop',
        tokensEntree: 0,
        tokensSortie: 0,
        coutEur: 0,
      };
    },
  };
}
