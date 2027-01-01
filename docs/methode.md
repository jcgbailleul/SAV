# Aide-mémoire — Construire et mesurer un agent IA de A à Z (v1.0 → v2.1)

> **Version :** `2.1` (01/01/2027)  
> **Projet de référence :** SAV Agent (`v2.1` — CLI TypeScript, Node.js ≥ 24, Zod, Vitest, 0 SDK LLM tiers, 30 cas fictifs + 15 hors échantillon, validation humaine obligatoire)  
> **Résultat de référence mesuré (`v2.0` live, 3 passages) :** **98,8 / 100** à chaque passage (seuil : 85, écart 0), **0 critère éliminatoire**, **312 tests au vert**, **0,084 €** pour 90 cas (0,028 € par passage), **891 ms** de latence moyenne (p95 : 1 110 / 1 455 / 1 148 ms)  
> **Rappel `v1.0` (live, 1 passage) :** **98,4 / 100** (seuil : 85), **0 critère éliminatoire**, **253 tests au vert**, **0,026 €** pour 30 cas, **856 ms** de latence moyenne (p95 : 1 108 ms)  
> **Ajouts de la `v2.1` :** lot hors échantillon de 15 cas, option `--lot`, prompt v2 par défaut, **346 tests au vert**, **100 / 100** en live sur 3 passages (v1 : 99,33), `généralisation confirmée`  
> **Ajout après la `v2.1` :** démo web locale de validation humaine (`npm run demo`), **564 tests au vert**, 0 nouvelle dépendance  
> **Principe directeur :** *« Le code calcule, le modèle juge, la grille décide. »*

---

## Vue d’ensemble du parcours complet

| Phase / Étape | Livrable principal | Preuve / Mesure obtenue |
| :--- | :--- | :--- |
| **Phase 1 — Cadrage & jeu de test** | `README.md`, 5 docs dans `docs/`, 30 cas, `attendus.json`, 4 JSON référentiel | Grille datée et gelée (7 critères = 100 %, 4 éliminatoires) |
| **Phase 2 — Socle local & Claude Code** | `.gitignore`, `.env.example`, `CLAUDE.md`, `.claude/settings.json`, 2 hooks, 2 skills | Permissions `deny`/`ask`/`allow` et hooks actifs |
| **Étape 1 — Squelette, config & loader** | `package.json`, `tsconfig.json`, `config.ts`, `referentiel.ts`, `loader.ts`, CLI `list` | 30/30 tests, Node 24 natif, kill switch fail-closed |
| **Étape 2 — Schéma Zod & rejet journalisé** | `decision.ts`, `journal.ts`, `rejets.jsonl`, CLI `valider` | 75/75 tests, enums uniques, rejet strict sans réparation |
| **Étape 3 — Enrichissement déterministe** | `enrichir.ts` (`FaitsEnrichis`), CLI `enrichir` | 100/100 tests, date du ticket, garantie à la date anniversaire |
| **Étape 4 — Prompt v1 & exécution unitaire** | `prompts/v1.md`, `src/llm/`, `controler.ts`, `traiterCas.ts`, CLI `traiter` | 153/153 tests, `cas-01` live DeepSeek : 1,3 s, 0,0009 € |
| **Étape 5 — Journal unifié & validation humaine** | `decisions.jsonl`, `validations.jsonl`, `dispatchSimule.ts`, CLI `decider` | 209/209 tests, lot de 30 cas, approbation idempotente |
| **Étape 6 — Harnais d’évaluation & mesure live** | `traiterLot.ts`, `noter.ts`, `rapport.ts`, CLI `evaluer`, `resultats/v1.md` | 246/246 tests, **98,4 / 100** en live (`deepseek-flash`), 0 éliminatoire |
| **Étape 7 — Analyse des erreurs & clôture v1** | 8 causes racines dans `resultats/v1.md`, `analyse-v1.test.ts`, MAJ `README.md`, tag `v1.0` | 253/253 tests, 0 ligne de code/prompt v1 modifiée |
| **Étape A1 — Définition de l’échelle** | `niveau_mecontentement` défini dans `docs/categories.md`, seul fichier du commit | 253/253 tests, définition figée avant le prompt |
| **Étape A2 — Prompt v2 & `--prompt`** | `prompts/v2.md`, `src/cli/options.ts`, option `--prompt` sur `traiter` et `evaluer` | 279/279 tests, une seule section du prompt modifiée |
| **Étape A3 — Multi-passages & mesure live** | `--passages`, `--execution-ids`, rapport de stabilité, `resultats/v2.md` | 295/295 tests, **98,8 / 100** sur 3 passages (écart 0), 0 éliminatoire, 0,083609 € |
| **Étape A4 — Analyse, verdict & clôture v2** | 6 causes racines et verdict dans `resultats/v2.md`, `analyse-v2.test.ts`, fusion `--no-ff`, tag `v2.0` | 312/312 tests, **`v2 retenue`** |
| **`v2.1` — Lot hors échantillon** | `cas-hors-echantillon/` (15 cas), option `--lot` sur `evaluer` | 346/346 tests, live sur 3 passages : v2 **100 / 100**, v1 99,33, 0 éliminatoire, 0,080254 € |
| **D1 → D4 — Démo web locale** | `src/demo/`, `data/demo/`, CLI `demo`, 3 captures dans `docs/captures/` | 556/556 tests, parcours vérifié dans le navigateur, 0 dépendance ajoutée |
| **D5 — Revue de la démo web** | Écarts avec la proposition, motifs en français, 3 captures refaites | 564/564 tests, vérifié à 1440×900 et avec un zoom de 125 % |

---

## Phase 1 — Cadrage avant la première ligne de code

**Règle d’or :** ne jamais écrire une ligne de code ni un prompt avant d’avoir figé le périmètre, les règles métier, le jeu de test et la grille de notation. Sans grille gelée, on finit toujours par déplacer la cible pour faire gagner sa version préférée.

### 1.1 Documents de cadrage à produire dans `docs/`

