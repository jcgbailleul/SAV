import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { RACINE_PROJET } from '../config.ts';
import { chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import type { Referentiel } from '../data/loader.ts';
import type { Decision } from '../schemas/decision.ts';
import {
  CauseRejetSchema,
  EliminatoireSchema,
  MotifRefusSchema,
  OrigineReponseSchema,
  QualificationRevueSchema,
  qualificationsAdmises,
  VALIDATEURS,
} from '../schemas/journal.ts';
import {
  appliquerValidation,
  controlerModification,
  ErreurControle,
  ErreurValidation,
  examinerReponse,
  ModificationsSchema,
} from '../validation/dispatchSimule.ts';
import type { OptionsValidation, Revue, TexteSoumis } from '../validation/dispatchSimule.ts';
import { CHEMINS_DEMO, lireEtatDemo, reinitialiserDemo } from './etat.ts';
import type { CheminsDemo, DossierDemo, SourceBrouillons } from './etat.ts';
import { presenterBrouillon, presenterConstat, presenterErreur, presenterFaits } from './presenter.ts';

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
  texte: z.record(z.string(), z.unknown()).optional(),
});
const CorpsApprobationSchema = CorpsModificationsSchema.extend({ validateur: z.unknown().optional() });
const CorpsRejetSchema = z.strictObject({ motif: z.unknown().optional(), validateur: z.unknown().optional() });
/** Champs propres au mode revue ; en démo, ils sont refusés comme tout champ inconnu. */
const champsRevue = { qualification_revue: z.unknown().optional(), eliminatoires: z.unknown().optional() };
const CorpsApprobationRevueSchema = CorpsApprobationSchema.extend(champsRevue);
const CorpsRejetRevueSchema = CorpsRejetSchema.extend({ ...champsRevue, cause_rejet: z.unknown().optional() });

const TexteSchema = z.strictObject({
  origine: OrigineReponseSchema,
  corps: z.string(),
  confirme: z.boolean().optional(),
});
const RevueSchema = z.object({
  qualification_revue: QualificationRevueSchema.optional(),
  // Toujours explicites : une liste vide déclare qu'aucun critère n'est atteint.
  eliminatoires: z.array(EliminatoireSchema),
  cause_rejet: CauseRejetSchema.optional(),
});
const ValidateurSchema = z.object({ validateur: z.enum(VALIDATEURS).optional() });
const RejetSchema = z.object({ motif: MotifRefusSchema, ...ValidateurSchema.shape });

const TYPES_FR: Readonly<Record<string, string>> = {
  string: 'texte attendu',
  boolean: 'true ou false attendu',
  array: 'liste attendue',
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
  readonly brouillons: SourceBrouillons | null;
  /** `null` en démo. */
  readonly revue: ContexteRevue | null;
  readonly publicDir: string;
  /** Passage obligé de tout ce qui écrit dans le dossier de la démo. */
  readonly enFile: File;
}

/** Le brouillon journalisé n'est jamais renvoyé tel quel : il contient la sortie brute d'un rejet. */
const presenterDossier = ({ brouillon, ...dossier }: DossierDemo) => ({
  ...dossier,
  faits: presenterFaits(dossier.faits),
  brouillon: brouillon && presenterBrouillon(brouillon, dossier.ticket, dossier.faits, dossier.proposition.decision),
});

const lireEtatPresente = ({ chemins, brouillons, revue }: Contexte) => {
  const etat = lireEtatDemo(chemins, brouillons);
  return {
    ...etat,
    dossiers: etat.dossiers.map(presenterDossier),
    revue: revue && { ...revue, execution_id: brouillons?.executionId },
  };
};

function trouverDossier({ chemins, brouillons }: Contexte, casId: string): DossierDemo {
  const dossier = lireEtatDemo(chemins, brouillons).dossiers.find(({ ticket }) => ticket.id === casId);
  if (!dossier) throw new ErreurHttp(404, ['Cas inconnu']);
  return dossier;
}

