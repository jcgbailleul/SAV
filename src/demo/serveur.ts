import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { RACINE_PROJET } from '../config.ts';
import { chargerReferentiel } from '../data/loader.ts';
import { MotifRefusSchema, VALIDATEURS } from '../schemas/journal.ts';
import {
  appliquerValidation,
  controlerModification,
  ErreurControle,
  ErreurValidation,
  ModificationsSchema,
} from '../validation/dispatchSimule.ts';
import type { OptionsValidation } from '../validation/dispatchSimule.ts';
import { CHEMINS_DEMO, lireEtatDemo, reinitialiserDemo } from './etat.ts';
import type { CheminsDemo, DossierDemo } from './etat.ts';
import { presenterErreur, presenterFaits } from './presenter.ts';

/** Jamais configurable : la démo ne doit pas être joignable depuis le réseau. */
const HOTE = '127.0.0.1';
export const PORT_DEFAUT = 3000;
export const TAILLE_MAX_CORPS = 16 * 1024;

const ENTETES_SECURITE = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
} as const;

/** Liste fermée : aucun nom de fichier ne vient jamais de la requête. */
const ASSETS = new Map([
  ['/', { fichier: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/app.css', { fichier: 'app.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { fichier: 'app.js', type: 'text/javascript; charset=utf-8' }],
]);

const ROUTE_CAS = /^\/api\/cas\/([^/]+)\/(controler|approuver|rejeter)$/;

const CorpsVideSchema = z.strictObject({});
// Enveloppes seulement (400) : le contenu est validé ensuite, avec ses propres motifs (422).
const CorpsModificationsSchema = z.strictObject({
  modifications: z.record(z.string(), z.unknown()).optional(),
});
const CorpsApprobationSchema = CorpsModificationsSchema.extend({ validateur: z.unknown().optional() });
const CorpsRejetSchema = z.strictObject({ motif: z.unknown().optional(), validateur: z.unknown().optional() });
const ValidateurSchema = z.object({ validateur: z.enum(VALIDATEURS).optional() });
const RejetSchema = z.object({ motif: MotifRefusSchema, ...ValidateurSchema.shape });

const TYPES_FR: Readonly<Record<string, string>> = {
  string: 'texte attendu',
  boolean: 'true ou false attendu',
  object: 'objet JSON attendu',
  record: 'objet JSON attendu',
};

/** Remplace les messages par défaut de Zod, en anglais ; ceux écrits dans les schémas restent prioritaires. */
const traduireProbleme: z.core.$ZodErrorMap = (probleme) => {
  switch (probleme.code) {
    case 'invalid_type':
      return probleme.input === undefined ? 'obligatoire' : (TYPES_FR[probleme.expected] ?? 'valeur invalide');
    case 'invalid_value':
      return `valeur invalide, attendu : ${probleme.values.join(', ')}`;
    case 'too_small':
      return 'ne doit pas être vide';
    case 'too_big':
      return `${probleme.maximum} caractères maximum`;
    case 'unrecognized_keys':
      return `champ non autorisé : ${probleme.keys.join(', ')}`;
    default:
      return 'valeur invalide';
  }
};

type Saisie<T> = { readonly valide: true; readonly donnees: T } | { readonly valide: false; readonly erreurs: string[] };

/** Valide une saisie ; les erreurs sont en français, prêtes à être affichées. */
function validerSaisie<S extends z.ZodType>(schema: S, brut: unknown): Saisie<z.output<S>> {
  const resultat = schema.safeParse(brut, { error: traduireProbleme });
  if (resultat.success) return { valide: true, donnees: resultat.data };
  return {
    valide: false,
    erreurs: resultat.error.issues.map(({ path: champ, message }) =>
      champ.length > 0 ? `${champ.join('.')} : ${message}` : message,
    ),
  };
}

/** Requête refusée ; `erreurs` est renvoyé tel quel au client. */
class ErreurHttp extends Error {
  override name = 'ErreurHttp';
  readonly statut: number;
  readonly erreurs: readonly string[];
  readonly entetes: OutgoingHttpHeaders;
  constructor(statut: number, erreurs: readonly string[], entetes: OutgoingHttpHeaders = {}) {
    super(erreurs.join(' ; '));
    this.statut = statut;
    this.erreurs = erreurs;
    this.entetes = entetes;
  }
}

interface Reponse {
  readonly statut: number;
  readonly type: string;
  readonly contenu: string | Buffer;
  readonly entetes?: OutgoingHttpHeaders;
}

const json = (donnees: unknown, statut = 200, entetes: OutgoingHttpHeaders = {}): Reponse => ({
  statut,
  type: 'application/json; charset=utf-8',
  contenu: JSON.stringify(donnees),
  entetes,
});

/** Protège du DNS rebinding (`Host`) et des requêtes émises par un autre site (`Origin`). */
function controlerProvenance({ method, headers, socket }: IncomingMessage): void {
  const { host, origin } = headers;
  if (host !== `127.0.0.1:${socket.localPort}` && host !== `localhost:${socket.localPort}`) {
    throw new ErreurHttp(403, ['En-tête Host refusé']);
  }
  // Un navigateur envoie toujours Origin sur un POST : son absence est refusée aussi.
  if (method === 'POST' && origin !== `http://${host}`) {
    throw new ErreurHttp(403, ['En-tête Origin absent ou refusé']);
  }
}

function exigerMethode({ method }: IncomingMessage, attendue: 'GET' | 'POST'): void {
  if (method !== attendue) throw new ErreurHttp(405, [`Méthode ${attendue} attendue`], { Allow: attendue });
}

/** Accumule au plus `TAILLE_MAX_CORPS` octets ; au-delà, la lecture s'arrête et la connexion est fermée. */
function lireOctets(requete: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const tropGrand = () =>
      reject(new ErreurHttp(413, [`Corps limité à ${TAILLE_MAX_CORPS} octets`], { Connection: 'close' }));
    if (Number(requete.headers['content-length'] ?? 0) > TAILLE_MAX_CORPS) {
      tropGrand();
      return;
    }
    const morceaux: Buffer[] = [];
    let taille = 0;
    const accumuler = (morceau: Buffer) => {
      taille += morceau.length;
      if (taille <= TAILLE_MAX_CORPS) {
        morceaux.push(morceau);
        return;
      }
      requete.off('data', accumuler);
      requete.pause();
      tropGrand();
    };
    requete.on('data', accumuler);
    requete.on('end', () => resolve(Buffer.concat(morceaux)));
    requete.on('error', reject);
  });
}

