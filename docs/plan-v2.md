# Plan d’implémentation — v2 (calibration & stabilité)

> **Plan rédigé le 30 décembre 2026**, à partir de la référence [`v1.0`](../resultats/v1.md).  
> **Objectif :** tester **une seule modification métier** — la définition explicite de `niveau_mecontentement` dans [`docs/categories.md`](categories.md) et [`prompts/v2.md`](../prompts/v2.md) — puis mesurer la stabilité sur **3 passages live** selon [`docs/grille-evaluation.md`](grille-evaluation.md), dans un *worktree* Git séparé.

---

## 1. Principe directeur de la v2

**Une seule variable métier à la fois, mesurée sur plusieurs passages.**

- **Isolement strict :** la v2 s’exécute dans un *worktree* Git dédié (`git worktree add ../SAV-v2 -b feat/v2`), créé depuis le tag `v1.0`. `main`, le tag `v1.0`, `prompts/v1.md` et `resultats/v1.md` restent intacts pour permettre une comparaison directe.
- **Un seul changement sur le jugement :** `src/enrichissement/enrichir.ts`, `src/agent/controler.ts`, `src/llm/live.ts` et les schémas Zod métier ne changent pas. La seule évolution de l’agent porte sur le barème de `niveau_mecontentement`.
- **Évaluation sans modification du jeu de test :** `cas/`, `data/referentiel/` et `docs/grille-evaluation.md` restent en lecture seule. Aucun exemple ni numéro de cas du jeu de test n’est ajouté dans `docs/categories.md` ni dans `prompts/v2.md`.
- **Mesure de reproductibilité :** la v1 reposait sur un passage unique. La v2 évalue 3 passages live distincts (3 × 30 cas) afin d’observer l’écart éventuel de score et les variations cas par cas.

---

## 2. Périmètre strict de la v2

### Ce que la v2 fait
- Formalise les seuils de `niveau_mecontentement` (`faible` | `moyen` | `eleve`) dans `docs/categories.md` avant toute édition de prompt.
- Crée `prompts/v2.md` par copie de `prompts/v1.md` en ne remplaçant que la section `# Étape 2 : niveau_mecontentement`.
- Paramètre le CLI avec `--prompt <version>` (défaut `v1`, rétrocompatible) afin de pouvoir rejouer `v1` et `v2` avec le même harnais.
- Étend `src/cli/evaluate.ts` et `src/evaluation/rapport.ts` avec `--passages <N>` (défaut `1`) et `--execution-ids <uuid1,uuid2,...>` pour exécuter 3 passages indépendants ou les renoter depuis `output/logs/decisions.jsonl` sans nouvel appel payant.
- Produit `resultats/v2.md` contenant les 3 scores, l’écart `max - min`, la stabilité cas par cas, le coût total cumulé, les latences, les causes racines des cas encore faux ou instables et le verdict daté.

### Ce que la v2 ne fait pas
- **Pas de réécriture de la logique métier :** aucun changement sur le calcul des dates, la garantie à la date anniversaire, le catalogue, les doublons ni le contrôle post-modèle.
- **Pas d’ajout de modèle ou de mode *thinking* :** même modèle `deepseek-flash` et même réglage `LLM_REASONING_EFFORT=none` qu’en v1, afin de ne pas confondre l’effet du prompt avec celui du modèle.
- **Pas de réinjection de l’erreur Zod au 2e essai** (reportée à une itération ultérieure : 0 rejet constaté en v1).
- **Pas de nouveaux cas hors échantillon**, ni rédaction de brouillons d’e-mails, ni quantités par ligne logistique, ni interface web, ni MCP (voir section 8).
- **Pas d’ajustement aux annotations discutables** : aucun changement ne vise à forcer artificiellement `30/30` sur les cas identifiés comme ambigus ou incohérents en v1.

---

## 3. Baseline `v1.0` et règle d’arbitrage sur 3 passages

### Référence `v1.0` mesurée (30 décembre 2026)

Issu de [`resultats/v1.md`](../resultats/v1.md) (`execution_id` : `021fb6c6-9c70-4811-ab40-d01dd7ae2018`, `deepseek-flash`, `prompts/v1.md`, 1 passage) :

