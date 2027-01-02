import { ErreurConfig } from '../config.ts';
import { demarrerServeur, PORT_DEFAUT } from '../demo/serveur.ts';
import type { OptionsServeur, ServeurDemo } from '../demo/serveur.ts';

// Commun à `demo` et `revue` : choix du port, ouverture et arrêt propre.

export function lirePort(valeur: string | undefined, usage: string): number {
  if (valeur === undefined) return PORT_DEFAUT;
  const port = /^\d{1,5}$/.test(valeur) ? Number(valeur) : NaN;
  // Sous 1024, les ports sont réservés au système ; 0 désigne un port libre.
  if (port !== 0 && !(port >= 1024 && port <= 65_535)) {
    throw new ErreurConfig(`--port : entier de 1024 à 65535 attendu, ou 0 pour un port libre.\n${usage}`);
  }
  return port;
}

async function ouvrir(options: OptionsServeur & { readonly port: number }): Promise<ServeurDemo> {
  try {
    return await demarrerServeur(options);
  } catch (cause) {
    const { code, message } = cause as NodeJS.ErrnoException;
    const raison = code === 'EADDRINUSE' ? 'déjà utilisé, en choisir un autre avec --port <N>' : message;
    throw new ErreurConfig(`Port ${options.port} indisponible : ${raison}`, { cause });
  }
}

/** Ouvre le serveur et le ferme sur Ctrl+C ou SIGTERM. */
export async function servir(
  options: OptionsServeur & { readonly port: number },
  messageArret: string,
): Promise<ServeurDemo> {
  const serveur = await ouvrir(options);
  const arreter = () => {
    console.log(messageArret);
    void serveur.fermer();
  };
  process.once('SIGINT', arreter);
  process.once('SIGTERM', arreter);
  return serveur;
}