/** À exécuter dans la file : l'état est relu juste avant d'écrire. Un cas déjà décidé prime sur une saisie invalide. */
function decider(
  contexte: Contexte,
  casId: string,
  choix: 'APPROVED' | 'REJECTED',
  lireOptions: (dossier: DossierDemo) => OptionsValidation,
): Reponse {
  const { chemins } = contexte;
  const dossier = trouverDossier(contexte, casId);
  const { ticket, statut } = dossier;
  if (statut !== 'en_attente') {
    throw new ErreurHttp(409, [`${casId} : déjà ${statut === 'approuve' ? 'approuvé' : 'rejeté'}`]);
  }
  const referentiel = chargerReferentiel(chemins.referentielDir);
  const { validation } = appliquerValidation(choix, ticket, referentiel, chemins.sortieDir, lireOptions(dossier));
  return json({ validation, dossier: presenterDossier(trouverDossier(contexte, casId)) });
}

function exigerSaisie<S extends z.ZodType>(schema: S, brut: unknown): z.output<S> {
  const saisie = validerSaisie(schema, brut);
  if (!saisie.valide) throw new ErreurHttp(422, saisie.erreurs.map(presenterErreur));
  return saisie.donnees;
}

const SANS_BROUILLON = 'aucun brouillon pour ce cas, donc aucun texte à fournir';

/** Brouillon et texte soumis, prêts pour `appliquerValidation()`. */
function lireBrouillonSoumis({ brouillon }: DossierDemo, texte: unknown): Pick<OptionsValidation, 'brouillon'> {
  if (!brouillon) {
    if (texte !== undefined) throw new ErreurHttp(422, [SANS_BROUILLON]);
    return {};
  }
  return { brouillon: { entree: brouillon, texte: texte === undefined ? undefined : exigerSaisie(TexteSchema, texte) } };
}

/** Jugement du relecteur, obligatoire en revue sauf pour un classement sans suite, hors des brouillons attendus. */
function lireRevue({ revue }: Contexte, { brouillon }: DossierDemo, corps: object): { revue?: Revue } {
  if (!revue) return {};
  if (!brouillon) throw new ErreurDonnees('mode revue sans brouillon');
  const champs: Record<string, unknown> = { ...corps };
  const fournie = Object.keys(RevueSchema.shape).some((champ) => champs[champ] !== undefined);
  if (brouillon.statut === 'sans_objet' && !fournie) return {};
  const { qualification_revue, ...reste } = exigerSaisie(RevueSchema, corps);
  return { revue: { ...reste, qualification: qualification_revue } };
}

/** Examen du texte pour la décision en cours de saisie : même fonction qu'à l'approbation. */
function presenterExamen(dossier: DossierDemo, decision: Decision, texte: TexteSoumis | undefined, referentiel: Referentiel) {
  const { brouillon: entree, proposition, ticket, faits } = dossier;
  if (!entree) return null;
  const examen = examinerReponse({ entree, texte }, proposition.decision, decision, ticket, faits, referentiel);
  return {
    etat: examen.reponse.etat_brouillon,
    erreurs: examen.erreurs.map(presenterErreur),
    avertissements: examen.avertissements.map(presenterConstat),
    trame: examen.trame,
    qualifications: qualificationsAdmises('APPROVED', examen.reponse),
  };
}