| Indicateur | Valeur `v1.0` |
| :--- | :---: |
| Score global | **98,4 / 100** (seuil : 85) |
| Critères éliminatoires | **0 / 4** |
| Critère 1 — Classification | 30/30 (`100,0`) |
| Critère 2 — Suggestions logistiques | 30/30 (`100,0`) |
| Critère 3 — Actions et ton | Actions 30/30, mécontentement **22/30** (`92,0`) |
| Critère 4 — Cas ambigus et infos manquantes | Infos 30/30, difficiles 10/10 (`100,0`) |
| Critère 5 — Journal de décision | 30/30 (`100,0`) |
| Critère 6 — Coût | `0,000860 €`/cas (`0,025812 €` total) |
| Critère 7 — Latence | Moyenne `856 ms`, p95 `1 108 ms` |
| Sorties rejetées | `0` |

*Rappel de sensibilité :* chaque cas de `niveau_mecontentement` pèse `0,2` point sur la note globale (`20 % × 30 % × 100 / 30`). Passer de `22/30` à `23/30` donne `98,6 / 100` ; `27/30` donne `99,4 / 100` ; `28/30` donne `99,6 / 100` ; `29/30` donne `99,8 / 100`.

### Règle d’arbitrage v2 (fixée avant tout appel live)

En application de la section 4 de [`docs/grille-evaluation.md`](grille-evaluation.md), étendue aux 3 passages pour exiger la stabilité, la `v2` est **retenue** uniquement si **toutes** les conditions suivantes sont réunies :

1. **Tolérance zéro éliminatoire :** `0 / 4` critère éliminatoire déclenché sur chacun des 3 passages.
2. **Aucune régression critique :** critère 2 (logistique) à `30/30` et critère 5 (journal) à `30/30` sur chacun des 3 passages.
3. **Progression réelle du score global :** la **moyenne** des 3 passages **et** le **pire passage** sont strictement supérieurs à `98,4 / 100` (soit au moins `98,6 / 100` sur chaque passage, les autres critères étant au maximum).

Si l’une des trois conditions échoue — y compris si deux passages dépassent `98,4` mais que le troisième retombe à `≤ 98,4` — la `v2` est **rejetée** (ou classée instable et non fusionnée dans `main`).

---

## 4. Garde-fous, isolation et budget de la v2

| Garde-fou | Mise en œuvre v2 | Effet attendu |
| :--- | :--- | :--- |
| **Worktree isolé** | `../SAV-v2` sur branche `feat/v2` | La référence `v1.0` et `main` restent intactes. |
| **Kill switch** | `AGENT_ENABLED=false` | Interrompt les commandes agent même avec `--prompt v2` ou `--passages 3`. |
| **Mode hors réseau** | `--mock` | Valide `prompts/v2.md` et la boucle 3 passages à `0 €`. |
| **Plafond de coût partagé** | `MAX_BATCH_COST_EUR=0.60` | Un seul `Budget` partagé entre les 3 passages (`3 × 30 = 90` cas). Coût majorant estimé à **~0,08 €** (`~0,077 €` en extrapolant le majorant v1 de `0,025812 € × 3`), sous réserve d’une longueur de prompt très proche. |
| **Tentatives bornées** | `MAX_RETRIES=2` | 2 appels maximum par cas et par passage. |
| **Protection des rapports** | `exigerRapportAbsent()` | Refuse d’écraser `resultats/v2.md` avant le premier appel payant. |
| **Isolation `attendus.json`** | Lecture différée après les 3 passages | Aucune réponse attendue n’est lue en A1, A2 ni pendant l’exécution live A3. |
| **Re-scoring gratuit** | `--execution-ids <id1,id2,id3>` | Permet de régénérer `resultats/v2.md` depuis `decisions.jsonl` sans repayer. |
| **Lecture seule sources** | `cas/`, `data/referentiel/`, `docs/grille-evaluation.md`, `prompts/v1.md`, `resultats/v1.md` | Préservés à l’identique dans le diff Git. |

---

## 5. Fichiers créés ou modifiés en v2

