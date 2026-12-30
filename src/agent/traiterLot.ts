import type { Referentiel, Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import { traiterCas } from './traiterCas.ts';
import type { Contexte, ResultatCas } from './traiterCas.ts';

/** Traite les tickets un par un, dans l'ordre, sous un même `execution_id` et un même budget. */
export async function traiterLot(
  tickets: readonly Ticket[],
  referentiel: Referentiel,
  contexte: Contexte,
  surResultat: (ticket: Ticket, resultat: ResultatCas) => void,
): Promise<ResultatCas[]> {
  const resultats: ResultatCas[] = [];
  for (const ticket of tickets) {
    const resultat = await traiterCas(ticket, enrichir(ticket, referentiel), contexte);
    surResultat(ticket, resultat);
    resultats.push(resultat);
  }
  return resultats;
}