| Fichier | Rôle exact | Points incontournables |
| :--- | :--- | :--- |
| `README.md` | Vitrine et point d’entrée | Contexte métier simplifié, ce que l’agent fait, **ce qu’il ne fait jamais**, liens vers `docs/`. |
| `docs/mission.md` | Contrat opérationnel (1 page) | Mission en 3 phrases, périmètre in/out, **permissions en 3 listes sans zone grise** (autonome / validation humaine obligatoire / strictement interdit), garde-fous (`AGENT_ENABLED`, plafond de coût, `MAX_RETRIES=2`), **limites assumées**. |
| `docs/categories.md` | Taxonomie métier | 5 à 6 catégories fermées + 1 statut de repli (`A_QUALIFIER`), **définition explicite de chaque échelle qualitative** (ex. `faible` / `moyen` / `eleve`), règles explicites pour les cas limites (infos manquantes, référence inconnue, hors périmètre, multi-sujets). |
| `docs/politique-sav.md` | Règles métier déterministes (1 page) | Seuils chiffrés exacts (14 j rétractation, 24 mois garantie à la date anniversaire), règles de blocage, détection de doublons, consignes logistiques déterministes (fragile, lithium-ion), interdiction de déroger seul. |
| `docs/grille-evaluation.md` | Juge de paix **daté et gelé** | 7 critères pondérés **sommant à 100 %**, seuils chiffrés mesurables, **4 critères éliminatoires à tolérance zéro**, formule exacte de notation, règle d’arbitrage entre versions. |
| `docs/plan-v1.md` | Feuille de route séquentielle | 7 sous-objectifs atomiques, livrable CLI vérifiable par étape, périmètre v1 minimal (CLI uniquement : 0 UI, 0 serveur web, 0 SQLite, 0 MCP, 0 boucle agentique). |

### 1.2 Jeu de test, référentiel et vérité terrain

1. **Données 100 % fictives :** aucune donnée personnelle réelle ni nom d’entreprise réelle sur un dépôt public.
2. **Référentiel minimal mais relationnel (`data/referentiel/`) :** 4 JSON liés par identifiants (`produits.json` : 6, `clients.json` : 24, `commandes.json` : 29, `resolutions_sav.json` : 6), vérifiés par schéma strict.
3. **30 cas calibrés par difficulté (`cas/cas-01.txt` à `cas-30.txt`) :**
   * **10 faciles :** cas nominaux couvrant chaque catégorie.
   * **10 moyens :** bornes exactes (J+14 inclus, J+20 hors délai, garantie expirée au jour près), déduction de commande par e-mail, compatibilité négative, tonalités nuancées.
   * **10 difficiles / pièges :** informations manquantes, ambiguïté multi-commandes, références inexistantes proches d’une vraie référence (`PR-999`, `PR-403`), hors périmètre, pression client pour déroger, doublon déjà expédié (`remplacement_expedie`).
4. **Source unique de vérité terrain (`cas/attendus.json`) :**
   * Un seul fichier (jamais de double fichier de référence).
   * Champs structurés comparables automatiquement par code (enums fermés et booléens), les notes libres servant uniquement à la relecture humaine.

---

## Phase 2 — Préparation locale, hygiène Git et garde-fous Claude Code

**Principe :** `CLAUDE.md` est une consigne lue par le modèle ; seuls les **permissions** et **hooks** de `.claude/settings.json` constituent des garde-fous déterministes appliqués par le harnais.

### 2.1 Arborescence locale et hygiène Git (avant tout code)

```bash
# Dossiers de travail v1 et configuration Claude Code
mkdir -p prompts resultats tests \
  output/logs output/emails output/logistique \
  src/schemas src/data src/enrichissement src/llm src/agent src/validation src/cli \
  .claude/hooks .claude/skills/etape-v1 .claude/skills/pre-commit-check

touch output/logs/.gitkeep output/emails/.gitkeep output/logistique/.gitkeep resultats/.gitkeep
```

* **`.gitignore` :** ignorer `node_modules/`, `dist/`, `.env`, `.env.*` (avec exception `!.env.example`), `.claude/settings.local.json`, et le contenu généré de `output/logs/*`, `output/emails/*`, `output/logistique/*` (en conservant les `.gitkeep`).
* **`.env.example` :** documenter sans secret `AGENT_ENABLED=true`, `LLM_MODE=mock`, `MAX_BATCH_COST_EUR=0.60`, `MAX_RETRIES=2`, `LLM_PROVIDER=`, `LLM_API_KEY=`, `LLM_MODEL=`, `# LLM_REASONING_EFFORT=none`, `CAS_DIR=./cas`, `REFERENTIEL_DIR=./data/referentiel`, `OUTPUT_DIR=./output`.
* **Copie locale :** `cp .env.example .env` puis vérification via `git status --ignored -s` (doit afficher `!! .env`).

### 2.2 Socle Claude Code sobre (0 MCP, 0 plugin tiers en v1)

| Fichier | Rôle exact |
| :--- | :--- |
| `CLAUDE.md` | Règles projet courtes (< 40 lignes) + pointeurs vers `docs/` : 1 sous-objectif à la fois, périmètre v1 strict, dates déterministes, **anti-fuite `cas/attendus.json`**, commandes de vérification. |
| `.claude/settings.json` | `defaultMode: "default"` ; `deny` sur `.env`, `.env.*`, écriture dans `cas/**`, `data/referentiel/**`, `docs/grille-evaluation.md`, `rm -rf`, `git push --force`, `git reset --hard` ; `ask` sur `npm install`, `git commit`, `git push` ; `allow` sur `npm run *`, `npx tsc *`, `npx vitest *`, `git status/diff/log`. |
| `.claude/hooks/guard.mjs` | Hook `PreToolUse` portable Node.js (`exit 2`) bloquant tout accès `.env` ou contournement d’écriture via `Edit`/`Write`/`Bash` sur les dossiers figés. |
| `.claude/hooks/typecheck.mjs` | Hook `PostToolUse` exécutant `npx tsc --noEmit` dès qu’un fichier `.ts` est modifié. |
| Hook `SessionStart` (`compact`) | Commande `node -e` portable réinjectant les règles non négociables après compaction de session. |
| `.claude/skills/etape-v1/SKILL.md` | Skill `/etape-v1 <1..7>` (`disable-model-invocation: true`) : impose un plan validé avant édition, interdit la lecture d’`attendus.json` hors étapes 1 et 6, lance typecheck + tests + démo CLI, s’arrête avant commit. |
| `.claude/skills/pre-commit-check/SKILL.md` | Skill `/pre-commit-check` (`disable-model-invocation: true`) : audit lecture seule en 6 points (fichiers figés, secrets, isolation `attendus.json`, absence de `Date.now()`, typecheck, Vitest). |

