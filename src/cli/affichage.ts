import { PROMPT_VERSION } from '../agent/prompt.ts';
import type { ResultatCas } from '../agent/traiterCas.ts';

export function afficherResultat(casId: string, mode: string, resultat: ResultatCas): void {
  const { bilan } = resultat;
  console.log(
    `${casId} | ${mode} | ${bilan.modele} | prompt ${PROMPT_VERSION} | ${bilan.appels} appel(s) | ` +
      `${bilan.tokensEntree} + ${bilan.tokensSortie} tokens | ${bilan.coutEur.toFixed(6)} EUR max | ` +
      `${bilan.latenceMs} ms | ${resultat.statut}`,
  );
  if (resultat.statut === 'accepte') return;
  console.error(`${casId} : rejeté (${resultat.motif})`);
  for (const erreur of resultat.erreurs) console.error(`  - ${erreur}`);
}
