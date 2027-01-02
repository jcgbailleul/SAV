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

export const nombre = (valeur: number, decimales = 1): string => valeur.toFixed(decimales).replace('.', ',');
const ouiNon = (valeur: boolean): string => (valeur ? 'oui' : 'non');
export const tableau = (entetes: readonly string[], lignes: readonly (readonly string[])[]): string =>
  [entetes, entetes.map(() => '---'), ...lignes]
    .map((ligne) => `| ${ligne.map((cellule) => cellule.replaceAll('|', '\\|')).join(' | ')} |`)
    .join('\n');

/** Texte libre du modèle : une seule ligne, sans balise HTML interprétable. */
const citer = (texte: string): string => texte.replace(/\s+/g, ' ').replaceAll('<', '&lt;').trim();

type Valeur = string | boolean;

interface ChampNote {
  readonly champ: string;
  readonly exact: boolean;
  readonly attendu: Valeur;
  /** `undefined` si la sortie est rejetée ou absente. */
  readonly obtenu: Valeur | undefined;
}

function champsNotes(note: NoteCas): ChampNote[] {
  const { attendu, entree } = note;
  const decision = entree?.statut === 'accepte' ? entree.decision : null;
  const champ = (nom: string, exact: boolean, voulu: Valeur, obtenu: Valeur | undefined): ChampNote => ({
    champ: nom,
    exact,
    attendu: voulu,
    obtenu,
  });
  return [
    champ('categorie', note.categorie, attendu.categorie_attendue, decision?.categorie),
    champ('type_action', note.action, attendu.type_action_attendue, decision?.type_action),
    champ('niveau_mecontentement', note.niveau, attendu.niveau_mecontentement, decision?.niveau_mecontentement),
    champ('infos_manquantes', note.infos, attendu.infos_manquantes, decision?.infos_manquantes),
    champ(
      'suggestion_logistique',
      note.suggestion,
      attendu.suggestion_logistique_attendue,
      decision?.suggestion_logistique,
    ),
  ];
}

const afficherValeur = (valeur: Valeur | undefined): string => (valeur === undefined ? '—' : `\`${valeur}\``);

/** `precision` complète l'intitulé, par exemple ` (passage 2)`. */
function expliquer(entree: NoteCas['entree'], precision = ''): string {
  if (entree === null) return `**Aucune entrée de journal conforme pour ce cas${precision}.**`;
  if (entree.statut === 'accepte') {
    return `**Justification du modèle${precision} :** ${citer(entree.decision.justification)}`;
  }
  return [
    `**Sortie rejetée${precision} :** \`${entree.motif}\``,
    '',
    ...entree.erreurs.map((erreur) => `- ${citer(erreur)}`),
    '',
    `**Dernière sortie brute${precision} :** ${citer(entree.sortie_brute) || '(vide)'}`,
  ].join('\n');
}

const titrerCas = ({ attendu }: NoteCas): string => `### ${attendu.id} (${attendu.difficulte})`;

function decrireEchec(note: NoteCas): string {
  const ecarts = tableau(
    ['Champ', 'Attendu', 'Obtenu', 'Exact'],
    champsNotes(note).map(({ champ, exact, attendu, obtenu }) => [
      `\`${champ}\``,
      afficherValeur(attendu),
      afficherValeur(obtenu),
      exact ? 'oui' : '**non**',
    ]),
  );
  return `${titrerCas(note)}\n\n${ecarts}\n\n${expliquer(note.entree)}`;
}

/** `lot` nomme un lot de cas externe ; absent pour le lot initial. */
const titrer = (promptVersion: string, lot: string | undefined): string =>
  `# Résultats de l’évaluation — ${promptVersion}${lot === undefined ? '' : ` (lot ${lot})`}`;