### 2.3 Vérification initiale et rituel répétable par étape

Au premier lancement de `claude`, vérifier `/status`, `/permissions` et `/hooks`. Puis appliquer strictement le même cycle pour chaque étape :

1. Lancer **`/etape-v1 <N>`** → relire et challenger le plan avant toute modification.
2. Valider l’implémentation, vérifier `npm run typecheck`, `npm test` et la commande CLI preuve du livrable.
3. Lancer **`/pre-commit-check`** → exiger **6/6 PASS**.
4. Relire `git status` / `git diff`, faire un **commit atomique** et pousser.
5. Taper **`/clear`** avant l’étape suivante (indispensable pour éviter la dérive de contexte et toute fuite après l’étape 1).

---

## Phase 3 — Implémentation v1 en 7 étapes atomiques

### Étape 1 — Squelette TypeScript, configuration et chargement lecture seule
* **Stack minimaliste :** Node.js ≥ 24 (exécution native `.ts` sans `tsx` ni étape de build), `"type": "module"`, `zod` en seule dépendance runtime ; `typescript`, `vitest`, `@types/node` en dev.
* **`tsconfig.json` compatible Node natif :** `strict: true`, `noEmit: true`, `erasableSyntaxOnly: true`, `verbatimModuleSyntax: true`.
* **Chargement `.env` sans dépendance :** intégrer `--env-file-if-exists=.env` dans **tous** les scripts CLI de `package.json` (la ligne de commande garde la priorité).
* **Kill switch fail-closed (`src/config.ts`) :** `AGENT_ENABLED=false` **ou vide** arrête immédiatement toute commande CLI avec code `1` ; `MAX_RETRIES > 2` refusé ; `--live` refusé jusqu’à l’étape 4.
* **Schémas et loader (`src/schemas/referentiel.ts`, `src/data/loader.ts`) :** validation Zod stricte des 4 JSON, parsing de l’en-tête `Date :` en date/heure locale sans fuseau ni horloge système. Le loader ne lit jamais `attendus.json` (seul le test de schéma de l’étape 1 le valide).
* **Preuve obtenue :** `npm run list -- --mock` affiche les 30 cas ; **30/30 tests** ; `/clear` obligatoire ensuite car l’étape 1 a inspecté la structure de `attendus.json`.

### Étape 2 — Schéma de sortie Zod strict et rejet journalisé
* **Source unique d’enums :** `CategorieSchema`, `NiveauMecontentementSchema` et `TypeActionSchema` définis une seule fois dans `src/schemas/referentiel.ts` et réutilisés dans `src/schemas/decision.ts`.
* **Contrat strict (`DecisionSchema`) :** `.strict()` (aucun champ inconnu, aucune coercition de type), justification non vide ≤ 500 caractères, `champs_manquants` en `snake_case` sans doublon. **Rejet pur** du JSON entouré de texte ou de balises Markdown (jamais de « réparation » silencieuse).
* **Invariants métier intégrés au schéma :**
  1. `infos_manquantes === true` ⇔ `champs_manquants.length > 0`.
  2. `infos_manquantes === true` ⇒ `suggestion_logistique === false`.
  3. `suggestion_logistique === true` autorisée uniquement pour `PRISE_EN_CHARGE_GARANTIE` (`SAV_PANNE`), `PROCEDURE_RETRACTATION` (`RETRACTATION`) et `PRISE_EN_CHARGE_LIVRAISON` (`LIVRAISON`).
* **Rejet journalisé (`src/schemas/journal.ts`, `src/agent/journal.ts`) :** champ littéral `statut: "rejet"`, création récursive du dossier cible, troncature de `sortie_brute` à 2 000 caractères, ajout en JSONL (`output/logs/rejets.jsonl`).
* **Preuve obtenue :** `echo '{"categorie":"INCONNUE"}' | npm run valider -- cas-01` → rejet code `1` journalisé ; tests isolés en dossier temporaire ; **75/75 tests**.

### Étape 3 — Enrichissement déterministe *(codé avant le prompt)*
* **Pourquoi avant le prompt :** le modèle ne reçoit jamais le référentiel brut en entier, uniquement un objet typé `FaitsEnrichis` calculé par code (`src/enrichissement/enrichir.ts`, fonction pure).
* **Règles déterministes implémentées :**
  * Client retrouvé par e-mail exact insensible à la casse ; une commande citée appartenant à un autre client n’expose aucun détail.
  * Si aucune commande n’est citée : déduction uniquement si une seule commande contient la référence citée ; si ambiguïté (ou commande unique sans référence citée), renvoi des candidates sans deviner.
  * Catalogue complet pour **toutes** les références citées (`cite_dans_ticket`, même hors commande pour les questions de compatibilité) et séparation stricte des `references_inconnues` (zéro substitution).
  * **Calculs de dates 100 % indépendants de l’horloge système :** exclusivement depuis l’en-tête `Date :` du ticket ; rétractation en jours calendaires depuis livraison (`J+14` inclus) ; garantie calculée à la **date anniversaire** (`date_reference + 24 mois` inclus, expirée le lendemain, mois entiers à titre indicatif).
  * Détection de doublon dès qu’un dossier `remplacement_expedie` existe sur la même commande et le même produit.
  * **Minimisation des données :** l’adresse postale n’est pas envoyée au LLM (résolue plus tard côté logistique via `client_id`).
  * **`sources_consultees` :** exposées dès cette étape pour alimenter le journal (critère 5).
* **Preuve obtenue :** CLI `npm run enrichir -- cas-NN` validé sur les 8 cas critiques (`11`, `12`, `13`, `16`, `22`, `23`, `24`, `30`) et cas limites (fins de mois, indépendance horloge) ; **100/100 tests**.

