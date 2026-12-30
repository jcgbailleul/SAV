import type { Decision } from '../schemas/decision.ts';
import type { LlmProvider } from './provider.ts';

// Réponse fixe : le mock prouve le pipeline, pas la qualité des décisions.
const DECISION_NEUTRE: Decision = {
  categorie: 'A_QUALIFIER',
  niveau_mecontentement: 'faible',
  infos_manquantes: false,
  champs_manquants: [],
  type_action: 'DEMANDE_PRECISIONS',
  suggestion_logistique: false,
  justification: 'Réponse fixe du mode mock : le ticket n’a pas été analysé.',
};

export function creerMock(): LlmProvider {
  return {
    modele: 'mock',
    coutMaxEur: () => 0,
    generer: async () => ({
      contenu: JSON.stringify(DECISION_NEUTRE),
      complete: true,
      raisonArret: 'stop',
      tokensEntree: 0,
      tokensSortie: 0,
      coutEur: 0,
    }),
  };
}