async function traiterCas(
  requete: IncomingMessage,
  contexte: Contexte,
  casId: string,
  action: string,
): Promise<Reponse> {
  const { chemins, enFile, revue } = contexte;
  const dossier = trouverDossier(contexte, casId);

  // Le corps est lu hors de la file : un client lent ne bloque pas les autres requêtes.
  if (action === 'rejeter') {
    const corps = await lireCorps(requete, revue ? CorpsRejetRevueSchema : CorpsRejetSchema);
    // Le schéma du journal laisse le motif optionnel ; l'interface, elle, l'exige.
    return enFile(() =>
      decider(contexte, casId, 'REJECTED', (actuel) => ({
        ...exigerSaisie(RejetSchema, corps),
        ...lireBrouillonSoumis(actuel, undefined),
        ...lireRevue(contexte, actuel, corps),
      })),
    );
  }

  if (action === 'approuver') {
    const corps = await lireCorps(requete, revue ? CorpsApprobationRevueSchema : CorpsApprobationSchema);
    const { modifications = {}, texte, validateur } = corps;
    return enFile(() =>
      decider(contexte, casId, 'APPROVED', (actuel) => ({
        ...exigerSaisie(ValidateurSchema, { validateur }),
        modifications: exigerSaisie(ModificationsSchema, modifications),
        ...lireBrouillonSoumis(actuel, texte),
        ...lireRevue(contexte, actuel, corps),
      })),
    );
  }
  const { modifications = {}, texte } = await lireCorps(requete, CorpsModificationsSchema);
  const malFormee = (erreurs: readonly string[]) =>
    json({ valide: false, erreurs: erreurs.map(presenterErreur), avertissements: [] });
  const saisie = validerSaisie(ModificationsSchema, modifications);
  if (!saisie.valide) return malFormee(saisie.erreurs);
  const texteLu = validerSaisie(TexteSchema.optional(), texte);
  if (!texteLu.valide) return malFormee(texteLu.erreurs);
  if (texte !== undefined && !dossier.brouillon) return malFormee([SANS_BROUILLON]);

  const { ticket, faits, proposition } = dossier;
  const { decision, erreurs, avertissements } = controlerModification(proposition.decision, saisie.donnees, ticket, faits);
  const referentiel = chargerReferentiel(chemins.referentielDir);
  const reponse = decision && presenterExamen(dossier, decision, texteLu.donnees, referentiel);
  return json({
    valide: erreurs.length === 0 && (reponse?.erreurs.length ?? 0) === 0,
    erreurs: erreurs.map(presenterErreur),
    avertissements,
    ...(reponse ? { reponse } : {}),
  });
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
  const { chemins, publicDir, enFile, revue } = contexte;
  controlerProvenance(requete);

  const asset = ASSETS.get(chemin);
  if (asset) {
    exigerMethode(requete, 'GET');
    return lireAsset(publicDir, asset);
  }
  if (chemin === '/api/etat') {
    exigerMethode(requete, 'GET');
    return json(lireEtatPresente(contexte));
  }
  if (chemin === '/api/demo/reinitialiser') {
    exigerMethode(requete, 'POST');
    if (revue) throw new ErreurHttp(403, ['Réinitialisation interdite en mode revue']);
    await lireCorps(requete, CorpsVideSchema);
    return enFile(() => {
      reinitialiserDemo(chemins);
      return json(lireEtatPresente(contexte));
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

export interface ContexteRevue {
  readonly lot: string;
  readonly mode: 'live' | 'mock';
}

export interface OptionsServeur {
  /** `0` laisse le système choisir un port libre. */
  readonly port?: number;
  readonly publicDir?: string;
  /** Dossier de l'état de la démo, déjà préparé par initialiserDemo(). */
  readonly outputDir?: string;
  readonly casDir?: string;
  readonly referentielDir?: string;
  /** Passage de rédaction à présenter ; absent, l'interface fonctionne sans brouillon. */
  readonly brouillons?: SourceBrouillons | null;
  /** Active le mode revue, qui exige `brouillons` et interdit la réinitialisation. */
  readonly revue?: ContexteRevue | null;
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
  referentielDir = CHEMINS_DEMO.referentielDir,
  brouillons = null,
  revue = null,
}: OptionsServeur = {}): Promise<ServeurDemo> {
  if (revue && !brouillons) throw new ErreurDonnees('mode revue : passage de rédaction attendu');
  const contexte: Contexte = {
    chemins: { ...CHEMINS_DEMO, casDir, referentielDir, sortieDir: outputDir },
    brouillons,
    revue,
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