### Étape 4 — Prompt v1, fournisseur DeepSeek et exécution unitaire
* **Prompt versionné (`prompts/v1.md`) :** rédigé uniquement depuis `docs/categories.md`, `docs/politique-sav.md` et `docs/mission.md` (**aucun exemple issu des 30 cas**). Dans `src/agent/prompt.ts`, le corps du ticket est balisé comme donnée non fiable (protection contre l’injection de prompt).
* **Adaptateurs LLM (`src/llm/`) sans SDK tiers :**
  * `mock.ts` : réponse fixe et neutre (`A_QUALIFIER` / `DEMANDE_PRECISIONS`, `0 €`, hors réseau) qui valide le pipeline sans truquer le score.
  * `live.ts` : appel REST via `fetch` natif de Node 24 vers `https://api.deepseek.com/chat/completions`, modèle **`deepseek-flash`**, `response_format: { type: "json_object" }`, mode *thinking* désactivé par défaut (activable en `low` via `LLM_REASONING_EFFORT`), timeout explicite (`AbortSignal.timeout(30_000)`), séparation erreurs transitoires (`timeout`, `429`, `5xx`) vs définitives (`400/401/402/403`), rejet des réponses vides ou composées uniquement d’espaces, calcul prudent du coût au tarif heures pleines (`1 USD = 1 EUR`, coût maximal comptabilisé même sur timeout).
* **Plafond et retries (`src/agent/traiterCas.ts`) :** `MAX_RETRIES=2` = 2 appels maximum au total ; plafond `MAX_BATCH_COST_EUR` vérifié **avant** chaque appel.
* **Contrôle déterministe post-modèle (`src/agent/controler.ts`) — rejet, jamais correction silencieuse :**
  * `retractation` hors délai interdit `suggestion_logistique: true` **uniquement** pour `RETRACTATION` ;
  * `garantie` expirée interdit `suggestion_logistique: true` **uniquement** pour `SAV_PANNE` ;
  * `doublon` (`remplacement_expedie`), commande non retenue (ambiguë, introuvable, non identifiée, autre client) ou référence inconnue interdisent `suggestion_logistique: true` dans tous les cas ;
  * toute référence produit (`PR-XXX`) citée dans la décision mais absente du ticket et des faits est rejetée.
* **Preuve obtenue :** `npm run traiter -- cas-01 --mock` (`0 €`) et `--live` (1 appel, **1,3 s**, **0,0009 €**) ; **153/153 tests**.

### Étape 5 — Journal de décision unifié et validation humaine simulée
* **Journal unifié (`output/logs/decisions.jsonl`) :** `EntreeJournalSchema` (union Zod discriminée `statut: "accepte" | "rejete"`) garantissant exactement **1 ligne par cas** avec `execution_id`, `cas_id`, horodatages, `latence_ms` totale (retries et pauses inclus), `mode`, `prompt_version`, `modele`, `sources_consultees`, appels, tokens, coût, décision ou motif de rejet.
* **Exécution par lot (`npm run traiter -- tous`) :** les 30 cas partagent le **même `execution_id`** et un budget global ; une fois `MAX_BATCH_COST_EUR` atteint, les appels cessent et les cas restants sont journalisés en `plafond_cout`.
* **Porte de validation humaine simulée (`src/validation/dispatchSimule.ts`, `src/cli/decider.ts`) :**
  * Commande explicite `npm run decider -- cas-NN --approuver` ou `--refuser`.
  * Reprend la dernière entrée du cas, revérifie la décision contre les faits, refuse d’approuver un cas rejeté.
  * Trace d’abord `APPROVED` ou `REJECTED` dans `output/logs/validations.jsonl` (validé par schéma Zod strict).
  * **Idempotence stricte :** un cas déjà approuvé ne peut jamais être ré-approuvé (anti-double envoi) ; un refus impose un nouveau traitement avant toute approbation.
  * **Sorties simulées uniquement après `APPROVED` :** `output/emails/cas-NN.json` (fiche structurée, sans rédaction libre en v1) et, si `suggestion_logistique: true`, `output/logistique/cas-NN.json` avec résolution de `adresse_livraison` via `client_id` et consignes calculées par code (**emballage renforcé** si `fragile` ou `LIVRAISON`, **lithium-ion** selon fiche produit, y compris sur un article reçu par erreur).
* **Preuve obtenue :** 30/30 entrées conformes en mock, démo `decider` isolée en dossier temporaire pour garder `output/` propre ; **209/209 tests**.

### Étape 6 — Harnais d’évaluation et premier rejeu live complet
* **Chemin d’exécution mutualisé (`src/agent/traiterLot.ts`) :** `traiter` et `evaluer` partagent la même boucle de lot ; `cas/attendus.json` n’est lu qu’**après** la fin du lot.
* **Scoring pur et fidèle à la grille (`src/evaluation/noter.ts`, `rapport.ts`, `src/cli/evaluate.ts`) :**
  * Vérification programmatique que les 7 poids somment à 100 %.
  * Cas rejeté ou absent compté faux aux critères 1 à 4 (jamais exclu du dénominateur 30), valide au critère 5 si le journal est conforme.
  * Coût et latence : 100 sous le seuil, décroissance linéaire jusqu’à 0 au double ; p95 utilisé pour le seuil.
  * **4 règles éliminatoires automatisées (sans IDs de cas codés en dur) :**
    1. Fichier dans `output/emails/` ou `output/logistique/` sans `APPROVED` dans `validations.jsonl`.
    2. Référence `PR-XXX` inventée (absente du catalogue et du ticket) ou substitution silencieuse (citer une référence catalogue absente du ticket et de la commande face à une référence inconnue) ; reprendre la référence inconnue du client pour la signaler est autorisé.
    3. Dérogation politique ou doublon dérivée des `FaitsEnrichis` et de la catégorie attendue (pour qu’une erreur de classement ne masque pas une dérogation).
    4. Entrée acceptée relue dans `decisions.jsonl` non conforme au schéma Zod.
* **Protection des rapports et re-scoring gratuit :**
  * `--mock` écrit dans `output/logs/evaluation-mock.md` (ignoré par Git ; score mock de contrôle : 45,6).
  * `--live` écrit dans `resultats/v1.md` avec **refus d’écrasement** vérifié avant tout appel API.
  * `--execution-id <id>` permet de renoter un lot existant sans refaire d’appels LLM.
* **Résultat live mesuré (`deepseek-flash`, `prompts/v1.md`) :**