/** Un corps absent équivaut à un objet vide. */
async function lireCorps<S extends z.ZodType>(requete: IncomingMessage, schema: S): Promise<z.output<S>> {
  const { headers } = requete;
  let brut: unknown = {};
  if (headers['transfer-encoding'] !== undefined || Number(headers['content-length'] ?? 0) > 0) {
    if (headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      throw new ErreurHttp(415, ['Content-Type: application/json attendu']);
    }
    const octets = await lireOctets(requete);
    try {
      brut = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(octets));
    } catch {
      throw new ErreurHttp(400, ['JSON invalide']);
    }
  }
  const saisie = validerSaisie(schema, brut);
  if (!saisie.valide) throw new ErreurHttp(400, saisie.erreurs);
  return saisie.donnees;
}

type File = <T>(tache: () => T | Promise<T>) => Promise<T>;

/** Exécute les mutations une par une, dans leur ordre d'arrivée ; un échec ne bloque pas les suivantes. */
function creerFile(): File {
  let derniere: Promise<unknown> = Promise.resolve();
  return (tache) => {
    const resultat = derniere.then(tache);
    derniere = resultat.catch(() => undefined);
    return resultat;
  };
}

interface Contexte {
  readonly chemins: CheminsDemo;
  readonly publicDir: string;
  /** Passage obligé de tout ce qui écrit dans le dossier de la démo. */
  readonly enFile: File;
}

