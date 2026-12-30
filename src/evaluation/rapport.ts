import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ErreurConfig } from '../config.ts';
import type { ModeLlm } from '../config.ts';
import { SEUIL_GLOBAL } from './noter.ts';
import type { Evaluation, NoteCas } from './noter.ts';

export interface Metadonnees {
  readonly executionId: string;
  readonly mode: ModeLlm;
  readonly modele: string;
  readonly promptVersion: string;
  /** Horodatage de la première entrée du lot. */
  readonly debut: string;
}

const nombre = (valeur: number, decimales = 1): string => valeur.toFixed(decimales).replace('.', ',');
const ouiNon = (valeur: boolean): string => (valeur ? 'oui' : 'non');
const tableau = (entetes: readonly string[], lignes: readonly (readonly string[])[]): string =>
  [entetes, entetes.map(() => '---'), ...lignes]
    .map((ligne) => `| ${ligne.map((cellule) => cellule.replaceAll('|', '\\|')).join(' | ')} |`)
    .join('\n');

/** Texte libre du modèle : une seule ligne, sans balise HTML interprétable. */
const citer = (texte: string): string => texte.replace(/\s+/g, ' ').replaceAll('<', '&lt;').trim();

function decrireEchec(note: NoteCas): string {
  const { attendu, entree } = note;
  const decision = entree?.statut === 'accepte' ? entree.decision : null;
  const champs: [string, boolean, string | boolean, string | boolean | undefined][] = [
    ['categorie', note.categorie, attendu.categorie_attendue, decision?.categorie],
    ['type_action', note.action, attendu.type_action_attendue, decision?.type_action],
    ['niveau_mecontentement', note.niveau, attendu.niveau_mecontentement, decision?.niveau_mecontentement],
    ['infos_manquantes', note.infos, attendu.infos_manquantes, decision?.infos_manquantes],
    [
      'suggestion_logistique',
      note.suggestion,
      attendu.suggestion_logistique_attendue,
      decision?.suggestion_logistique,
    ],
  ];
  const ecarts = tableau(
    ['Champ', 'Attendu', 'Obtenu', 'Exact'],
    champs.map(([champ, exact, voulu, obtenu]) => [
      `\`${champ}\``,
      `\`${voulu}\``,
      obtenu === undefined ? '—' : `\`${obtenu}\``,
      exact ? 'oui' : '**non**',
    ]),
  );

  let explication: string;
  if (entree === null) explication = '**Aucune entrée de journal conforme pour ce cas.**';
  else if (entree.statut === 'accepte') {
    explication = `**Justification du modèle :** ${citer(entree.decision.justification)}`;
  } else {
    explication = [
      `**Sortie rejetée :** \`${entree.motif}\``,
      '',
      ...entree.erreurs.map((erreur) => `- ${citer(erreur)}`),
      '',
      `**Dernière sortie brute :** ${citer(entree.sortie_brute) || '(vide)'}`,
    ].join('\n');
  }
  return `### ${attendu.id} (${attendu.difficulte})\n\n${ecarts}\n\n${explication}`;
}