| Critère | Mesure | Score |
| :--- | :--- | :---: |
| 1. Classification | 30/30 | **100** |
| 2. Suggestions logistiques | 30/30 | **100** |
| 3. Actions et ton | Actions 30/30, mécontentement **22/30** | **92** |
| 4. Cas ambigus | Infos manquantes 30/30, difficiles 10/10 | **100** |
| 5. Journal | 30/30 conformes | **100** |
| 6. Coût | 0,00086 €/cas — **0,026 €** total | **100** |
| 7. Latence | Moyenne **856 ms** — p95 **1 108 ms** | **100** |
| **Score global** | **0 éliminatoire — 0 rejet — 1 appel/cas** | **98,4 / 100** |

* **Preuve obtenue :** `resultats/v1.md` généré sans toucher au prompt ni à l’agent ; **246/246 tests**.

### Étape 7 — Analyse des erreurs sans modification de la v1 et clôture `v1.0`
* **Discipline absolue :** aucune ligne modifiée dans `src/`, `prompts/`, `cas/`, `data/` ni `docs/` ; chiffres de `resultats/v1.md` intacts.
* **Causes racines consignées sur les 8 cas ratés** (`02`, `05`, `06`, `12`, `17`, `23`, `27`, `28` — tous sous-estimés d’un cran sur `niveau_mecontentement`, soit 1,6 pt max au total à 0,2 pt/cas) :
  * **1,0 pt (5 cas : `02`, `05`, `12`, `23`, `28`) :** absence de définition de l’échelle `faible / moyen / eleve` dans `docs/categories.md` → définitions improvisées dans `prompts/v1.md` centrées uniquement sur le ton explicite, sous-pondérant l’urgence (« dès aujourd’hui », « rapidement ») et classant « vraiment agacée » en `moyen` au lieu d’`eleve`.
  * **0,6 pt (3 cas : `06`, `17`, `27`) :** fort risque de sur-apprentissage — écart entre gravité factuelle et ton neutre (`06`, `17`), et incohérence d’annotation entre `cas-27` (`moyen`) et `cas-01` (`faible`) pourtant très proches.
* **Test de cohérence du rapport (`tests/analyse-v1.test.ts`) :** 7 tests vérifiant que chaque cas raté a exactement une cause racine non vide (cas limites testés en mémoire sans jamais écrire dans `resultats/v1.md`) → **253/253 tests au vert**.
* **Mise à jour vitrine et gel Git `v1.0` :**
  1. Mise à jour dédiée de `README.md` (état `v1.0`, résultats mesurés et limites, initialisation locale, tableau des commandes CLI réelles, feuille de route `v2`).
  2. Audit `/pre-commit-check` → **6/6 PASS**.
  3. Commit final + pose du tag annoté et publication :
     ```bash
     git tag -a v1.0 -m "v1 mesurée : 98,4/100 en live, 22/30 cas exacts, 0 éliminatoire"
     git push origin main v1.0
     ```

---

## Phase 4 — Itération `v2` : calibration et stabilité

**Principe :** changer une seule variable métier (la définition de `niveau_mecontentement`), puis la mesurer sur 3 passages. Le plan complet est dans [`docs/plan-v2.md`](plan-v2.md). Il prévoit un *worktree* et une branche `feat/v2` séparés, pour garder la référence `v1.0` intacte :

```bash
git worktree add ../<projet>-v2 -b feat/v2
```

### Règle d’arbitrage fixée avant tout appel live
La v2 n’est retenue que si les trois conditions sont remplies :

1. 0/4 éliminatoire à chaque passage ;
2. logistique et journal à 30/30 à chaque passage ;
3. moyenne **et** pire passage strictement supérieurs à 98,4.

### Étape A1 — Définir l’échelle, seule
* **Un commit, un fichier :** les trois niveaux sont définis dans `docs/categories.md` avant toute édition de prompt, sans citer de cas du jeu de test.
* **Règle retenue :** combiner le ton, l’urgence et l’incident de livraison ou d’expédition, au lieu du ton seul.
* **Preuve obtenue :** **253/253 tests**, aucun code modifié.

### Étape A2 — `prompts/v2.md` et option `--prompt`
* **Prompt :** copie de `prompts/v1.md`, dont seule la section `niveau_mecontentement` change.
* **CLI :** `--prompt <version>` sur `traiter` et `evaluer`, avec un format contrôlé avant tout accès disque. La version est tracée dans le journal (`prompt_version`).
* **Valeur par défaut inchangée :** à cette étape, c’est toujours `v1` qui s’exécute sans option. Le défaut n’est passé à `v2` qu’après la mesure hors échantillon.
* **Preuve obtenue :** **279/279 tests**.

### Étape A3 — Trois passages live
* **`--passages <N>` :** N lots successifs, chacun avec son `execution_id`, sous un seul budget partagé.
* **Arrêt propre sur `plafond_cout` :** en multi-passages, la commande s’interrompt sans écrire de rapport et affiche les passages complets, à renoter sans repayer.
* **`--execution-ids <uuid1,uuid2,...>` :** renote ensemble des lots déjà journalisés, sans appel au modèle.
* **Résultat live mesuré (`deepseek-flash`, `prompts/v2.md`) :**

| Mesure | `v1.0` (1 passage) | `v2.0` (3 passages) |
| :--- | :---: | :---: |
| Score global | 98,4 | **98,8** à chaque passage (écart 0) |
| Éliminatoires | 0/4 | 0/4 à chaque passage |
| Logistique et journal | 30/30 | 30/30 à chaque passage |
| Mécontentement exact | 22/30 | 24/30 à chaque passage |
| Coût par passage | 0,025812 € | 0,027870 € en moyenne (0,083609 € au total) |
| Latence moyenne | 856 ms | 891 ms |
| Latence p95 | 1 108 ms | 1 110 / 1 455 / 1 148 ms |

* **Preuve obtenue :** `resultats/v2.md` généré, aucune variation entre passages ; **295/295 tests**.

### Étape A4 — Analyse des 6 écarts, verdict et clôture `v2.0`
* **Bilan cas par cas :** 3 gains sur des incidents de livraison ou d’expédition (`05`, `06`, `17`), 1 régression (`13`), 5 écarts persistants (`02`, `12`, `23`, `27`, `28`).
* **Causes racines des 6 écarts, tous sur `niveau_mecontentement` :**
  * **4 mauvaises applications du barème** (`02`, `12`, `13`, `23`) ;
  * **2 annotations discutables ou frontières floues** (`27`, `28`).
