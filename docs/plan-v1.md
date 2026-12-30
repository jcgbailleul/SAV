# Plan d’implémentation — v1 (CLI mesurée)

> **Plan figé le 30 décembre 2026**, avant toute implémentation de code.  
> **Objectif :** livrer une première version simple, honnête et reproductible, mesurée sur les 30 cas fictifs selon [`docs/grille-evaluation.md`](grille-evaluation.md). La `v2` sera développée ensuite dans un *worktree* Git séparé, et seule la grille décidera entre les deux versions.

---

## 1. Principe directeur de la v1

**Le code calcule, le modèle juge.**

- **Pas de surcouche prématurée :** un programme en ligne de commande (TypeScript / Node.js) qui lit un cas, l’enrichit de manière déterministe, appelle le modèle, valide la sortie par schéma strict et journalise chaque décision.
- **Rejeu reproductible :** un harnais exécute les 30 cas de [`cas/`](../cas/), compare les résultats à [`cas/attendus.json`](../cas/attendus.json) et produit un rapport chiffré dans `resultats/v1.md`.
- **Calcul de dates déterministe :** les délais (rétractation 14 jours, garantie 24 mois) sont toujours calculés à partir de la date extraite de l’en-tête `Date :` du ticket — jamais à partir de la date système — afin de garantir un rejeu identique dans le temps.

---

## 2. Périmètre strict de la v1

### Ce que la v1 fait
- Charge en lecture seule les 30 fichiers `cas/*.txt` et les 4 fichiers de `data/referentiel/`.
- Enrichit chaque ticket par code déterministe (client, commande, délais, garantie, catalogue, doublons).
- Classe la demande, évalue le niveau de mécontentement, signale les informations manquantes, propose un `type_action` et une `suggestion_logistique` booléenne accompagnée d’une justification courte.
- Valide chaque sortie par schéma Zod, rejette et journalise toute sortie invalide.
- Permet une validation humaine simulée en CLI avant toute écriture dans `output/`.
- Mesure les 7 critères pondérés et les 4 règles éliminatoires dans `resultats/v1.md`.

### Ce que la v1 ne fait pas
- **Pas d’interface graphique** (ni serveur web, ni base SQLite).
- **Pas de MCP** et **pas de boucle agentique** (pipeline linéaire à étapes fixes).
- **Pas d’envoi réel** (aucune connexion messagerie ni outil logistique).
- **Pas de rédaction fine des réponses clients** : le brouillon rédigé viendra en phase 3 si les scores v1/v2 le justifient.

---

## 3. Garde-fous obligatoires dès la v1

Conformément à [`docs/mission.md`](mission.md), chaque exécution est encadrée par code :

| Garde-fou | Mécanisme v1 | Comportement attendu |
| :--- | :--- | :--- |
| **Kill switch** | Variable `AGENT_ENABLED=false` | Interrompt immédiatement le CLI avant tout appel modèle. |
| **Mode hors réseau** | Option `--mock` (par défaut en dev/CI) | Rejeu complet à `0 €` sans clé API ni appel externe. |
| **Plafond de coût** | Variable `MAX_BATCH_COST_EUR=0.60` | Stoppe le lot si le coût cumulé estimé dépasse le plafond. |
| **Tentatives bornées** | `MAX_RETRIES=2` par cas | Rejet journalisé après 2 échecs (erreur transitoire ou JSON invalide). |
| **Lecture seule sources** | Aucune écriture autorisée vers `cas/` et `data/referentiel/` | Intégrité garantie du jeu de test et du référentiel. |
| **Validation humaine simulée** | Porte explicite avant écriture dans `output/` | Aucune écriture dans `output/emails/` ou `output/logistique/` sans approbation simulée. |

---

## 4. Arborescence cible v1

