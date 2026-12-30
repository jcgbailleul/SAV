import path from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';

export const RACINE_PROJET = path.resolve(import.meta.dirname, '..');

/** Configuration absente, invalide ou non disponible à ce stade de la v1. */
export class ErreurConfig extends Error {
  override name = 'ErreurConfig';
}

/** Kill switch actionné : arrêt volontaire, distinct d'une erreur de configuration. */
export class AgentDesactive extends Error {
  override name = 'AgentDesactive';
  constructor() {
    super('Kill switch actif (AGENT_ENABLED=false) : exécution interrompue.');
  }
}

/** Une variable vide (`CAS_DIR=`) équivaut à une variable absente. */
const videVersAbsent = (valeur: unknown) =>
  typeof valeur === 'string' && valeur.trim() === '' ? undefined : valeur;

const dossier = (defaut: string) =>
  z
    .preprocess(videVersAbsent, z.string().default(defaut))
    .transform((chemin) => path.resolve(RACINE_PROJET, chemin));

const EnvSchema = z.object({
  // Pas de tolérance ici : un kill switch vide ou mal orthographié doit bloquer.
  AGENT_ENABLED: z.enum(['true', 'false']).default('true'),
  LLM_MODE: z.preprocess(videVersAbsent, z.enum(['mock', 'live']).default('mock')),
  MAX_BATCH_COST_EUR: z.preprocess(videVersAbsent, z.coerce.number().nonnegative().default(0.6)),
  // Nombre total d'appels par cas, premier compris ; borne haute fixée par docs/mission.md.
  MAX_RETRIES: z.preprocess(videVersAbsent, z.coerce.number().int().min(1).max(2).default(2)),
  CAS_DIR: dossier('cas'),
  REFERENTIEL_DIR: dossier('data/referentiel'),
  OUTPUT_DIR: dossier('output'),
});

// Validé en mode live seulement : le mode mock ne dépend d'aucune de ces variables.
const EnvLiveSchema = z.object({
  LLM_PROVIDER: z.enum(['deepseek']),
  // Un caractère non imprimable ferait échouer l'en-tête HTTP avec la clé dans le message.
  LLM_API_KEY: z.string('clé absente').regex(/^[\x21-\x7e]+$/, 'clé absente ou mal formée'),
  LLM_MODEL: z.preprocess(videVersAbsent, z.enum(['deepseek-flash', 'deepseek-v4-pro']).default('deepseek-flash')),
  LLM_REASONING_EFFORT: z.preprocess(videVersAbsent, z.enum(['none', 'low']).default('none')),
});

export type ModeLlm = 'mock' | 'live';
export type ModeleLlm = z.infer<typeof EnvLiveSchema>['LLM_MODEL'];

export interface ConfigLlm {
  readonly cleApi: string;
  readonly modele: ModeleLlm;
  readonly raisonnement: 'none' | 'low';
}

export interface Config {
  readonly mode: ModeLlm;
  /** `null` en mode mock. */
  readonly llm: ConfigLlm | null;
  readonly maxBatchCostEur: number;
  readonly maxRetries: number;
  readonly casDir: string;
  readonly referentielDir: string;
  readonly outputDir: string;
}

function lireModeCli(args: readonly string[]): ModeLlm | undefined {
  let options: { mock?: boolean; live?: boolean };
  try {
    options = parseArgs({
      args: [...args],
      options: { mock: { type: 'boolean' }, live: { type: 'boolean' } },
    }).values;
  } catch (cause) {
    throw new ErreurConfig(`Arguments invalides : ${(cause as Error).message}`, { cause });
  }
  if (options.mock && options.live) {
    throw new ErreurConfig('Options --mock et --live incompatibles.');
  }
  if (options.live) return 'live';
  return options.mock ? 'mock' : undefined;
}

function lireConfigLlm(env: Readonly<Record<string, string | undefined>>): ConfigLlm {
  const resultat = EnvLiveSchema.safeParse(env);
  if (!resultat.success) {
    throw new ErreurConfig(`Configuration du mode live invalide :\n${z.prettifyError(resultat.error)}`);
  }
  const { LLM_API_KEY, LLM_MODEL, LLM_REASONING_EFFORT } = resultat.data;
  return { cleApi: LLM_API_KEY, modele: LLM_MODEL, raisonnement: LLM_REASONING_EFFORT };
}

/**
 * Construit la configuration. Priorité : option CLI, puis variable d'environnement, puis défaut.
 * Le kill switch est évalué avant tout le reste.
 */
export function chargerConfig(
  env: Readonly<Record<string, string | undefined>>,
  args: readonly string[] = [],
): Config {
  if (env['AGENT_ENABLED'] === 'false') throw new AgentDesactive();

  const resultat = EnvSchema.safeParse(env);
  if (!resultat.success) {
    throw new ErreurConfig(`Configuration invalide :\n${z.prettifyError(resultat.error)}`);
  }

  const mode = lireModeCli(args) ?? resultat.data.LLM_MODE;
  return {
    mode,
    llm: mode === 'live' ? lireConfigLlm(env) : null,
    maxBatchCostEur: resultat.data.MAX_BATCH_COST_EUR,
    maxRetries: resultat.data.MAX_RETRIES,
    casDir: resultat.data.CAS_DIR,
    referentielDir: resultat.data.REFERENTIEL_DIR,
    outputDir: resultat.data.OUTPUT_DIR,
  };
}
