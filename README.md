# SAV Agent

Agent IA en ligne de commande qui assiste la gestion des demandes de SAV d’une entreprise fictive (*Entreprise X*). Il lit les demandes, les enrichit, les classe et propose une action, sans jamais rien valider ni envoyer lui-même : l’utilisateur garde la décision finale.

> **Le code calcule, le modèle juge, la grille décide.** Les délais, la garantie, le catalogue et les doublons sont vérifiés par du code déterministe ; le modèle qualifie la demande ; une grille figée avant le code mesure le résultat.

```text
cas/*.txt → enrichir → LLM → Zod + contrôle → decisions.jsonl → decider --approuver → output/
```

## État d’avancement

**Version actuelle : `v1.0`** (tag Git), 30 décembre 2026. Toutes les données sont fictives.

| Phase | Contenu | Statut |
| :--- | :--- | :---: |
| Phase 1 | Cadrage : mission, catégories, politique SAV, grille d’évaluation, 30 cas | Terminée |
| Phase 2 | Socle Claude Code : consignes, garde-fous et skills du projet | Terminée |
| Phase 3 | v1 en ligne de commande, 7 étapes sur 7 ([plan](docs/plan-v1.md)) | Terminée |

### Résultats mesurés en `--live`

| Mesure | Résultat v1 |
| :--- | :--- |
| Modèle | `deepseek-flash` |
| Score global | **98,4 / 100** (seuil : 85) |
| Critères éliminatoires déclenchés | 0 sur 4 |
| Cas entièrement exacts | 22 / 30 |
| Coût total du lot (majorant) | 0,025812 €, soit 0,000860 € par cas |
| Latence par cas | 856 ms en moyenne, 1 108 ms au p95 |

Le code est couvert par 253 tests Vitest, tous réussis.

**Limites de cette mesure :**

- Le score vient d’un passage unique sur 30 cas fermés. Il ne dit rien de la variabilité du modèle ni de son comportement sur des formulations inédites.
- Les 8 écarts portent tous sur `niveau_mecontentement`, sous-estimé d’un cran. Certaines annotations sont elles-mêmes discutables.

Le détail des critères et la cause racine de chaque écart sont dans [`resultats/v1.md`](resultats/v1.md).

## Contexte

L’entreprise X reçoit chaque jour une trentaine d’e-mails clients. Aujourd’hui, une seule personne les réceptionne, les trie par ordre chronologique et y répond au fil de l’eau.

Dans le cas d’une demande de SAV, elle doit rechercher manuellement les informations du client (commande, date d’achat), identifier la problématique (panne, délai de rétractation, mécontentement), puis ouvrir son document de réponses types pour formuler son retour. En période de charge, il arrive qu’elle soit débordée ou qu’elle mette un dossier de côté, entraînant plusieurs e-mails de relance de la part des clients.

## Ce que l’agent fait

- **Lire** les demandes déposées en fichiers texte dans [`cas/`](cas/).
- **Enrichir** chaque demande par du code, à partir de [`data/referentiel/`](data/referentiel/) : client, commande, délai de rétractation, garantie, références connues ou non, taux de SAV du produit, dossiers antérieurs et doublons. Les délais partent de la date du ticket, jamais de la date système.
- **Classer** la demande selon [`docs/categories.md`](docs/categories.md), évaluer le niveau de mécontentement et signaler les informations manquantes.
- **Proposer** un type d’action et indiquer si un mouvement logistique est utile, avec une courte justification.
- **Journaliser** chaque décision ou rejet, puis attendre une validation humaine (simulée en ligne de commande).