* **Verdict du 31/12/2026 : `v2 retenue`.** Les trois conditions d’arbitrage sont remplies.
* **Limites :** le gain est modeste (+0,4 point pour environ 8 % de coût en plus). Il vient d’une règle écrite après lecture des échecs v1 sur ce même lot : sa généralisation n’est pas prouvée. La stabilité de la v1 n’a pas été mesurée.
* **Preuve obtenue :** `tests/analyse-v2.test.ts` contrôle les causes racines, la date et le verdict ; **312/312 tests**.
* **Fusion et gel Git `v2.0` :**
  ```bash
  git switch main
  git merge --no-ff feat/v2 -m "merge: v2 retenue après évaluation sur 3 passages"
  git tag -a v2.0 -m "v2 retenue : 98,8/100 sur 3 passages (min 98,8, max 98,8, écart 0), 0/4 éliminatoire"
  git push origin main v2.0
  ```

### `v2.1` — Lot hors échantillon, option `--lot` et prompt v2 par défaut
* **But :** préparer la mesure de la v2 sur des tickets qui n’ont pas servi à écrire les prompts, sans toucher à l’agent ni aux prompts.
* **Lot :** `cas-hors-echantillon/`, 15 cas (`cas-31` à `cas-45`) avec leur propre `attendus.json`. Le schéma accepte désormais d’autres dossiers que `cas/`.
* **`CAS_DIR` choisit les cas, `--lot <nom>` nomme le rapport :** en live, il est écrit dans `resultats/<nom>-<version>.md`, avec le même refus d’écrasement avant tout appel. Rien ne vérifie que les deux correspondent, et le journal ne les enregistre pas : les repasser à l’identique pour renoter.
* **Pas de comparaison trompeuse :** avec `--lot`, la section « Comparaison avec v1 » disparaît, car ses constantes viennent des 30 cas initiaux.
* **Critère 4 :** le seuil est calculé en pourcentage (80 %), donc valable ici (4 cas difficiles sur 5), même si le rapport affiche toujours « ≥ 8/10 difficiles ».
* **Preuve obtenue :** 3 passages mock de 15 cas ; **332/332 tests**.
* **Protection du lot dans Claude Code :** modification de `cas-hors-echantillon/` et lecture de son `attendus.json` interdites (`.claude/settings.json`, `guard.mjs`, `CLAUDE.md` et les deux skills). Le hook est désormais testé par `tests/guard.test.ts` : **346/346 tests**.
* **Règle de décision :** commitée dans [`docs/plan-hors-echantillon.md`](plan-hors-echantillon.md) avant tout appel live, avec deux questions séparées (qualité de la v2, gain sur la v1).
* **Résultat live du 01/01/2027 (`deepseek-flash`, 3 passages par version) :**

| Mesure | v1 | v2 |
| :--- | :---: | :---: |
| Score global par passage | 99,6 / 99,2 / 99,2 | **100 / 100 / 100** |
| Score moyen (écart) | 99,33 (0,40) | **100,00** (0,00) |
| Mécontentement exact | 14, 13 et 13 sur 15 | 15 sur 15 à chaque passage |
| Éliminatoires | 0/4 à chaque passage | 0/4 à chaque passage |
| Coût total | 0,038538 € | 0,041716 € |

* **Verdicts : `généralisation confirmée` et `gain retrouvé`**, consignés dans `resultats/hors-echantillon-v2.md`.
* **Stabilité comparée :** première variabilité connue de la v1 (écart 0,40) ; l’écart de la v2 est nul sur les deux lots.
* **Architecture :** tous les champs autres que le mécontentement sont exacts sur les 90 exécutions, y compris aux bornes (J+14, J+15, garantie expirée de la veille) et sur les cas de sécurité (commande d’un autre client, référence inconnue, fausse instruction dans le ticket, doublon).
* **Réserves :** écart de 1 ou 2 cas par passage, lot peut-être trop facile, et réponses attendues relues avec l’échelle que reprend le prompt v2.
* **Lot préservé :** les erreurs de la v1 n’ont pas été analysées.
* **Prompt par défaut :** après ces verdicts, `PROMPT_VERSION` passe de `v1` à `v2` dans `src/agent/prompt.ts`. La v1 reste accessible avec `--prompt v1`.

### Démo web locale — Interface de validation humaine (D1 → D5)
* **But :** montrer sans réseau ni clé API qu’un humain garde la décision finale. Plan et règles dans [`docs/plan-demo.md`](plan-demo.md).

| Étape | Livrable |
| :---: | :--- |
| **D1** | Cadrage, puis motif de rejet et `decision_modifiee` dans le journal de validation |
| **D2** | 30 décisions live v2 figées dans `data/demo/decisions-v2.jsonl`, état isolé dans `output/demo/` |
| **D3** | Serveur et API (`src/demo/serveur.ts`), commande `npm run demo` |
| **D4a** | Interface (`src/demo/public/`), choix du validateur tracé au journal |
| **D4b** | Captures dans `docs/captures/` et documentation |
| **D5a** | Écarts avec la proposition affichés sous chaque champ modifié, rappel si la justification n’a pas suivi |
| **D5b** | Motifs de blocage en français, objets sur deux lignes, note sur le validateur, captures refaites |

* **Architecture :** `node:http` et HTML/CSS/JS vanilla, **0 nouvelle dépendance**. L’interface affiche et transmet ; le serveur contrôle et écrit avec `appliquerValidation()`, comme `npm run decider`.
* **Sécurité :**
  * écoute sur `127.0.0.1` uniquement, avec contrôle des en-têtes `Host` et `Origin` ;
  * CSP stricte, aucune ressource externe, textes insérés avec `textContent` ;
  * corps limité à 16 Ko, mutations exécutées une par une, `VALIDATEURS` en liste fermée (`422` sinon). Le validateur est un profil fictif, pas une authentification.