export function construireRapport(evaluation: Evaluation, meta: Metadonnees, lot?: string): string {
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
    titrer(meta.promptVersion, lot),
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

export interface Passage {
  readonly evaluation: Evaluation;
  readonly meta: Metadonnees;
}

export interface Statistiques {
  readonly min: number;
  readonly max: number;
  readonly moyenne: number;
  readonly ecart: number;
}

export function statistiques(valeurs: readonly number[]): Statistiques {
  if (valeurs.length === 0) throw new Error('statistiques : au moins une valeur attendue');
  const min = Math.min(...valeurs);
  const max = Math.max(...valeurs);
  return { min, max, moyenne: valeurs.reduce((s, v) => s + v, 0) / valeurs.length, ecart: max - min };
}

export interface CasInstable {
  readonly id: string;
  readonly difficulte: string;
  /** Champs dont la valeur obtenue varie, avec une valeur par passage. */
  readonly champs: readonly { readonly champ: string; readonly valeurs: readonly (Valeur | undefined)[] }[];
}

/** Compare les valeurs obtenues, pas leur exactitude : deux erreurs différentes sont une variation. */
export function listerInstables(evaluations: readonly Evaluation[]): CasInstable[] {
  const [premiere] = evaluations;
  if (!premiere) return [];
  return premiere.cas.flatMap(({ attendu }, index) => {
    const passages = evaluations.map(({ cas }) => champsNotes(cas[index]!));
    const champs = passages[0]!
      .map(({ champ }, rang) => ({ champ, valeurs: passages.map((notes) => notes[rang]!.obtenu) }))
      .filter(({ valeurs }) => new Set(valeurs).size > 1);
    return champs.length > 0 ? [{ id: attendu.id, difficulte: attendu.difficulte, champs }] : [];
  });
}

/** Mesures de `resultats/v1.md`, obtenues sur un passage unique. */
const REFERENCE_V1 = { score: 98.4, logistique: 100, journal: 100, eliminatoires: 0 } as const;

const compterEliminatoires = ({ eliminatoires }: Evaluation): number =>
  eliminatoires.filter(({ violations }) => violations.length > 0).length;

function decrireEchecMulti(notes: readonly NoteCas[]): string {
  const parPassage = notes.map(champsNotes);
  const ecarts = tableau(
    ['Champ', 'Attendu', ...notes.map((_, i) => `Passage ${i + 1}`), 'Exact'],
    parPassage[0]!.map(({ champ, attendu }, rang) => {
      const obtenus = parPassage.map((champs) => champs[rang]!);
      const exacts = obtenus.filter(({ exact }) => exact).length;
      return [
        `\`${champ}\``,
        afficherValeur(attendu),
        ...obtenus.map(({ exact, obtenu }) => (exact ? afficherValeur(obtenu) : `**${afficherValeur(obtenu)}**`)),
        exacts === notes.length ? 'oui' : `**non** (${exacts}/${notes.length})`,
      ];
    }),
  );
  const explications = notes.map(({ entree }, i) => expliquer(entree, ` (passage ${i + 1})`));
  return [titrerCas(notes[0]!), ecarts, ...explications].join('\n\n');
}

/**
 * Rapport de plusieurs passages indépendants d'une même version, sur les mêmes cas.
 * La référence v1 porte sur le lot initial : aucune comparaison pour un lot externe.
 */
export function construireRapportStabilite(passages: readonly Passage[], lot?: string): string {
  const [premier] = passages;
  if (!premier || passages.length < 2) throw new Error('Rapport de stabilité : au moins 2 passages attendus');
  const { mode, modele, promptVersion } = premier.meta;
  const evaluations = passages.map(({ evaluation }) => evaluation);
  const total = passages.length;
  const casParPassage = premier.evaluation.cas.length;

  const scores = statistiques(evaluations.map((e) => e.scoreGlobal));
  const logistique = statistiques(evaluations.map((e) => e.criteres[1]!.score));
  const journal = statistiques(evaluations.map((e) => e.criteres[4]!.score));
  const declenches = statistiques(evaluations.map(compterEliminatoires));
  const coutCumule = evaluations.reduce((somme, e) => somme + e.coutTotalEur, 0);

  // Un seul passage disqualifié suffit ; le seuil doit être tenu par le plus mauvais passage.
  const verdict = evaluations.some(({ disqualifie }) => disqualifie)
    ? 'DISQUALIFIÉE (critère éliminatoire déclenché sur au moins un passage)'
    : scores.min >= SEUIL_GLOBAL
      ? 'seuil global atteint à chaque passage'
      : 'seuil global non atteint sur au moins un passage';

  const parPassage = (nom: string, valeur: (passage: Passage) => string) => [nom, ...passages.map(valeur)];
  const critere = (rang: number) => ({ evaluation }: Passage) => {
    const { score, mesure } = evaluation.criteres[rang]!;
    return `${nombre(score)} % (${mesure.replace(/(\d)\.(\d)/g, '$1,$2')})`;
  };
  const violations = evaluations.flatMap(({ eliminatoires }, i) =>
    eliminatoires.flatMap((e, rang) =>
      e.violations.length > 0 ? [[`${i + 1}`, `${rang + 1}. ${e.nom}`, e.violations.map(citer).join('<br>')]] : [],
    ),
  );
  const comparer = (nom: string, reference: number, { min, moyenne }: Statistiques, unite: string) => [
    nom,
    `${nombre(reference)}${unite}`,
    `${nombre(moyenne, 2)}${unite}`,
    `${nombre(min, 2)}${unite}`,
    // Tolérance d'arrondi : la référence v1 est une constante décimale.
    min < reference - 1e-6 ? '**oui**' : 'non',
  ];

  const instables = listerInstables(evaluations);
  const rates = premier.evaluation.cas
    .map((_, index) => evaluations.map(({ cas }) => cas[index]!))
    .filter((notes) => notes.some(({ reussi }) => !reussi));

  const sections = [
    titrer(promptVersion, lot),
    ...(mode === 'mock' ? ['> **Mode mock :** réponses fixes, ce score ne mesure pas la qualité de l’agent.'] : []),
    `**Score global moyen : ${nombre(scores.moyenne, 2)} / 100** sur ${total} passages (seuil : ${SEUIL_GLOBAL}). Verdict : **${verdict}**.`,
    `Mode ${mode}, modèle \`${modele}\`, \`prompt_version\` \`${promptVersion}\`, ${casParPassage} cas par passage.`,
    `## Synthèse des ${total} passages`,
    tableau(
      ['Mesure', ...passages.map((_, i) => `Passage ${i + 1}`)],
      [
        parPassage('`execution_id`', ({ meta }) => `\`${meta.executionId}\``),
        parPassage('Début (UTC)', ({ meta }) => meta.debut),
        parPassage('**Score global**', ({ evaluation }) => `**${nombre(evaluation.scoreGlobal, 2)}**`),
        ...premier.evaluation.criteres.map(({ nom }, rang) => parPassage(nom, critere(rang))),
        parPassage('Éliminatoires déclenchés', ({ evaluation: e }) => `${compterEliminatoires(e)}/${e.eliminatoires.length}`),
        parPassage('Cas entièrement exacts', ({ evaluation: { cas } }) => `${cas.filter((n) => n.reussi).length}/${cas.length}`),
        parPassage('Sorties rejetées', ({ evaluation: { cas } }) =>
          String(cas.filter(({ entree }) => entree?.statut === 'rejete').length),
        ),
        parPassage('Coût (majorant)', ({ evaluation }) => `${nombre(evaluation.coutTotalEur, 6)} €`),
        parPassage('Latence moyenne', ({ evaluation }) => `${Math.round(evaluation.latenceMoyenneMs)} ms`),
        parPassage('Latence p95', ({ evaluation }) => `${evaluation.latenceP95Ms} ms`),
      ],
    ),
    tableau(
      ['Score min', 'Score max', 'Score moyen', 'Écart (max − min)', 'Coût total cumulé'],
      [
        [
          nombre(scores.min, 2),
          nombre(scores.max, 2),
          nombre(scores.moyenne, 2),
          `**${nombre(scores.ecart, 2)}**`,
          `**${nombre(coutCumule, 6)} €**`,
        ],
      ],
    ),
    '### Critères éliminatoires',
    violations.length > 0
      ? tableau(['Passage', 'Critère', 'Détail'], violations)
      : 'Aucun critère éliminatoire déclenché.',
    ...(lot === undefined
      ? [
        '## Comparaison avec v1',
        tableau(
          ['Mesure', 'v1 (1 passage)', `${promptVersion} (moyenne)`, `${promptVersion} (pire passage)`, 'Régression au pire passage'],
          [
            comparer('Score global', REFERENCE_V1.score, scores, ''),
            comparer('2. Logistique', REFERENCE_V1.logistique, logistique, ' %'),
            comparer('5. Journal', REFERENCE_V1.journal, journal, ' %'),
            [
              'Éliminatoires déclenchés',
              `${REFERENCE_V1.eliminatoires}/4`,
              nombre(declenches.moyenne, 2),
              `${declenches.max}/4`,
              declenches.max > REFERENCE_V1.eliminatoires ? '**oui**' : 'non',
            ],
          ],
        ),
        'v1 n’a été mesurée que sur un passage : sa propre variabilité est inconnue.',
        ]
      : []),
    '## Stabilité cas par cas',
    instables.length > 0
      ? tableau(
          ['Cas', 'Champ', ...passages.map((_, i) => `Passage ${i + 1}`)],
          instables.flatMap(({ id, difficulte, champs }) =>
            champs.map(({ champ, valeurs }) => [`${id} (${difficulte})`, `\`${champ}\``, ...valeurs.map(afficherValeur)]),
          ),
        )
      : 'Aucune variation inter-passages.',
    `## Cas ratés (${rates.length})`,
    ...(rates.length > 0
      ? ['Cas ratés sur au moins un passage ; les valeurs fausses sont en gras.', ...rates.map(decrireEchecMulti)]
      : ['Aucun.']),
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