La v1 ne rédige pas encore les réponses aux clients : voir la [feuille de route](#feuille-de-route).

## Ce que l’agent ne fait jamais

Les permissions détaillées et les garde-fous d’exécution sont formalisés dans [`docs/mission.md`](docs/mission.md) :

- Il n’envoie **aucune** réponse au client et **aucun** ordre à la logistique. Après validation humaine, la v1 écrit seulement des fichiers locaux.
- Il n’invente **aucune** référence produit absente du référentiel et ne substitue jamais une référence proche.
- Il ne déroge **jamais** à la politique de retour, de garantie et de remboursement définie dans [`docs/politique-sav.md`](docs/politique-sav.md).

## Garde-fous actifs

| Garde-fou | Effet |
| :--- | :--- |
| `AGENT_ENABLED=false` | Kill switch : interrompt les 6 commandes de l’agent, même en `--mock` |
| `--mock` | Réponses fixes, sans clé API ni appel réseau, à 0 € |
| `MAX_BATCH_COST_EUR` | Arrête le lot si le coût cumulé estimé dépasse le plafond (0,60 € prévu en v1) |
| `MAX_RETRIES=2` | Borne les tentatives par cas ; au-delà, le rejet est journalisé |
| Schéma Zod strict | Toute sortie non conforme est rejetée et journalisée |
| Validation humaine | Rien n’est écrit dans `output/emails/` ni `output/logistique/` sans `--approuver` |
| Idempotence | Une nouvelle décision sur un cas déjà approuvé est refusée |

## Installation locale

**Prérequis :** Git, npm et Node.js ≥ 24. Node exécute directement le TypeScript, sans étape de build. La seule dépendance d’exécution est Zod : aucun SDK LLM tiers.

1. Cloner le dépôt :

   ```bash
   git clone https://github.com/jcgbailleul/SAV.git
   cd SAV
   ```

2. Installer les dépendances :

   ```bash
   npm install
   ```

3. Créer la configuration locale :

   ```bash
   cp .env.example .env
   ```

   - **À 0 € :** ajouter `--mock` aux commandes `traiter` et `evaluer`. Aucune clé n’est nécessaire.
   - **Avec DeepSeek (`--live`, payant) :** renseigner ces variables dans `.env`, qui ne doit jamais être commité :

     ```dotenv
     LLM_PROVIDER=deepseek
     LLM_API_KEY=votre_cle_api
     LLM_MODEL=deepseek-flash
     ```

4. Vérifier l’installation :

   ```bash
   npm run typecheck
   npm test
   npm run list -- --mock
   ```

   La dernière commande doit se terminer par `30 cas chargés.`

## Commandes disponibles

| Script | Rôle | Exemple |
| :--- | :--- | :--- |
| `typecheck` | Vérifie les types | `npm run typecheck` |
| `test` | Lance les tests Vitest | `npm test` |
| `list` | Vérifie les données et liste les 30 cas | `npm run list -- --mock` |
| `enrichir` | Affiche les faits établis par le code pour un cas | `npm run enrichir -- cas-01` |
| `valider` | Contrôle une sortie JSON lue sur l’entrée standard | `npm run valider -- cas-01 < sortie.json` |
| `traiter` | Traite un cas et journalise la décision | `npm run traiter -- cas-01 --mock` |
| | Traite les 30 cas | `npm run traiter -- tous --mock` |
| `decider` | Approuve une décision journalisée | `npm run decider -- cas-01 --approuver` |
| | Refuse une décision journalisée | `npm run decider -- cas-01 --refuser` |
| `evaluer` | Teste le harnais hors réseau | `npm run evaluer -- --mock` |
| | Mesure le modèle réel (payant) | `npm run evaluer -- --live` |
| | Note un lot déjà journalisé, sans appel au modèle | `npm run evaluer -- --execution-id <uuid>` |

**À savoir :**

- `traiter` accepte aussi `--live` à la place de `--mock`.
- En `--mock`, le score ne mesure pas la qualité de l’agent. Le rapport est écrit dans `output/logs/evaluation-mock.md`.
- `evaluer` n’écrase jamais un rapport live existant. Pour refaire une mesure live en v1, il faut d’abord déplacer `resultats/v1.md`.
- `--execution-id` relit le journal local `output/logs/decisions.jsonl`, qui n’est pas versionné.

**Kill switch :** avec `AGENT_ENABLED=false`, les commandes de l’agent s’arrêtent avant tout traitement. `typecheck` et `test` ne sont pas concernés.

```console
$ AGENT_ENABLED=false npm run -s traiter -- cas-01 --mock
Kill switch actif (AGENT_ENABLED=false) : exécution interrompue.
```

## Évaluation

Le dossier [`cas/`](cas/) contient **30 demandes fictives** et les résultats attendus ([`cas/attendus.json`](cas/attendus.json)), qui ne sont jamais transmis au modèle. Chaque version est notée sur le lot complet avec la grille pondérée et les critères éliminatoires de [`docs/grille-evaluation.md`](docs/grille-evaluation.md), fixés avant l’implémentation. Une nouvelle version n’est retenue que si son score progresse sans régression sur la conformité logistique ni sur celle du journal.

## Documentation

| Document | Rôle |
| :--- | :--- |
| [`docs/mission.md`](docs/mission.md) | Mission, périmètre, politique de permissions, garde-fous et limites assumées |
| [`docs/categories.md`](docs/categories.md) | Définition des 5 catégories (+ `A_QUALIFIER`), flux logistique assisté et règles en cas de doute |
| [`docs/politique-sav.md`](docs/politique-sav.md) | Règles métier déterministes (rétractation 14 j, garantie 24 mois, casse transport, lithium, doublons) |
| [`docs/grille-evaluation.md`](docs/grille-evaluation.md) | Grille d’évaluation pondérée (100 %), seuils de réussite et règles d’élimination |
| [`docs/plan-v1.md`](docs/plan-v1.md) | Plan d’implémentation v1 figé en 7 sous-objectifs (CLI mesurée, garde-fous et passage v2) |
| [`resultats/v1.md`](resultats/v1.md) | Rapport live v1 : scores, critères éliminatoires et causes racines des 8 écarts |

## Feuille de route

**Livré en `v1.0` :** le pipeline en ligne de commande décrit ci-dessus, son évaluation et l’analyse des erreurs. Rien de ce qui suit n’est encore développé.

### `v2` : robustesse et évaluation

- **Échelle de mécontentement :** définir explicitement `niveau_mecontentement` dans la documentation et dans `prompts/v2.md`, sans ajuster l’agent aux annotations ambiguës.
- **Stabilité :** mesurer plusieurs passages (par exemple 3 exécutions) au lieu d’un seul.
- **Seconde tentative :** transmettre au modèle le motif d’erreur Zod de la première.
- **Généralisation :** ajouter un lot de cas hors échantillon.

Corriger les 8 écarts rapporterait au plus 1,6 point : l’intérêt de la v2 est surtout de vérifier que le résultat tient.

### Phases ultérieures

- **Brouillons d’e-mails clients :** rédaction encadrée, toujours soumise à approbation humaine.
- **Fiche logistique :** quantités précisées pour chaque ligne d’article.
- **Interface de validation humaine :** version légère, si le besoin se confirme.