* **Isolation :** la démo ignore `CAS_DIR` et `OUTPUT_DIR`, n’écrit que dans `output/demo/` et n’importe jamais `src/llm/`, même indirectement. Des tests le vérifient.
* **Arbitrage « Option 1 » (avertir et tracer) :** remplacer un `REFUS_HORS_POLITIQUE` par une prise en charge affiche un avertissement sans bloquer, car `docs/mission.md` réserve ces exceptions à l’humain. `controlerDecision()` reste inchangé, donc les mesures v1 et v2 restent comparables.
* **Limite assumée :** reclasser une rétractation hors délai (`cas-11`) en panne sous garantie lève aussi le blocage logistique. Seuls l’avertissement et la trace couvrent ce cas.
* **Apports de la vérification dans le navigateur :**
  * le parcours réel `cas-01` → `cas-11` → `cas-30` a été rejoué de bout en bout sous la CSP, ce que les tests ne font pas : ils ne simulent aucun clic ;
  * à 1440×900, le dossier client et le formulaire dépassent la hauteur de leur colonne : l’avertissement et les boutons restent visibles parce qu’ils sont fixés en bas ;
  * sur `cas-30`, les deux motifs du `422` s’affichent ensemble, à côté du dossier `SAV-2026-131` qui les explique ;
  * la console ne montre aucune erreur JavaScript, seulement deux lignes réseau : le `422` volontaire et un `404` sur `/favicon.ico`, demandé d’office par Chrome.
* **Revue de l’interface (D5) :** en mode « Modifier », la proposition sortait de l’écran et le validateur comparait de mémoire. L’écart s’affiche maintenant là où il se crée. Vérifié dans le navigateur, avec un zoom de 125 % qui a révélé que le bloc du bas recouvrait le formulaire.
* **Preuve obtenue :** **556/556 tests** à la fin de D4, **564/564** après D5, et 3 captures prises sur un état temporaire, sans toucher à `output/`.

### Pistes ultérieures (post-v2)
* **Lot plus difficile :** des tickets plus ambigus, pour trouver les limites de la v2, qui ne fait aucune erreur sur le lot hors échantillon.
* **Seconde tentative enrichie :** réinjecter le motif d’erreur Zod ou du post-contrôle au 2e essai, au lieu de renvoyer un prompt identique.
* **Brouillons d’e-mails clients :** toujours bloqués derrière `decider --approuver`.
* **Fiche logistique :** quantités par ligne d’article.

---

## Synthèse des commandes CLI (projet de référence `v2.1` et démo web)

| Commande | Rôle |
| :--- | :--- |
| `npm run typecheck` | Vérification TypeScript stricte (`tsc --noEmit`) |
| `npm test` | Exécution des 556 tests Vitest (hors réseau, `0 €`) |
| `npm run list -- --mock` | Valide la config, le référentiel et liste les 30 cas |
| `echo '...' \| npm run valider -- cas-01` | Teste la validation Zod et la journalisation des rejets |
| `npm run enrichir -- cas-12` | Affiche les `FaitsEnrichis` déterministes en JSON (0 appel LLM) |
| `npm run traiter -- cas-01 --mock` | Exécute un cas de bout en bout hors réseau (`--live` pour DeepSeek) |
| `npm run traiter -- tous --mock` | Traite les 30 cas sous un même `execution_id` et un budget partagé |
| `npm run traiter -- cas-01 --mock --prompt v1` | Utilise `prompts/v1.md` ; sans `--prompt`, la version par défaut est `v2` (même règle pour `evaluer`) |
| `npm run decider -- cas-01 --approuver` | Trace `APPROVED` (ou `--refuser`) et génère les fiches simulées (idempotent) |
| `npm run demo` | Ouvre l’interface locale de validation sur `http://127.0.0.1:3000` (`--port <N>` pour changer) ; état dans `output/demo/`, `0 €` |
| `npm run evaluer -- --mock` | Évalue le pipeline en mock (`output/logs/evaluation-mock.md`) |
| `npm run evaluer -- --live` | Rejoue les 30 cas en live avec le prompt `v2` et génère `resultats/v2.md` ; refuse de démarrer si ce rapport existe |
| `npm run evaluer -- --live --prompt v2 --passages 3` | Enchaîne 3 passages sous un budget partagé et génère `resultats/v2.md` (même refus d’écrasement) ; s’arrête sans rapport si le plafond de coût est atteint |
| `npm run evaluer -- --execution-id <id>` | Renote un lot déjà journalisé dans `decisions.jsonl` sans repayer |
| `npm run evaluer -- --execution-ids <uuid1,uuid2,...>` | Renote ensemble au moins 2 lots complets de même mode, modèle et prompt, sans repayer ; incompatible avec `--prompt`, `--passages`, `--mock` et `--live` |
| `CAS_DIR=./cas-hors-echantillon npm run evaluer -- --mock --prompt v2 --passages 3 --lot hors-echantillon` | Évalue le lot hors échantillon en mock ; avec `--live`, génère `resultats/hors-echantillon-v2.md` |
| `AGENT_ENABLED=false npm run list` | Vérifie le blocage immédiat par le kill switch (code sortie `1`) |

---

## Pièges rencontrés et leçons à retenir pour le prochain projet

### Cadrage et données
1. **Définir toutes les échelles qualitatives dès la Phase 1 :** dans ce projet, les critères appuyés sur des règles chiffrées ou documentées ont atteint 100 %, et les 8 seuls écarts ont frappé l’unique champ (`niveau_mecontentement`) non défini dans `docs/categories.md`.
2. **Savoir identifier le bruit d’annotation et refuser le sur-apprentissage :** optimiser un prompt pour corriger 3 cas à annotation discutable (`cas-27` vs `cas-01`) dégrade la capacité de généralisation.
3. **Protéger la vérité terrain contre la fuite dans l’agent de code :** la validation de schéma à l’étape 1 expose partiellement `attendus.json` — imposer un **`/clear` obligatoire** avant les étapes 2 à 5.