```text
.
├── cas/                         # Lecture seule : cas-01.txt..cas-30.txt + attendus.json
├── data/referentiel/            # Lecture seule : produits, clients, commandes, resolutions_sav
├── docs/                        # Cadrage figé (mission, categories, politique-sav, grille, plan-v1)
├── prompts/
│   └── v1.md                    # Prompt versionné (reçoit le cas + faits enrichis uniquement)
├── src/
│   ├── config.ts                # Kill switch, plafond coût, MAX_RETRIES=2, chemins
│   ├── schemas/
│   │   ├── referentiel.ts       # Schémas Zod des 4 JSON + attendus.json
│   │   ├── decision.ts          # Schéma Zod de sortie agent (critère éliminatoire #4)
│   │   └── journal.ts           # Schéma Zod du journal de décision (critère #5)
│   ├── data/
│   │   └── loader.ts            # Chargement lecture seule + parsing en-têtes e-mail
│   ├── enrichissement/
│   │   └── enrichir.ts          # Calculs déterministes (client, commande, délais, garantie, doublon)
│   ├── llm/
│   │   ├── provider.ts          # Interface LlmProvider (tokens, coût, latence)
│   │   ├── mock.ts              # Adaptateur --mock hors réseau
│   │   └── live.ts              # Adaptateur modèle réel avec retries bornés
│   ├── agent/
│   │   ├── prompt.ts            # Assemblage prompt v1 + cas + faits enrichis
│   │   ├── traiterCas.ts        # Exécution unitaire + validation Zod + rejet journalisé
│   │   └── journal.ts           # Écriture JSONL horodatée dans output/logs/
│   ├── validation/
│   │   └── dispatchSimule.ts    # Écriture dans output/ uniquement après validation humaine simulée
│   └── cli/
│       ├── list.ts              # Vérifie config/données et liste les 30 cas
│       ├── run.ts               # Traite 1 cas ou les 30 cas (--mock | --live)
│       └── evaluate.ts          # Rejoue les 30 cas et génère resultats/v1.md
├── output/                      # Sorties générées (logs/, emails/, logistique/)
├── resultats/
│   └── v1.md                    # Rapport chiffré + analyse des erreurs v1
└── tests/                       # Tests unitaires Vitest (Zod, dates, doublons, kill switch)
```

---

## 5. Feuille de route v1 (7 sous-objectifs séquentiels)

*Note d’ordre technique : l’enrichissement déterministe est implémenté juste avant le prompt v1 afin que ce dernier consomme directement la structure typée des faits retrouvés par le code (et jamais le référentiel complet en vrac).*

| Étape | Sous-objectif | Livrable concret & critère de fin |
| :---: | :--- | :--- |
| **1** | **Squelette du projet** | Initialisation TypeScript (`package.json`, `tsconfig.json`, `.env.example`, `.gitignore`), kill switch `AGENT_ENABLED`, lecture du référentiel/cas et mode `--mock`. **Livrable :** la commande CLI démarre et liste proprement les 30 cas. |
| **2** | **Schéma de sortie Zod** | Contrat strict (`categorie`, `niveau_mecontentement`, `infos_manquantes`, `champs_manquants`, `type_action`, `suggestion_logistique`, `justification`) + tests Vitest. **Livrable :** toute sortie invalide est rejetée et journalisée (critère éliminatoire n°4). |
| **3** | **Enrichissement déterministe** | Résolution client/commande, vérification catalogue, calcul exact des jours depuis livraison et des mois de garantie (à partir de la date du ticket), détection d’ambiguïté multi-commandes et de doublons SAV. **Livrable :** tests verts sur les cas critiques (`cas-11`, `cas-12`, `cas-13`, `cas-16`, `cas-22`, `cas-23`, `cas-24`, `cas-30`). |
| **4** | **Prompt v1 & exécution unitaire** | Prompt `prompts/v1.md` construit depuis `categories.md`, `politique-sav.md` et `mission.md`, alimenté uniquement par le cas et les faits enrichis, avec `max_retries = 2` et plafond de coût. **Livrable :** 1 cas traité de bout en bout (`--mock` puis `--live`). |
| **5** | **Journal de décision structuré** | Une entrée JSONL validée par Zod pour chaque cas (horodatage, `prompt_version`, `model`, sources référentiel consultées, coût, latence, décision ou motif de rejet) + commande de validation humaine simulée vers `output/`. **Livrable :** 100 % des cas conformes au schéma journal (critère n°5). |
| **6** | **Harnais d’évaluation** | Rejeu automatique des 30 cas, comparaison structurée contre `cas/attendus.json`, calcul des 7 critères pondérés (somme = 100 %), détection automatique des 4 critères éliminatoires. **Livrable :** rapport chiffré généré dans `resultats/v1.md`. |
| **7** | **Analyse des erreurs (sans correction)** | Pour chaque cas raté en v1, ajout d’une phrase de cause racine dans `resultats/v1.md`, **sans modifier** le code ni le prompt v1, puis pose du tag Git `v1.0`. **Livrable :** base factuelle pour ouvrir le *worktree* `v2`. |

---

## 6. Condition de passage à la v2

1. Les 7 sous-objectifs sont terminés et commités sur `main`.
2. Le rapport `resultats/v1.md` contient le score v1 mesuré (en `--live`) et la liste des causes d’erreurs.
3. Un tag Git `v1.0` fige la référence avant la création d’un *worktree* dédié à la `v2` (ex. `git worktree add ../sav-agent-v2 -b feat/v2`).