```text
.
├── docs/
│   ├── categories.md             # [A1] Définition explicite de niveau_mecontentement (commit seul)
│   └── plan-v2.md                # Ce plan de travail v2
├── prompts/
│   ├── v1.md                     # Intact (référence v1.0)
│   └── v2.md                     # [A2] Copie de v1.md + seule section niveau_mecontentement modifiée
├── src/
│   ├── agent/
│   │   ├── prompt.ts             # [A2] chargerPrompt(version = PROMPT_VERSION) avec validation /^v\d+$/
│   │   └── traiterCas.ts         # [A2] Champ optionnel promptVersion dans Contexte (défaut : 'v1')
│   ├── evaluation/
│   │   └── rapport.ts            # [A3] Rapport multi-passages (min/max/moyenne/écart, stabilité par cas)
│   └── cli/
│       ├── run.ts                # [A2] Option CLI --prompt <version> (défaut : v1)
│       └── evaluate.ts           # [A2] --prompt ; [A3] --passages <N> et --execution-ids <uuids>
├── resultats/
│   ├── v1.md                     # Intact (référence v1.0)
│   └── v2.md                     # [A3] Mesures des 3 passages live ; [A4] Causes racines + verdict daté
└── tests/
    ├── prompt.test.ts            # [A2] Chargement v1/v2, refus chemin invalide, trace prompt_version='v2'
    ├── evaluation.test.ts        # [A3] Validation --passages, stats stabilité, éliminatoire sur 1 passage
    └── analyse-v2.test.ts        # [A4] Cohérence causes racines + présence verdict daté (cas limites en mémoire)
```

*Note :* `src/enrichissement/enrichir.ts`, `src/agent/controler.ts`, `src/llm/live.ts`, `src/llm/mock.ts`, `src/schemas/` et `tests/analyse-v1.test.ts` ne sont pas modifiés.

---

## 6. Feuille de route v2 (4 sous-étapes séquentielles)

Chaque sous-étape suit le même rituel : validation du plan avant édition → implémentation et preuves → `/pre-commit-check` → commit atomique → `/clear`.

| Étape | Sous-objectif | Livrable visible & critère de fin |
| :---: | :--- | :--- |
| **A1** | **Figer la définition dans `docs/categories.md`** *(avant tout prompt)* | Définir les 3 niveaux (`faible`, `moyen`, `eleve`) sans citer de numéro de cas ni d’exemple issu de `cas/`. Documenter la règle choisie (combinaison du ton, de l’urgence et de l’incident de livraison/expédition, plutôt que le seul « préjudice concret » afin d’éviter de dégrader les pannes d’usage calmes). **Livrable :** commit unique contenant uniquement `docs/categories.md`. **Fait quand :** la règle permet de trancher les écarts ciblés (`cas-02`, `05`, `12`, `17`, `23` et `06` selon le libellé retenu) sans ouvrir `attendus.json`, tout en laissant explicitement `cas-27` (et les éventuels cas frontières comme `cas-28`) documentés comme discutables ; `npm test` reste vert. |
| **A2** | **Créer `prompts/v2.md` et paramétrer `--prompt`** | Copier `prompts/v1.md` vers `prompts/v2.md` en ne changeant que `# Étape 2 : niveau_mecontentement`. Ajouter `--prompt <version>` sur `run.ts` et `evaluate.ts` (incompatible avec `--execution-id`), valider le nom (`/^v\d+$/`), propager `promptVersion` dans `Contexte` pour journaliser `"prompt_version": "v2"`. **Livrable :** `diff -u prompts/v1.md prompts/v2.md` lisible en moins de 2 minutes. **Fait quand :** `npm run typecheck`, `npm test` et `npm run evaluer -- --mock --prompt v2` passent sans erreur (`0 €`). |
| **A3** | **Exécuter 3 passages live et mesurer la stabilité** | Ajouter `--passages <N>` (défaut `1`) avec un seul `Budget` partagé et `--execution-ids <uuid1,uuid2,...>` dans `evaluate.ts`, ainsi que le rendu multi-passages dans `rapport.ts` (min, max, moyenne, écart `max - min`, variations cas par cas, coûts cumulés, latences). Valider d’abord en `--mock --prompt v2 --passages 3`, puis lancer `npm run evaluer -- --live --prompt v2 --passages 3` (sans retoucher le prompt après coup). **Livrable :** `resultats/v2.md` avec les 3 scores, les 3 `execution_id`, l’écart, le coût total et les latences. **Fait quand :** les 3 passages sont tracés dans `decisions.jsonl` et `resultats/v2.md` vérifie les critères éliminatoires et les critères 2 et 5 face à `v1.0`. |
| **A4** | **Analyser les écarts et prononcer le verdict** | Sans modifier aucun code ni prompt, ajouter une ligne `**Cause racine :**` pour chaque cas encore raté ou instable dans `resultats/v2.md`, puis une section `## Comparaison v1 / v2 et verdict` datée (`YYYY-MM-DD`) appliquant la règle d’arbitrage de la section 3 (`v2 retenue` ou `v2 rejetée`). Ajouter `tests/analyse-v2.test.ts` (lecture seule, cas limites en mémoire). **Livrable :** section analyse + verdict chiffré et daté dans `resultats/v2.md`, `git diff --stat -- src prompts cas data docs` vide. **Fait quand :** `npm run typecheck` et `npm test` passent et la décision finale est documentée. |