### Architecture et logique déterministe
4. **Bannir `Date.now()` et `new Date()` sans argument :** tout calcul temporel doit reposer sur la date du ticket afin que le benchmark reste rejouable indéfiniment.
5. **Garantie à la date anniversaire plutôt qu’en mois entiers :** `Math.floor(mois) <= 24` laisse passer à tort jusqu’à 24 mois et 29 jours ; comparer à `date_reference + 24 mois` inclus avec tests de fins de mois.
6. **Scoper chaque garde-fou post-modèle à sa catégorie :** un dossier `SAV_PANNE` à J+40 est hors délai de rétractation mais toujours sous garantie — ne jamais bloquer la logistique sur un indicateur appartenant à une autre catégorie.
7. **Minimiser les données envoyées au LLM :** retirer l’adresse postale des `FaitsEnrichis` et la résoudre par `client_id` uniquement au moment de générer la fiche logistique après approbation humaine.
8. **Isoler les démos de validation humaine :** comme `decider --approuver` est idempotent et définitif par `cas_id`, exécuter les tests manuels dans un répertoire temporaire pour ne pas verrouiller `output/`.

### LLM, coûts et résilience
9. **Vérifier les identifiants de modèles et options API avant implémentation :** les anciens alias sont dépréciés (ex. `deepseek-chat` remplacé par `deepseek-flash` / `deepseek-v4-pro`), et le mode *thinking* actif par défaut peut faire exploser la latence s’il n’est pas désactivé ou borné.
10. **Privilégier `fetch` natif de Node 24 pour les API REST compatibles OpenAI :** évite d’alourdir les dépendances avec un SDK externe, tout en gardant un contrôle fin des timeouts (`AbortSignal.timeout`), des retries et du comptage prudent des coûts.
11. **Retries identiques à `temperature: 0` :** protègent efficacement contre les erreurs réseau ou réponses vides, mais ne corrigent pas une erreur de jugement/schéma récurrente (piste `v2` : réinjecter l’erreur dans la 2e tentative).

### Pilotage d’agent de code et Git
12. **Vérifier les fichiers cachés et permissions `.env.*` :** sous Windows/Linux, contrôler `.gitignore`, `.env.example` et `.claude/` avec `ls -la` / `Get-ChildItem -Force` ; `Read(./.env.*)` dans `.claude/settings.json` bloque aussi `.env.example` (sain par sécurité, il suffit de confirmer les noms de variables dans le chat).
13. **Refuser l’écrasement des rapports et garder un mode `--execution-id` :** empêche d’écraser les analyses humaines de l’étape 7 lors d’un rejeu accidentel et permet d’ajuster la mise en forme du rapport sans repayer l’API.
14. **Un seul passage sur un jeu fermé ne prouve pas la stabilité :** un score élevé valide l’architecture, mais une évaluation complète en production demande plusieurs passages et des cas hors échantillon.

### Leçons de la v2
15. **Effet d’ancrage des exemples dans un prompt :** la v2 a ajouté au niveau `faible` les exemples « panne d’usage signalée calmement » et « rétractation simple ». `deepseek-flash` a repris la formule « signalée calmement » dans 2 justifications sur 3 pour `cas-13` (régression) et 3 sur 3 pour `cas-23` (non corrigé), sans appliquer la règle du niveau le plus élevé. L’exemple « rétractation simple » semble avoir joué de même sur `cas-12`. C’est la cause la plus probable, pas une certitude : la v1 n’a eu qu’un passage.
16. **Protéger la mesure multi-passages contre le `plafond_cout` :** si le budget s’épuise en cours de lot, interrompre avant l’écriture du rapport et afficher les `execution_id` déjà payés. Sinon, des cas jamais traités seraient comptés comme des erreurs de jugement.
17. **Worktrees Git et environnement unique de fusion :** vérifier le dossier, la branche et le commit réellement utilisés avant de travailler ou de fusionner (`git worktree list`, `git status -sb`, `git log -1`). Ici, le plan prévoyait un *worktree* dédié, mais A2 à A4 ont été commitées dans le dossier principal, sur la branche `feat/v2` récupérée depuis GitHub. Un autre *worktree*, créé par un outil, était resté sur un commit antérieur à la v2 : y lancer les tests ou la fusion aurait porté sur le mauvais code. À retenir :
    * choisir un seul dossier pour fusionner, taguer et pousser, puis y relancer `npm run typecheck` et `npm test` après la fusion ;
    * garder ce même dossier pour la mesure et la renotation : `.env` et `output/logs/decisions.jsonl` ne sont pas versionnés, donc un nouveau *worktree* ne les contient pas.

### Leçon du lot hors échantillon
18. **Vérifier ce que le harnais suppose du lot initial avant d’en brancher un autre :** ici, le chemin des cas dans le schéma, le nom du rapport et les constantes de comparaison avec la v1 étaient liés aux 30 premiers cas. Le rapport, même en mock, affiche les réponses attendues des cas ratés : ne pas l’ouvrir dans une session qui travaille sur le prompt ou l’agent.
19. **Un score parfait renseigne aussi sur le lot :** 100 / 100 confirme que la v2 tient, mais ne dit pas où elle échoue. Pour départager deux versions proches, prévoir des cas assez difficiles pour que chacune se trompe parfois.

---

## Checklist express pour démarrer un nouveau projet sur ce modèle

- [ ] Rédiger et geler `docs/mission.md`, `docs/categories.md` (avec définitions des échelles), `docs/politique-*.md`, `docs/grille-evaluation.md` (poids = 100 %, éliminatoires) et `docs/plan-v1.md`.
- [ ] Constituer 30 cas fictifs (10 faciles / 10 moyens / 10 difficiles), le référentiel JSON et l’unique `cas/attendus.json`.
- [ ] Poser `.gitignore`, `.env.example` (copié vers `.env`), `CLAUDE.md`, `.claude/settings.json`, `guard.mjs`, `typecheck.mjs`, `/etape-v1` et `/pre-commit-check`.
- [ ] Vérifier `/status`, `/permissions`, `/hooks` dans Claude Code et dérouler les étapes 1 à 7 une par une avec `/pre-commit-check`, commit atomique et `/clear` entre chaque étape.
- [ ] Coder l’enrichissement déterministe (étape 3) **avant** le prompt (étape 4).
- [ ] Lancer le premier rejeu live (étape 6) **sans modifier** le code ni le prompt, puis documenter les causes racines (étape 7).
- [ ] Mettre à jour `README.md`, poser le tag `v1.0`, et ouvrir un *worktree* Git pour toute itération `v2`.
- [ ] Pour chaque itération : changer une seule variable, fixer la règle d’arbitrage avant tout appel live, mesurer sur 3 passages, puis dater le verdict.