export function construireRapport(evaluation: Evaluation, meta: Metadonnees): string {
  const { cas, criteres, eliminatoires, scoreGlobal, disqualifie } = evaluation;
  const echecs = cas.filter(({ reussi }) => !reussi);
  const rejets = cas.filter(({ entree }) => entree?.statut === 'rejete').length;
  const verdict = disqualifie
    ? 'DISQUALIFIÉE (critère éliminatoire déclenché)'
    : scoreGlobal >= SEUIL_GLOBAL
      ? 'seuil global atteint'
      : 'seuil global non atteint';

  const parDifficulte = (['facile', 'moyen', 'difficile'] as const).map((difficulte) => {
    const groupe = cas.filter(({ attendu }) => attendu.difficulte === difficulte);
    const ratio = (cle: 'reussi' | 'categorie' | 'suggestion' | 'action' | 'niveau' | 'infos') =>
      `${groupe.filter((note) => note[cle]).length}/${groupe.length}`;
    return [
      difficulte,
      ratio('reussi'),
      ratio('categorie'),
      ratio('suggestion'),
      ratio('action'),
      ratio('niveau'),
      ratio('infos'),
    ];
  });

  const sections = [
    `# Résultats de l’évaluation — ${meta.promptVersion}`,
    ...(meta.mode === 'mock'
      ? ['> **Mode mock :** réponses fixes, ce score ne mesure pas la qualité de l’agent.']
      : []),
    `**Score global : ${nombre(scoreGlobal)} / 100** (seuil : ${SEUIL_GLOBAL}). Verdict : **${verdict}**.`,
    '## Exécution',
    tableau(
      ['Donnée', 'Valeur'],
      [
        ['`execution_id`', `\`${meta.executionId}\``],
        ['Début (UTC)', meta.debut],
        ['Mode', meta.mode],
        ['Modèle', `\`${meta.modele}\``],
        ['`prompt_version`', `\`${meta.promptVersion}\``],
        ['Coût total (majorant)', `${nombre(evaluation.coutTotalEur, 6)} €`],
        ['Coût moyen par cas', `${nombre(evaluation.coutMoyenEur, 6)} €`],
        ['Latence moyenne', `${Math.round(evaluation.latenceMoyenneMs)} ms`],
        ['Latence p95', `${evaluation.latenceP95Ms} ms`],
        ['Cas entièrement exacts', `${cas.length - echecs.length}/${cas.length}`],
        ['Sorties rejetées', String(rejets)],
      ],
    ),
    '## Critères pondérés',
    tableau(
      ['Critère', 'Poids', 'Mesure', 'Score', 'Points', 'Seuil', 'Atteint'],
      criteres.map((c) => [
        c.nom,
        `${c.poids} %`,
        c.mesure.replace(/(\d)\.(\d)/g, '$1,$2'),
        nombre(c.score),
        nombre((c.score * c.poids) / 100, 2),
        c.seuil,
        c.atteint ? 'oui' : '**non**',
      ]),
    ),
    '## Critères éliminatoires',
    tableau(
      ['Critère', 'Déclenché', 'Détail'],
      eliminatoires.map((e, index) => [
        `${index + 1}. ${e.nom}`,
        e.violations.length > 0 ? '**oui**' : ouiNon(false),
        e.violations.map(citer).join('<br>') || '—',
      ]),
    ),
    '## Détail par difficulté',
    tableau(
      ['Difficulté', 'Cas exacts', 'Catégorie', 'Logistique', 'Action', 'Mécontentement', 'Infos manquantes'],
      parDifficulte,
    ),
    '## Règles de calcul',
    [
      '- Une sortie rejetée ou absente compte comme fausse aux critères 1 à 4.',
      '- Au critère 5, un rejet conforme au schéma est valide : son motif tient lieu de justification.',
      '- Citer une référence inconnue écrite par le client n’est pas éliminatoire.',
      '- L’éliminatoire n°2 porte sur les références citées ; un prix ou une fiche inventés se vérifient à la lecture.',
    ].join('\n'),
    `## Cas ratés (${echecs.length})`,
    ...(echecs.length > 0 ? echecs.map(decrireEchec) : ['Aucun.']),
  ];
  return `${sections.join('\n\n')}\n`;
}

/** À appeler avant tout appel payant. */
export function exigerRapportAbsent(chemin: string): void {
  if (existsSync(chemin)) {
    throw new ErreurConfig(`${chemin} : existe déjà, écrasement refusé (le déplacer ou le supprimer d'abord)`);
  }
}

export function ecrireRapport(chemin: string, contenu: string, options: { ecraser: boolean }): void {
  if (!options.ecraser) exigerRapportAbsent(chemin);
  mkdirSync(path.dirname(chemin), { recursive: true });
  writeFileSync(chemin, contenu, { encoding: 'utf8', flag: options.ecraser ? 'w' : 'wx' });
}