### Détail de la définition A1 recommandée (à reporter dans `docs/categories.md`)

- **`faible`** : ton factuel ou courtois, sans urgence exprimée, sans agacement et sans incident de livraison/expédition (inclut une panne d’usage signalée calmement, une rétractation simple, une question d’information ou un simple renvoi de précaution).
- **`moyen`** : au moins un de ces signaux, même sur un ton courtois : urgence ou impatience exprimée ; gêne, déception modérée ou contestation calme ; première relance courtoise ; incident à la livraison ou à l’expédition (colis endommagé, casse transport, article manquant, erreur de référence expédiée).
- **`eleve`** : colère explicite ou irritation fortement marquée, mots forts ou jugement sévère, menace ou pression insistante (avis négatif, litige, exigence de dérogation), ou relances répétées restées sans réponse / engagement SAV non tenu.

*Note de vigilance :* l’emploi générique de « préjudice concret » risquerait de reclasser à tort des pannes d’usage calmes de `faible` vers `moyen` ; restreindre le critère factuel aux incidents de livraison/expédition limite ce risque. Si le commit A1 retient un libellé légèrement différent, c’est ce commit qui fait foi pour A2 et A4.

---

## 7. Clôture de la v2 et suites selon le verdict

### Cas 1 — Verdict : `v2 retenue`
1. Commiter A4 sur `feat/v2` après `/pre-commit-check`.
2. Fusionner `feat/v2` dans `main` (en conservant `v1.0` et `resultats/v1.md` intacts), puis poser le tag annoté :
   ```bash
   git switch main   # dans le dépôt principal ../SAV
   git merge --no-ff feat/v2 -m "merge: v2 retenue après évaluation sur 3 passages"
   git tag -a v2.0 -m "v2 retenue : <score_moyen>/100 (min <min>, max <max>), 0 éliminatoire"
   git push origin main v2.0
   ```
3. Mettre à jour `README.md` (mention du verdict v2 et lien vers `resultats/v2.md`) dans un commit `docs:` séparé.

### Cas 2 — Verdict : `v2 rejetée`
1. Ne **pas** fusionner `prompts/v2.md` comme nouvelle référence par défaut sur `main`.
2. Conserver la branche `feat/v2` et le rapport `resultats/v2.md` comme trace expérimentale (ou reporter uniquement les améliorations neutres du harnais multi-passages si souhaité).
3. Documenter la décision dans `resultats/v2.md` sans poser de tag `v2.0`.

---

## 8. Chantiers volontairement reportés (après v2)

- **Généralisation hors échantillon :** constitution d’un lot neuf de 10 à 15 tickets jamais vus lors de la rédaction de `v1` et `v2`.
- **Seconde tentative enrichie :** réinjection du motif d’erreur Zod ou post-contrôle dans le second appel (`MAX_RETRIES=2`) si des rejets apparaissent sur des cas inédits.
- **Brouillons d’e-mails clients :** rédaction encadrée, toujours bloquée derrière `npm run decider -- cas-NN --approuver`.
- **Fiche logistique détaillée :** précision des quantités par ligne d’article.
- **Interface de validation humaine légère :** uniquement si le volume quotidien dépasse le confort du CLI.
