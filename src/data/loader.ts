import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  ClientsSchema,
  CommandesSchema,
  ProduitsSchema,
  ResolutionsSavSchema,
} from '../schemas/referentiel.ts';
import type { Client, Commande, Produit, ResolutionSav } from '../schemas/referentiel.ts';

// Ce module ne fait que lire, et ne lit jamais attendus.json (intégrité du benchmark).

/** Donnée source illisible ou non conforme ; le message nomme toujours le fichier fautif. */
export class ErreurDonnees extends Error {
  override name = 'ErreurDonnees';
}

export interface Referentiel {
  readonly produits: readonly Produit[];
  readonly clients: readonly Client[];
  readonly commandes: readonly Commande[];
  readonly resolutions: readonly ResolutionSav[];
}

export interface Ticket {
  readonly id: string;
  readonly expediteur: string;
  /** Date de l'en-tête au format AAAA-MM-JJ, seule base autorisée des calculs de délais. */
  readonly date: string;
  /** Heure locale de l'en-tête au format HH:MM. */
  readonly heure: string;
  readonly objet: string;
  readonly corps: string;
}

function lireTexte(chemin: string): string {
  try {
    return readFileSync(chemin, 'utf8');
  } catch (cause) {
    throw new ErreurDonnees(`${chemin} : lecture impossible (${(cause as Error).message})`, { cause });
  }
}

export function chargerJson<S extends z.ZodType>(chemin: string, schema: S): z.output<S> {
  const contenu = lireTexte(chemin);
  let brut: unknown;
  try {
    brut = JSON.parse(contenu);
  } catch (cause) {
    throw new ErreurDonnees(`${chemin} : JSON invalide (${(cause as Error).message})`, { cause });
  }
  const resultat = schema.safeParse(brut);
  if (!resultat.success) {
    throw new ErreurDonnees(`${chemin} : schéma non respecté\n${z.prettifyError(resultat.error)}`);
  }
  return resultat.data;
}

export function chargerReferentiel(dossier: string): Referentiel {
  return {
    produits: chargerJson(path.join(dossier, 'produits.json'), ProduitsSchema),
    clients: chargerJson(path.join(dossier, 'clients.json'), ClientsSchema),
    commandes: chargerJson(path.join(dossier, 'commandes.json'), CommandesSchema),
    resolutions: chargerJson(path.join(dossier, 'resolutions_sav.json'), ResolutionsSavSchema),
  };
}

function parserDate(id: string, valeur: string): { date: string; heure: string } {
  const [, jour, mois, annee, heure] =
    /^(\d{2})\/(\d{2})\/(\d{4}) ((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(valeur) ?? [];
  const date = `${annee}-${mois}-${jour}`;
  // z.iso.date() rejette aussi les dates inexistantes (31/02).
  if (heure === undefined || !z.iso.date().safeParse(date).success) {
    throw new ErreurDonnees(`${id} : en-tête « Date : » invalide (« ${valeur} », attendu JJ/MM/AAAA HH:MM)`);
  }
  return { date, heure };
}

export function parserTicket(id: string, contenu: string): Ticket {
  const lignes = contenu.replace(/^\uFEFF/, '').split(/\r?\n/);
  const finEntetes = lignes.findIndex((ligne) => ligne.trim() === '');
  const entetes = finEntetes === -1 ? lignes : lignes.slice(0, finEntetes);
  const corps = finEntetes === -1 ? '' : lignes.slice(finEntetes + 1).join('\n').trim();

  const lireEntete = (nom: string): string => {
    const prefixe = new RegExp(`^${nom}\\s*:`);
    const valeur = entetes.find((ligne) => prefixe.test(ligne))?.replace(prefixe, '').trim();
    if (!valeur) throw new ErreurDonnees(`${id} : en-tête « ${nom} : » absent ou vide`);
    return valeur;
  };

  const expediteur = lireEntete('De');
  if (!z.email().safeParse(expediteur).success) {
    throw new ErreurDonnees(`${id} : en-tête « De : » invalide (« ${expediteur} »)`);
  }
  const { date, heure } = parserDate(id, lireEntete('Date'));
  const objet = lireEntete('Objet');
  if (corps === '') throw new ErreurDonnees(`${id} : corps du message vide`);

  return { id, expediteur, date, heure, objet, corps };
}

export function chargerCas(dossier: string): Ticket[] {
  let fichiers: string[];
  try {
    fichiers = readdirSync(dossier);
  } catch (cause) {
    throw new ErreurDonnees(`${dossier} : lecture impossible (${(cause as Error).message})`, { cause });
  }
  return fichiers
    .filter((nom) => /^cas-\d{2}\.txt$/.test(nom))
    .sort()
    .map((nom) => parserTicket(path.basename(nom, '.txt'), lireTexte(path.join(dossier, nom))));
}
