import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { ErreurDonnees } from '../data/loader.ts';
import { EntreeBrouillonSchema } from '../schemas/brouillon.ts';
import type { EntreeBrouillon } from '../schemas/brouillon.ts';
import {
  EntreeJournalSchema,
  LONGUEUR_MAX_SORTIE_BRUTE,
  RejetSchema,
  ValidationSchema,
} from '../schemas/journal.ts';
import type { EntreeJournal, Rejet, Validation } from '../schemas/journal.ts';

const JOURNAUX = {
  rejets: RejetSchema,
  decisions: EntreeJournalSchema,
  validations: ValidationSchema,
} as const;
type NomJournal = keyof typeof JOURNAUX;

const cheminJournal = (outputDir: string, nom: NomJournal): string =>
  path.join(outputDir, 'logs', `${nom}.jsonl`);

export const tronquerSortie = (sortie: string): string => sortie.slice(0, LONGUEUR_MAX_SORTIE_BRUTE);

/** Valide l'entrée puis l'ajoute au fichier ; n'écrit rien si elle est non conforme. */
function ajouterLigne<S extends z.ZodType>(fichier: string, schema: S, entree: z.input<S>): string {
  const ligne = JSON.stringify(schema.parse(entree));
  mkdirSync(path.dirname(fichier), { recursive: true });
  appendFileSync(fichier, `${ligne}\n`, 'utf8');
  return fichier;
}

const ajouter = <N extends NomJournal>(outputDir: string, nom: N, entree: z.input<(typeof JOURNAUX)[N]>): string =>
  ajouterLigne(cheminJournal(outputDir, nom), JOURNAUX[nom], entree);

/** Relit un journal, vide s'il n'existe pas. Une seule ligne non conforme interrompt la lecture. */
function lire<S extends z.ZodType>(fichier: string, schema: S): z.output<S>[] {
  if (!existsSync(fichier)) return [];
  return readFileSync(fichier, 'utf8')
    .split('\n')
    .flatMap((ligne, index) => {
      if (ligne === '') return [];
      try {
        return [schema.parse(JSON.parse(ligne))];
      } catch (cause) {
        throw new ErreurDonnees(`${fichier}:${index + 1} : entrée de journal non conforme`, { cause });
      }
    });
}

/** Ajoute un rejet à `<outputDir>/logs/rejets.jsonl` et renvoie le chemin du fichier. */
export function journaliserRejet(
  outputDir: string,
  rejet: Pick<Rejet, 'cas_id' | 'motif' | 'sortie_brute'> & { readonly erreurs: readonly string[] },
): string {
  return ajouter(outputDir, 'rejets', {
    statut: 'rejet',
    // Heure réelle de l'événement : n'intervient dans aucun calcul de délai.
    horodatage: new Date().toISOString(),
    cas_id: rejet.cas_id,
    motif: rejet.motif,
    erreurs: [...rejet.erreurs],
    sortie_brute: tronquerSortie(rejet.sortie_brute),
  });
}

export const journaliserDecision = (outputDir: string, entree: EntreeJournal): string =>
  ajouter(outputDir, 'decisions', entree);

export const journaliserValidation = (outputDir: string, validation: Validation): string =>
  ajouter(outputDir, 'validations', validation);

export const lireFichierDecisions = (fichier: string): EntreeJournal[] => lire(fichier, EntreeJournalSchema);

export const lireDecisions = (outputDir: string): EntreeJournal[] =>
  lireFichierDecisions(cheminJournal(outputDir, 'decisions'));

export const lireValidations = (outputDir: string): Validation[] =>
  lire(cheminJournal(outputDir, 'validations'), ValidationSchema);

const cheminBrouillons = (revueDir: string): string => path.join(revueDir, 'brouillons.jsonl');

/** Ajoute à `<revueDir>/brouillons.jsonl`, hors de `logs/` ; les passages s'y distinguent par `execution_id`. */
export const journaliserBrouillon = (revueDir: string, entree: EntreeBrouillon): string =>
  ajouterLigne(cheminBrouillons(revueDir), EntreeBrouillonSchema, entree);

export const lireFichierBrouillons = (fichier: string): EntreeBrouillon[] => lire(fichier, EntreeBrouillonSchema);

export const lireBrouillons = (revueDir: string): EntreeBrouillon[] => lireFichierBrouillons(cheminBrouillons(revueDir));

/** Dernier brouillon rédigé pour cette décision précise, tous passages confondus. */
export const trouverBrouillon = (
  revueDir: string,
  { cas_id, execution_id }: Pick<EntreeJournal, 'cas_id' | 'execution_id'>,
): EntreeBrouillon | undefined =>
  lireBrouillons(revueDir).findLast((e) => e.cas_id === cas_id && e.decision_execution_id === execution_id);

export interface LigneNonConforme {
  /** Numéro de ligne dans decisions.jsonl. */
  readonly ligne: number;
  readonly erreur: string;
  /** `false` seulement si la ligne est lisible et marquée comme rejetée. */
  readonly presentee: boolean;
}

export interface LotJournalise {
  readonly entrees: readonly EntreeJournal[];
  readonly nonConformes: readonly LigneNonConforme[];
}

/** Relit un lot en recensant les lignes non conformes, là où `lireDecisions` s'interrompt. */
export function lireLot(outputDir: string, executionId: string): LotJournalise {
  const fichier = cheminJournal(outputDir, 'decisions');
  const entrees: EntreeJournal[] = [];
  const nonConformes: LigneNonConforme[] = [];
  if (!existsSync(fichier)) return { entrees, nonConformes };

  for (const [index, ligne] of readFileSync(fichier, 'utf8').split('\n').entries()) {
    // Recherche textuelle : une ligne illisible du lot doit aussi être comptée.
    if (!ligne.includes(executionId)) continue;
    let brut: unknown;
    try {
      brut = JSON.parse(ligne);
    } catch (cause) {
      nonConformes.push({ ligne: index + 1, erreur: (cause as Error).message, presentee: true });
      continue;
    }
    const resultat = EntreeJournalSchema.safeParse(brut);
    if (resultat.success) {
      if (resultat.data.execution_id === executionId) entrees.push(resultat.data);
      continue;
    }
    nonConformes.push({
      ligne: index + 1,
      erreur: resultat.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`).join(' ; '),
      presentee: (brut as { statut?: unknown } | null)?.statut !== 'rejete',
    });
  }
  return { entrees, nonConformes };
}
