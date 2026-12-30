import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { LONGUEUR_MAX_SORTIE_BRUTE, RejetSchema } from '../schemas/journal.ts';
import type { Rejet } from '../schemas/journal.ts';

/** Ajoute un rejet à `<outputDir>/logs/rejets.jsonl` et renvoie le chemin du fichier. */
export function journaliserRejet(
  outputDir: string,
  rejet: Pick<Rejet, 'cas_id' | 'motif' | 'sortie_brute'> & { readonly erreurs: readonly string[] },
): string {
  const entree = RejetSchema.parse({
    statut: 'rejet',
    // Heure réelle de l'événement : n'intervient dans aucun calcul de délai.
    horodatage: new Date().toISOString(),
    cas_id: rejet.cas_id,
    motif: rejet.motif,
    erreurs: rejet.erreurs,
    sortie_brute: rejet.sortie_brute.slice(0, LONGUEUR_MAX_SORTIE_BRUTE),
  });
  const fichier = path.join(outputDir, 'logs', 'rejets.jsonl');
  mkdirSync(path.dirname(fichier), { recursive: true });
  appendFileSync(fichier, `${JSON.stringify(entree)}\n`, 'utf8');
  return fichier;
}
