import { ErreurConfig } from '../config.ts';

/**
 * Isole `--prompt <version>` des autres arguments. Ceux-ci sont rendus tels quels dans `reste` :
 * leur analyse stricte, qui rejette toute option inconnue, revient à l'appelant.
 */
export function extrairePrompt(args: readonly string[]): { version: string | undefined; reste: string[] } {
  const reste: string[] = [];
  let version: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    let valeur: string | undefined;
    if (arg === '--prompt') {
      i += 1;
      valeur = args[i];
    } else if (arg.startsWith('--prompt=')) {
      valeur = arg.slice('--prompt='.length);
    } else {
      reste.push(arg);
      continue;
    }
    if (!valeur || valeur.startsWith('-')) {
      throw new ErreurConfig('--prompt : version attendue, par exemple --prompt v2.');
    }
    if (version !== undefined) throw new ErreurConfig('--prompt : une seule version à la fois.');
    version = valeur;
  }
  return { version, reste };
}
