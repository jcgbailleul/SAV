import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { controlerDecision, lignesConcernees } from '../agent/controler.ts';
import { journaliserValidation, lireDecisions, lireValidations } from '../agent/journal.ts';
import type { Referentiel, Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import type { FaitsEnrichis } from '../enrichissement/enrichir.ts';
import { controlerBrouillon } from '../redaction/controler.ts';
import { filtrer } from '../redaction/dossier.ts';
import { assembler, redigerTrame } from '../redaction/trame.ts';
import type { Brouillon, Constat, EntreeBrouillon } from '../schemas/brouillon.ts';
import { DecisionSchema } from '../schemas/decision.ts';
import type { Decision } from '../schemas/decision.ts';
import { MotifRefusSchema, qualificationsAdmises, ValidationSchema } from '../schemas/journal.ts';
import type {
  CauseRejet,
  Eliminatoire,
  EntreeAcceptee,
  QualificationRevue,
  Reponse,
  Validation,
} from '../schemas/journal.ts';

export const CONSIGNE_RENFORCE = 'Emballage renforcé obligatoire';
export const CONSIGNE_LITHIUM = 'Étiquetage transport lithium-ion requis';

/** Validation humaine impossible en l'état : rien n'est écrit. */
export class ErreurValidation extends Error {
  override name = 'ErreurValidation';
}

/** Décision finale refusée par les contrôles ; `erreurs` liste chaque motif séparément. */
export class ErreurControle extends ErreurValidation {
  override name = 'ErreurControle';
  readonly erreurs: readonly string[];
  constructor(casId: string, erreurs: readonly string[]) {
    super(`${casId} : ${erreurs.join(' ; ')}`);
    this.erreurs = erreurs;
  }
}

/** Contrat de la décision sans ses invariants croisés : vérifie seulement la forme des champs. */
const FormeDecisionSchema = z.strictObject(DecisionSchema.shape);

const forme = DecisionSchema.shape;
/** Les 5 champs qu'un humain peut changer avant d'approuver. */
export const ModificationsSchema = z.strictObject({
  categorie: forme.categorie.optional(),
  niveau_mecontentement: forme.niveau_mecontentement.optional(),
  type_action: forme.type_action.optional(),
  suggestion_logistique: forme.suggestion_logistique.optional(),
  justification: forme.justification.optional(),
});
export type Modifications = z.infer<typeof ModificationsSchema>;

const PRISES_EN_CHARGE: readonly Decision['type_action'][] = [
  'PRISE_EN_CHARGE_GARANTIE',
  'PROCEDURE_RETRACTATION',
  'PRISE_EN_CHARGE_LIVRAISON',
];
export const AVERTISSEMENT_EXCEPTION =
  'Exception à la politique SAV : le refus proposé devient une prise en charge, sous la responsabilité du validateur.';

export interface ControleModification {
  /** Décision finale ; `null` si les modifications sont mal formées. */
  readonly decision: Decision | null;
  /** Vrai si au moins un champ diffère réellement de la proposition initiale. */
  readonly modifiee: boolean;
  /** Motifs bloquants ; vide si la décision peut être approuvée. */
  readonly erreurs: readonly string[];
  /** Exceptions permises à l'humain (docs/mission.md § 4), à signaler sans bloquer. */
  readonly avertissements: readonly string[];
}

const decrireErreurs = ({ issues }: z.ZodError): string[] =>
  issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')} : ${issue.message}` : issue.message));

/** Contrôle une décision, modifiée ou non, sans rien écrire. */
export function controlerModification(
  initiale: Decision,
  modifications: unknown,
  ticket: Ticket,
  faits: FaitsEnrichis,
): ControleModification {
  const malFormee = (erreur: z.ZodError): ControleModification => ({
    decision: null,
    modifiee: false,
    erreurs: decrireErreurs(erreur),
    avertissements: [],
  });
  const saisie = ModificationsSchema.safeParse(modifications);
  if (!saisie.success) return malFormee(saisie.error);

  // Un champ explicitement `undefined` ne doit pas effacer la valeur initiale.
  const fournies = Object.fromEntries(Object.entries(saisie.data).filter(([, valeur]) => valeur !== undefined));
  const candidate = { ...initiale, ...fournies };
  const base = FormeDecisionSchema.safeParse(candidate);
  if (!base.success) return malFormee(base.error);

  // La forme est sûre : les motifs métier s'ajoutent aux invariants du schéma au lieu d'être masqués par eux.
  const decision = base.data;
  const invariants = DecisionSchema.safeParse(candidate);
  const champs = Object.keys(ModificationsSchema.shape) as (keyof Modifications)[];
  return {
    decision,
    modifiee: champs.some((champ) => decision[champ] !== initiale[champ]),
    erreurs: [
      ...(invariants.success ? [] : decrireErreurs(invariants.error)),
      ...controlerDecision(decision, ticket, faits),
    ],
    avertissements:
      initiale.type_action === 'REFUS_HORS_POLITIQUE' && PRISES_EN_CHARGE.includes(decision.type_action)
        ? [AVERTISSEMENT_EXCEPTION]
        : [],
  };
}

/** Corps proposé par l'humain, sans salutation ni signature : le code les pose. */
export interface TexteSoumis {
  /** Texte de départ ; corrigé par le code si le corps est identique à l'autre texte. */
  readonly origine: NonNullable<Reponse['origine']>;
  readonly corps: string;
  /** Exigé pour garder à l'identique un brouillon périmé. */
  readonly confirme?: boolean | undefined;
}

export interface BrouillonSoumis {
  readonly entree: EntreeBrouillon;
  /** Absent : le brouillon du modèle est approuvé tel quel, s'il est encore valide. */
  readonly texte?: TexteSoumis | undefined;
}

/** Jugement du relecteur (docs/grille-brouillons.md). */
export interface Revue {
  /** Inutile si le code impose le statut ; refusée si elle le contredit. */
  readonly qualification?: QualificationRevue | undefined;
  readonly eliminatoires: readonly Eliminatoire[];
  /** Réservée à un refus. */
  readonly cause_rejet?: CauseRejet | undefined;
}

export interface OptionsValidation {
  /** Réservé à un refus. */
  readonly motif?: string | undefined;
  /** Réservé à une approbation. */
  readonly modifications?: Modifications | undefined;
  /** Profil qui décide ; tracé au journal, jamais dans les fiches. */
  readonly validateur?: string | undefined;
  /** Sans lui, aucun texte n'est écrit ni tracé. */
  readonly brouillon?: BrouillonSoumis | undefined;
  /** Exige `brouillon`. */
  readonly revue?: Revue | undefined;
}

export interface Resultat {
  readonly validation: Validation;
  /** Chemins absolus des fichiers écrits ; vide après un refus. */
  readonly fichiers: readonly string[];
  /** Points à relire dans le texte approuvé ; vide sans brouillon. */
  readonly avertissements: readonly Constat[];
}

/** Consignes imposées par docs/politique-sav.md (§ 3 et 4), calculées depuis les fiches produit. */
function calculerConsignes(decision: Decision, faits: FaitsEnrichis): string[] {
  const enCause = new Set(lignesConcernees(faits).map((ligne) => ligne.reference));
  // Un produit cité hors commande compte aussi : reçu par erreur, il devra être retourné.
  const produits = faits.produits.filter((p) => p.cite_dans_ticket || enCause.has(p.reference));
  const livraison = decision.categorie === 'LIVRAISON' || decision.type_action === 'PRISE_EN_CHARGE_LIVRAISON';

  const consignes: string[] = [];
  if (livraison || produits.some((p) => p.fragile)) consignes.push(CONSIGNE_RENFORCE);
  if (produits.some((p) => /lithium/i.test(`${p.nom} ${p.notes_sav}`))) consignes.push(CONSIGNE_LITHIUM);
  return consignes;
}

function construireFicheLogistique(decision: Decision, faits: FaitsEnrichis, referentiel: Referentiel) {
  const client = referentiel.clients.find((c) => c.client_id === faits.client?.client_id);
  const commande = faits.commande.retenue;
  if (!client || !commande) throw new ErreurValidation(`${faits.cas_id} : client ou commande non identifié`);
  return {
    type_action: decision.type_action,
    numero_commande: commande.numero_commande,
    destinataire: {
      client_id: client.client_id,
      prenom: client.prenom,
      nom: client.nom,
      adresse_livraison: client.adresse_livraison,
    },
    articles: lignesConcernees(faits).map(({ reference, quantite }) => ({
      reference,
      nom: faits.produits.find((p) => p.reference === reference)?.nom ?? null,
      quantite_commandee: quantite,
    })),
    references_hors_commande: faits.references_hors_commande,
    consignes: calculerConsignes(decision, faits),
    justification: decision.justification,
  };
}

/** Dernière entrée du cas, si elle attend encore une décision humaine. */
export function trouverEntreeEnAttente(outputDir: string, casId: string): EntreeAcceptee {
  const entree = lireDecisions(outputDir).findLast((e) => e.cas_id === casId);
  if (!entree) throw new ErreurValidation(`${casId} : aucune décision journalisée, lancer d'abord « traiter »`);

  const validations = lireValidations(outputDir).filter((v) => v.cas_id === casId);
  if (validations.some((v) => v.statut === 'APPROVED')) throw new ErreurValidation(`${casId} : déjà approuvé`);
  if (validations.some((v) => v.execution_id === entree.execution_id)) {
    throw new ErreurValidation(`${casId} : décision déjà refusée, retraiter le cas avant de le représenter`);
  }
  if (entree.statut === 'rejete') {
    throw new ErreurValidation(`${casId} : dernière sortie rejetée (${entree.motif}), rien à valider`);
  }
  return entree;
}

const CHAMPS_PERIMANTS = ['categorie', 'type_action', 'suggestion_logistique'] as const;

export const estPerime = (initiale: Decision, finale: Decision): boolean =>
  CHAMPS_PERIMANTS.some((champ) => initiale[champ] !== finale[champ]);

/** Seul écart toléré par la grille : le navigateur peut changer les retours à la ligne. */
const enLf = (texte: string): string => texte.replaceAll('\r\n', '\n');

const decrireConstat = ({ code, message, extrait }: Constat): string =>
  `${code} : ${message}${extrait ? ` (« ${extrait} »)` : ''}`;

function verifierAppariement(entree: EntreeBrouillon, { cas_id, execution_id, decision }: EntreeAcceptee): void {
  if (entree.cas_id !== cas_id || entree.decision_execution_id !== execution_id) {
    throw new ErreurValidation(`${cas_id} : brouillon rédigé pour une autre décision`);
  }
  if ((entree.statut === 'sans_objet') !== (decision.type_action === 'CLASSEMENT_SANS_SUITE')) {
    throw new ErreurValidation(`${cas_id} : brouillon incohérent avec l'action ${decision.type_action}`);
  }
}

function constaterEtat({ statut }: EntreeBrouillon, perime: boolean): Reponse['etat_brouillon'] {
  if (statut !== 'accepte') return statut;
  return perime ? 'perime' : 'valide';
}

export interface ExamenReponse {
  /** Sans `origine` tant qu'aucun texte n'est retenu. */
  readonly reponse: Reponse;
  /** Réponse type pour la décision finale ; `null` pour un classement sans suite. */
  readonly trame: string | null;
  /** E-mail complet ; `null` sans réponse attendue ou en cas d'erreur. */
  readonly email: Brouillon | null;
  /** Motifs bloquants ; vide si le texte peut être approuvé. */
  readonly erreurs: readonly string[];
  readonly avertissements: readonly Constat[];
}

const SANS_TEXTE = {
  perime: 'brouillon périmé par la décision modifiée, fournir un texte adapté ou confirmé',
  rejete: 'brouillon rejeté par les contrôles, fournir un autre texte',
  sans_objet: 'aucun brouillon rédigé pour cette action, fournir un texte',
} as const;

/** Examine le texte à approuver pour la décision finale, sans rien écrire ni corriger. Ne lève pas : tout motif est listé. */
export function examinerReponse(
  { entree, texte }: BrouillonSoumis,
  initiale: Decision,
  finale: Decision,
  ticket: Ticket,
  faits: FaitsEnrichis,
  referentiel: Referentiel,
): ExamenReponse {
  const etat = constaterEtat(entree, estPerime(initiale, finale));
  const identite: Reponse = { brouillon_execution_id: entree.execution_id, etat_brouillon: etat };
  const dossier = filtrer(faits, finale, ticket);
  const trame = redigerTrame(dossier);
  const sansTexte = (...erreurs: string[]): ExamenReponse => ({
    reponse: identite,
    trame,
    email: null,
    erreurs,
    avertissements: [],
  });
  if (trame === null) {
    return texte ? sansTexte('aucune réponse attendue pour un classement sans suite') : sansTexte();
  }

  const duModele = entree.statut === 'accepte' ? enLf(entree.brouillon.corps) : null;
  if (!texte && etat !== 'valide') return sansTexte(SANS_TEXTE[etat]);
  if (texte?.origine === 'modele' && duModele === null) return sansTexte('aucun texte du modèle à reprendre');
  const corps = texte ? enLf(texte.corps) : duModele!;

  // L'origine déclarée cède devant une identité constatée.
  const intact = corps === duModele;
  const origine = intact ? 'modele' : corps === trame ? 'trame' : texte!.origine;
  const nonConfirme = intact && etat === 'perime' && texte?.confirme !== true;

  // Un texte resté tel que le modèle l'a écrit garde les contrôles stricts, même confirmé par l'humain.
  const controle = controlerBrouillon(corps, { origine: intact ? 'modele' : 'humain', dossier, ticket, referentiel });
  const erreurs = [
    ...(nonConfirme ? ['brouillon périmé repris à l’identique, confirmation explicite attendue'] : []),
    ...controle.erreurs.map(decrireConstat),
  ];
  let email: Brouillon | null = null;
  if (erreurs.length === 0) {
    try {
      email = assembler(ticket, faits.client, corps);
    } catch (cause) {
      if (!(cause instanceof z.ZodError)) throw cause;
      erreurs.push(...decrireErreurs(cause));
    }
  }
  return {
    reponse: { ...identite, origine, brouillon_modifie: corps !== (origine === 'modele' ? duModele : trame) },
    trame,
    email,
    erreurs,
    avertissements: controle.avertissements,
  };
}

/** Même examen, bloquant : un texte refusé interrompt l'approbation. */
function controlerReponse(...args: Parameters<typeof examinerReponse>): ExamenReponse {
  const examen = examinerReponse(...args);
  if (examen.erreurs.length > 0) throw new ErreurControle(args[3].id, examen.erreurs);
  return examen;
}

/** Champs de revue à journaliser ; le statut imposé par le code prime sur toute déclaration. */
function qualifier(casId: string, choix: Validation['statut'], reponse: Reponse, revue: Revue | undefined) {
  if (!revue) return {};
  const cause = revue.cause_rejet === undefined ? {} : { cause_rejet: revue.cause_rejet };
  const admises = qualificationsAdmises(choix, reponse);
  if (admises.length === 0) {
    if (revue.qualification !== undefined || revue.eliminatoires.length > 0) {
      throw new ErreurControle(casId, ['aucun brouillon attendu, donc aucune qualification']);
    }
    return cause;
  }
  const qualification = revue.qualification ?? (admises.length === 1 ? admises[0] : undefined);
  if (!qualification) throw new ErreurControle(casId, [`qualification attendue (${admises.join(' ou ')})`]);
  return { qualification_revue: qualification, eliminatoires: [...revue.eliminatoires], ...cause };
}

/** Vérifie la ligne de journal avant toute écriture, pour un refus lisible. */
function verifierValidation(casId: string, validation: unknown): Validation {
  const lecture = ValidationSchema.safeParse(validation);
  if (!lecture.success) throw new ErreurControle(casId, decrireErreurs(lecture.error));
  return lecture.data;
}

/** Applique la décision humaine simulée. Seul point d'écriture vers `emails/` et `logistique/`. */
export function appliquerValidation(
  choix: Validation['statut'],
  ticket: Ticket,
  referentiel: Referentiel,
  outputDir: string,
  { motif, modifications, validateur, brouillon, revue }: OptionsValidation = {},
): Resultat {
  if (choix === 'APPROVED' && motif !== undefined) {
    throw new ErreurValidation(`${ticket.id} : motif réservé à un refus`);
  }
  if (choix === 'REJECTED' && modifications !== undefined) {
    throw new ErreurValidation(`${ticket.id} : modifications réservées à une approbation`);
  }
  if (choix === 'REJECTED' && brouillon?.texte !== undefined) {
    throw new ErreurValidation(`${ticket.id} : texte réservé à une approbation`);
  }
  if (revue && !brouillon) throw new ErreurValidation(`${ticket.id} : revue sans brouillon`);
  const enAttente = trouverEntreeEnAttente(outputDir, ticket.id);
  const { execution_id, decision: initiale, mode } = enAttente;
  if (brouillon) verifierAppariement(brouillon.entree, enAttente);
  // Heure réelle de l'événement : n'intervient dans aucun calcul de délai.
  const commun = { horodatage: new Date().toISOString(), cas_id: ticket.id, execution_id };
  const signature = validateur === undefined ? {} : { validateur };

  if (choix === 'REJECTED') {
    const motifLu = MotifRefusSchema.optional().safeParse(motif);
    if (!motifLu.success) throw new ErreurControle(ticket.id, decrireErreurs(motifLu.error));
    const refus: Validation = {
      statut: choix,
      ...commun,
      ...signature,
      ...(motifLu.data === undefined ? {} : { motif: motifLu.data }),
    };
    let validation: Validation = refus;
    if (brouillon) {
      const { entree } = brouillon;
      const reponse: Reponse = {
        brouillon_execution_id: entree.execution_id,
        etat_brouillon: constaterEtat(entree, false),
      };
      validation = verifierValidation(ticket.id, {
        ...refus,
        reponse,
        ...qualifier(ticket.id, choix, reponse, revue),
      });
    }
    journaliserValidation(outputDir, validation);
    return { validation, fichiers: [], avertissements: [] };
  }

  // Le journal est un fichier modifiable : la décision est de nouveau confrontée aux faits.
  const faits = enrichir(ticket, referentiel);
  const { decision, modifiee, erreurs } = controlerModification(initiale, modifications ?? {}, ticket, faits);
  if (decision === null || erreurs.length > 0) throw new ErreurControle(ticket.id, erreurs);

  const controle = brouillon && controlerReponse(brouillon, initiale, decision, ticket, faits, referentiel);
  const email = controle?.email;

  const entete = { statut: choix, ...commun, mode };
  const nom = `${ticket.id}.json`;
  const sorties: { relatif: string; fiche: object }[] = [
    {
      relatif: `emails/${nom}`,
      fiche: {
        ...entete,
        ...(email
          ? { destinataire: email.destinataire, objet: email.objet, corps: email.texte_complet }
          : { destinataire: ticket.expediteur, objet: `Re: ${ticket.objet}` }),
        decision,
      },
    },
  ];
  if (decision.suggestion_logistique) {
    sorties.push({
      relatif: `logistique/${nom}`,
      fiche: { ...entete, ...construireFicheLogistique(decision, faits, referentiel) },
    });
  }

  const accord: Validation = {
    statut: choix,
    ...commun,
    ...signature,
    fichiers: sorties.map((s) => s.relatif),
    ...(modifiee ? { decision_modifiee: decision } : {}),
  };
  const validation = controle
    ? verifierValidation(ticket.id, {
        ...accord,
        reponse: controle.reponse,
        ...qualifier(ticket.id, choix, controle.reponse, revue),
      })
    : accord;

  const cibles = sorties.map(({ relatif, fiche }) => ({ chemin: path.join(outputDir, relatif), fiche }));
  for (const { chemin } of cibles) {
    if (existsSync(chemin)) throw new ErreurValidation(`${chemin} : existe déjà, écrasement refusé`);
    mkdirSync(path.dirname(chemin), { recursive: true });
  }

  // L'approbation est tracée avant toute écriture : aucun fichier ne peut exister sans elle.
  journaliserValidation(outputDir, validation);
  for (const { chemin, fiche } of cibles) {
    writeFileSync(chemin, `${JSON.stringify(fiche, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  }
  return { validation, fichiers: cibles.map((c) => c.chemin), avertissements: controle?.avertissements ?? [] };
}