const presenterDossier = (dossier: DossierDemo) => ({ ...dossier, faits: presenterFaits(dossier.faits) });

const lireEtatPresente = (chemins: CheminsDemo) => {
  const etat = lireEtatDemo(chemins);
  return { ...etat, dossiers: etat.dossiers.map(presenterDossier) };
};

function trouverDossier(chemins: CheminsDemo, casId: string): DossierDemo {
  const dossier = lireEtatDemo(chemins).dossiers.find(({ ticket }) => ticket.id === casId);
  if (!dossier) throw new ErreurHttp(404, ['Cas inconnu']);
  return dossier;
}

/** À exécuter dans la file : l'état est relu juste avant d'écrire. Un cas déjà décidé prime sur une saisie invalide. */
function decider(
  chemins: CheminsDemo,
  casId: string,
  choix: 'APPROVED' | 'REJECTED',
  lireOptions: () => OptionsValidation,
): Reponse {
  const { ticket, statut } = trouverDossier(chemins, casId);
  if (statut !== 'en_attente') {
    throw new ErreurHttp(409, [`${casId} : déjà ${statut === 'approuve' ? 'approuvé' : 'rejeté'}`]);
  }
  const referentiel = chargerReferentiel(chemins.referentielDir);
  const { validation } = appliquerValidation(choix, ticket, referentiel, chemins.sortieDir, lireOptions());
  return json({ validation, dossier: presenterDossier(trouverDossier(chemins, casId)) });
}

function exigerSaisie<S extends z.ZodType>(schema: S, brut: unknown): z.output<S> {
  const saisie = validerSaisie(schema, brut);
  if (!saisie.valide) throw new ErreurHttp(422, saisie.erreurs.map(presenterErreur));
  return saisie.donnees;
}

async function traiterCas(
  requete: IncomingMessage,
  { chemins, enFile }: Contexte,
  casId: string,
  action: string,
): Promise<Reponse> {
  const { ticket, faits, proposition } = trouverDossier(chemins, casId);

  // Le corps est lu hors de la file : un client lent ne bloque pas les autres requêtes.
  if (action === 'rejeter') {
    const corps = await lireCorps(requete, CorpsRejetSchema);
    // Le schéma du journal laisse le motif optionnel ; l'interface, elle, l'exige.
    return enFile(() => decider(chemins, casId, 'REJECTED', () => exigerSaisie(RejetSchema, corps)));
  }

  if (action === 'approuver') {
    const { modifications = {}, validateur } = await lireCorps(requete, CorpsApprobationSchema);
    return enFile(() =>
      decider(chemins, casId, 'APPROVED', () => ({
        ...exigerSaisie(ValidateurSchema, { validateur }),
        modifications: exigerSaisie(ModificationsSchema, modifications),
      })),
    );
  }
  const { modifications = {} } = await lireCorps(requete, CorpsModificationsSchema);
  const saisie = validerSaisie(ModificationsSchema, modifications);
  if (!saisie.valide) return json({ valide: false, erreurs: saisie.erreurs.map(presenterErreur), avertissements: [] });
  const { erreurs, avertissements } = controlerModification(proposition.decision, saisie.donnees, ticket, faits);
  return json({ valide: erreurs.length === 0, erreurs: erreurs.map(presenterErreur), avertissements });
}

function lireAsset(publicDir: string, { fichier, type }: { fichier: string; type: string }): Reponse {
  try {
    return { statut: 200, type, contenu: readFileSync(path.join(publicDir, fichier)) };
  } catch (erreur) {
    if ((erreur as NodeJS.ErrnoException).code !== 'ENOENT') throw erreur;
    throw new ErreurHttp(404, ['Fichier absent']);
  }
}

async function router(
  requete: IncomingMessage,
  chemin: string,
  contexte: Contexte,
): Promise<Reponse> {
  const { chemins, publicDir, enFile } = contexte;
  controlerProvenance(requete);

  const asset = ASSETS.get(chemin);
  if (asset) {
    exigerMethode(requete, 'GET');
    return lireAsset(publicDir, asset);
  }
  if (chemin === '/api/etat') {
    exigerMethode(requete, 'GET');
    return json(lireEtatPresente(chemins));
  }
  if (chemin === '/api/demo/reinitialiser') {
    exigerMethode(requete, 'POST');
    await lireCorps(requete, CorpsVideSchema);
    return enFile(() => {
      reinitialiserDemo(chemins);
      return json(lireEtatPresente(chemins));
    });
  }
  const [, casId, action] = ROUTE_CAS.exec(chemin) ?? [];
  if (casId === undefined || action === undefined) throw new ErreurHttp(404, ['Route inconnue']);
  exigerMethode(requete, 'POST');
  return traiterCas(requete, contexte, casId, action);
}

function traduireErreur(erreur: unknown): Reponse {
  if (erreur instanceof ErreurHttp) return json({ erreurs: erreur.erreurs }, erreur.statut, erreur.entetes);
  if (erreur instanceof ErreurControle) return json({ erreurs: erreur.erreurs.map(presenterErreur) }, 422);
  if (erreur instanceof ErreurValidation) return json({ erreurs: [erreur.message] }, 409);
  // Le détail peut contenir des chemins locaux : il reste dans le terminal.
  console.error(erreur);
  return json({ erreurs: ['Erreur interne : voir le terminal de la démo'] }, 500);
}

export interface OptionsServeur {
  /** `0` laisse le système choisir un port libre. */
  readonly port?: number;
  readonly publicDir?: string;
  /** Dossier de l'état de la démo, déjà préparé par initialiserDemo(). */
  readonly outputDir?: string;
  readonly casDir?: string;
}

export interface ServeurDemo {
  readonly adresse: AddressInfo;
  readonly url: string;
  /** Ferme le port et toutes les connexions ouvertes. */
  readonly fermer: () => Promise<void>;
}

/** Ouvre le port ; la promesse échoue si celui-ci est indisponible. */
export async function demarrerServeur({
  port = PORT_DEFAUT,
  publicDir = path.join(RACINE_PROJET, 'src/demo/public'),
  outputDir = CHEMINS_DEMO.sortieDir,
  casDir = CHEMINS_DEMO.casDir,
}: OptionsServeur = {}): Promise<ServeurDemo> {
  const contexte: Contexte = {
    chemins: { ...CHEMINS_DEMO, casDir, sortieDir: outputDir },
    publicDir,
    enFile: creerFile(),
  };

  const repondre = async (requete: IncomingMessage, reponse: ServerResponse): Promise<void> => {
    const chemin = (requete.url ?? '').split('?')[0] ?? '';
    const resultat = await router(requete, chemin, contexte).catch((erreur: unknown) =>
      // Client parti en cours d'envoi : plus personne à qui répondre.
      requete.errored ? null : traduireErreur(erreur),
    );
    if (!resultat) return;
    reponse.writeHead(resultat.statut, {
      ...ENTETES_SECURITE,
      ...(chemin.startsWith('/api/') ? { 'Cache-Control': 'no-store' } : {}),
      ...resultat.entetes,
      'Content-Type': resultat.type,
      'Content-Length': Buffer.byteLength(resultat.contenu),
    });
    reponse.end(resultat.contenu);
  };

  // requireHostHeader désactivé : un Host absent reçoit ainsi notre 403, avec les en-têtes de sécurité.
  const serveur = createServer({ requireHostHeader: false, requestTimeout: 10_000 }, (requete, reponse) => {
    void repondre(requete, reponse);
  });
  await new Promise<void>((resolve, reject) => {
    serveur.once('error', reject);
    serveur.listen(port, HOTE, () => {
      serveur.off('error', reject);
      resolve();
    });
  });

  const adresse = serveur.address() as AddressInfo;
  return {
    adresse,
    url: `http://${HOTE}:${adresse.port}`,
    fermer: () =>
      new Promise((resolve, reject) => {
        serveur.close((erreur) => (erreur ? reject(erreur) : resolve()));
        serveur.closeAllConnections();
      }),
  };
}
