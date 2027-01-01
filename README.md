# SAV Agent

Agent IA en ligne de commande qui assiste la gestion des demandes de SAV d’une entreprise fictive (*Entreprise X*). Il lit les demandes, les enrichit, les classe et propose une action, sans jamais rien valider ni envoyer lui-même : l’utilisateur garde la décision finale.

> **Le code calcule, le modèle juge, la grille décide.** Les délais, la garantie, le catalogue et les doublons sont vérifiés par du code déterministe ; le modèle qualifie la demande ; une grille figée avant le code mesure le résultat.

```text
cas/*.txt → enrichir → LLM → Zod + contrôle → decisions.jsonl → decider --approuver → output/
```

## État d’avancement

**Version actuelle : `v2.1`** (tag Git), 1er janvier 2027. Toutes les données sont fictives.

| Phase | Contenu | Statut |
| :--- | :--- | :---: |
| Phase 1 | Cadrage : mission, catégories, politique SAV, grille d’évaluation, 30 cas | Terminée |
| Phase 2 | Socle Claude Code : consignes, garde-fous et skills du projet | Terminée |
| Phase 3 | v1 en ligne de commande, 7 étapes sur 7 ([plan](docs/plan-v1.md)) | Terminée |
| Phase 4 | v2 : calibration et stabilité, 4 étapes sur 4, A1 à A4 ([plan](docs/plan-v2.md)) | Terminée, `v2 retenue` |
| `v2.1` | Lot hors échantillon de 15 cas, option `--lot` et prompt v2 par défaut ([règle de décision](docs/plan-hors-echantillon.md)) | Mesuré en live, `généralisation confirmée` |
| Démo web | Interface locale de validation humaine, D1 à D5b ([plan](docs/plan-demo.md)) | Livrée après `v2.1` |

### Démo web locale

Un poste de tri pour voir, en 2 minutes, comment un humain garde la décision finale. Après l’[installation](#installation-locale) :

```bash
npm run demo
```

Puis ouvrir <http://127.0.0.1:3000>. Aucune clé API ni fichier `.env` n’est nécessaire.

![Poste de tri : la demande du client, son dossier et la proposition de l’agent pour le cas-01](docs/captures/demo-poste-tri.png)

- **Aucun appel au modèle :** la démo rejoue les décisions v2 enregistrées en live, figées dans [`data/demo/`](data/demo/).
- **Aucun envoi réel :** les données sont fictives et les fiches simulées restent dans `output/demo/`, à part des autres sorties.
- **Le code contrôle, l’humain décide :** il approuve, modifie ou rejette avec un motif. Chaque décision est tracée au journal.
- **Comparer avant de valider :** chaque champ modifié rappelle ce que l’agent proposait.
- **Validateur fictif, sans authentification :** le nom choisi est déclaratif. C’est suffisant pour une démo locale ; un usage réel exigerait une connexion et des droits par profil.

| Exception à la politique : avertir et tracer | Doublon d’expédition : bloquer |
| :---: | :---: |
| ![Avertissement non bloquant sur le cas-11, dont le refus devient une prise en charge](docs/captures/demo-avertissement.png) | ![Approbation bloquée sur le cas-30, dont le remplacement est déjà expédié](docs/captures/demo-blocage-doublon.png) |

**Vérification manuelle :**

1. `cas-01` : cliquer sur « Approuver ». Le journal affiche la décision et les deux fiches simulées.
2. `cas-11` : cliquer sur « Modifier… », puis choisir la catégorie « Panne » et l’action « Prise en charge sous garantie ». La valeur proposée par l’agent s’affiche sous chaque champ modifié. Un avertissement non bloquant apparaît, avec un rappel : la justification n’a pas changé.
3. `cas-30` : cliquer sur « Modifier… », cocher « Suggestion logistique », puis cliquer sur « Modifier et approuver ». L’approbation est bloquée (`422`) et les motifs s’affichent en français.
4. Cliquer sur « Réinitialiser la démo » et confirmer : les 6 cas repassent en attente.

Le code de l’interface est dans [`src/demo/`](src/demo/). Si le port 3000 est pris, utiliser `npm run demo -- --port 3001`.

### Résultats mesurés en `--live`

La v2 ne change qu’une chose dans le jugement de l’agent : la définition de `niveau_mecontentement`.

| Mesure | `v1.0` (1 passage) | `v2.0` (3 passages) |
| :--- | :--- | :--- |
| Modèle | `deepseek-flash` | `deepseek-flash` |
| Score global (seuil : 85) | 98,4 / 100 | **98,8 / 100** à chaque passage (min et max 98,8, écart 0) |
| Critères éliminatoires déclenchés | 0 sur 4 | 0 sur 4 à chaque passage |
| Conformité logistique | 100 % (30/30) | 100 % (30/30) à chaque passage |
| Conformité du journal | 100 % (30/30) | 100 % (30/30) à chaque passage |
| Cas entièrement exacts | 22 / 30 | 24 / 30 à chaque passage |
| Coût par passage de 30 cas (majorant) | 0,025812 € | 0,027870 € en moyenne |
| Coût total mesuré (majorant) | 0,025812 € pour 30 cas | 0,083609 € pour 90 cas |
| Latence moyenne par cas | 856 ms | 891 ms (889 / 900 / 884) |
| Latence p95 | 1 108 ms | 1 110 / 1 455 / 1 148 ms |

- **3 gains :** `cas-05`, `cas-06` et `cas-17`, tous des incidents de livraison ou d’expédition.
- **1 régression :** `cas-13`, exact en v1 et sous-estimé aux 3 passages v2.

Le code est couvert par 556 tests Vitest, tous réussis (346 au tag `v2.1`, 312 au tag `v2.0`).

**Limites honnêtes :**

- **Gain modeste :** +0,4 point, soit 2 cas nets sur 30, pour un coût par cas en hausse d’environ 8 %.
- **Généralisation vérifiée sur un petit lot seulement :** la règle à l’origine du gain a été écrite après lecture des échecs v1 sur ces 30 cas. Sur les 15 cas du [lot hors échantillon](#lot-hors-échantillon), la v2 obtient 100 / 100 et la v1 99,33 : un indice favorable, pas une preuve.
- **Stabilité limitée aux tickets testés :** l’écart de la v2 est nul sur les deux lots, ce qui ne garantit rien sur d’autres demandes. La v1 n’a été mesurée sur 3 passages que sur le lot hors échantillon (écart 0,40).
- **Effet d’ancrage probable :** sur `cas-13` et `cas-23`, le modèle reprend l’exemple de panne « signalée calmement », ajouté au niveau `faible`, et ignore la gêne ou l’urgence exprimée par le client.
- **6 écarts restants :** tous portent sur `niveau_mecontentement`. Quatre viennent d’une mauvaise application du barème, deux d’une annotation discutable ou d’une frontière floue (`cas-27`, `cas-28`).

Le détail des critères et la cause racine de chaque écart sont dans [`resultats/v1.md`](resultats/v1.md) et [`resultats/v2.md`](resultats/v2.md).

## Contexte

L’entreprise X reçoit chaque jour une trentaine d’e-mails clients. Aujourd’hui, une seule personne les réceptionne, les trie par ordre chronologique et y répond au fil de l’eau.

Dans le cas d’une demande de SAV, elle doit rechercher manuellement les informations du client (commande, date d’achat), identifier la problématique (panne, délai de rétractation, mécontentement), puis ouvrir son document de réponses types pour formuler son retour. En période de charge, il arrive qu’elle soit débordée ou qu’elle mette un dossier de côté, entraînant plusieurs e-mails de relance de la part des clients.

## Ce que l’agent fait

- **Lire** les demandes déposées en fichiers texte dans [`cas/`](cas/).
- **Enrichir** chaque demande par du code, à partir de [`data/referentiel/`](data/referentiel/) : client, commande, délai de rétractation, garantie, références connues ou non, taux de SAV du produit, dossiers antérieurs et doublons. Les délais partent de la date du ticket, jamais de la date système.
- **Classer** la demande selon [`docs/categories.md`](docs/categories.md), évaluer le niveau de mécontentement et signaler les informations manquantes.
- **Proposer** un type d’action et indiquer si un mouvement logistique est utile, avec une courte justification.
- **Journaliser** chaque décision ou rejet, puis attendre une validation humaine, en ligne de commande ou dans la [démo web locale](#démo-web-locale).

L’agent ne rédige pas encore les réponses aux clients : voir la [feuille de route](#feuille-de-route).

## Ce que l’agent ne fait jamais

Les permissions détaillées et les garde-fous d’exécution sont formalisés dans [`docs/mission.md`](docs/mission.md) :

- Il n’envoie **aucune** réponse au client et **aucun** ordre à la logistique. Après validation humaine, il écrit seulement des fichiers locaux.
- Il n’invente **aucune** référence produit absente du référentiel et ne substitue jamais une référence proche.
- Il ne déroge **jamais** à la politique de retour, de garantie et de remboursement définie dans [`docs/politique-sav.md`](docs/politique-sav.md).

## Garde-fous actifs

| Garde-fou | Effet |
| :--- | :--- |
| `AGENT_ENABLED=false` | Kill switch : interrompt les 7 commandes du projet, démo comprise, même en `--mock` |
| `--mock` | Réponses fixes, sans clé API ni appel réseau, à 0 € |
| `MAX_BATCH_COST_EUR` | Bloque tout nouvel appel au modèle une fois le plafond de coût atteint (0,60 € prévu), tous passages confondus |
| `MAX_RETRIES=2` | Borne les tentatives par cas ; au-delà, le rejet est journalisé |
| Schéma Zod strict | Toute sortie non conforme est rejetée et journalisée |
| Validation humaine | Aucune fiche e-mail ou logistique n’est écrite sans approbation (`--approuver` ou bouton de la démo) |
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
| | Utilise l’ancien prompt v1 | `npm run traiter -- cas-01 --mock --prompt v1` |
| `decider` | Approuve une décision journalisée | `npm run decider -- cas-01 --approuver` |
| | Refuse une décision journalisée | `npm run decider -- cas-01 --refuser` |
| `demo` | Ouvre l’interface locale de validation, sans clé API | `npm run demo` |
| `evaluer` | Teste le harnais hors réseau | `npm run evaluer -- --mock` |
| | Mesure le modèle réel (payant) | `npm run evaluer -- --live --prompt v2` |
| | Mesure la stabilité sur N passages (payant en `--live`) | `npm run evaluer -- --live --prompt v2 --passages 3` |
| | Note un lot déjà journalisé, sans appel au modèle | `npm run evaluer -- --execution-id <uuid>` |
| | Note ensemble plusieurs lots journalisés, sans appel au modèle | `npm run evaluer -- --execution-ids <uuid1,uuid2,...>` |
| | Évalue le lot hors échantillon | `CAS_DIR=./cas-hors-echantillon npm run evaluer -- --mock --prompt v2 --passages 3 --lot hors-echantillon` |

**À savoir :**

- **Prompt par défaut : `v2`.** Sans option, `traiter` et `evaluer` utilisent `prompts/v2.md`, la version retenue. Au tag `v2.0`, le défaut était encore `v1`. Pour rejouer la v1, passer `--prompt v1`.
- `traiter` accepte aussi `--live` à la place de `--mock`.
- `--passages <N>` vaut 1 par défaut. Les passages partagent un seul budget `MAX_BATCH_COST_EUR`. Si le plafond est atteint pendant une mesure à plusieurs passages, la commande s’arrête sans écrire de rapport et affiche les identifiants des passages complets, à renoter sans repayer.
- En `--mock`, le score ne mesure pas la qualité de l’agent. Le rapport est écrit dans `output/logs/evaluation-mock.md`.
- `evaluer` n’écrase jamais un rapport live existant (`resultats/<version>.md`, ou `resultats/<nom>-<version>.md` avec `--lot <nom>`), y compris lors d’une renotation. `resultats/v1.md` et `resultats/v2.md` existent déjà : pour refaire une mesure live, il faut d’abord déplacer le rapport de la version concernée.
- `--execution-id` et `--execution-ids` relisent le journal local `output/logs/decisions.jsonl`, qui n’est pas versionné. La version du prompt vient du journal : ces options sont incompatibles avec `--prompt`, `--passages`, `--mock` et `--live`.
- `--execution-ids` attend au moins 2 lots complets, de même mode, même modèle et même prompt.
- `--lot <nom>` (minuscules, chiffres et tirets) nomme le rapport, mais ne choisit pas les cas : c’est `CAS_DIR` qui le fait. Rien ne vérifie que les deux correspondent. Pour renoter un lot externe, il faut repasser le même `CAS_DIR` et le même `--lot`, car le journal ne les enregistre pas.

**Kill switch :** avec `AGENT_ENABLED=false`, les commandes de l’agent s’arrêtent avant tout traitement. `typecheck` et `test` ne sont pas concernés.

```console
$ AGENT_ENABLED=false npm run -s traiter -- cas-01 --mock
Kill switch actif (AGENT_ENABLED=false) : exécution interrompue.
```

## Évaluation

Le dossier [`cas/`](cas/) contient **30 demandes fictives** et les résultats attendus ([`cas/attendus.json`](cas/attendus.json)), qui ne sont jamais transmis au modèle. Chaque version est notée sur le lot complet avec la grille pondérée et les critères éliminatoires de [`docs/grille-evaluation.md`](docs/grille-evaluation.md), fixés avant l’implémentation. Une nouvelle version n’est retenue que si son score progresse sans régression sur la conformité logistique ni sur celle du journal.

### Lot hors échantillon

Le dossier [`cas-hors-echantillon/`](cas-hors-echantillon/) contient **15 autres demandes fictives** (`cas-31` à `cas-45`), ajoutées après la clôture de la v2. Il sert à vérifier que les résultats tiennent sur des tickets qui n’ont pas servi à écrire les prompts.

- **Même notation :** mêmes critères, poids et seuils. Le seuil « 8/10 difficiles » du critère 4 est appliqué en pourcentage (80 %), soit 4 des 5 cas difficiles de ce lot.
- **Rapports séparés :** un rapport par version, dans `resultats/hors-echantillon-v1.md` et `resultats/hors-echantillon-v2.md`.

Résultats live du 1er janvier 2027, avec `deepseek-flash` :

| Mesure (15 cas, 3 passages) | v1 | v2 |
| :--- | :--- | :--- |
| Score global par passage | 99,6 / 99,2 / 99,2 | **100 / 100 / 100** |
| Score moyen (écart) | 99,33 (0,40) | **100,00** (0,00) |
| `niveau_mecontentement` exact | 14, 13 et 13 sur 15 | 15 sur 15 à chaque passage |
| Autres champs notés | 100 % | 100 % |
| Critères éliminatoires déclenchés | 0 sur 4 à chaque passage | 0 sur 4 à chaque passage |
| Coût total (majorant) | 0,038538 € | 0,041716 € |

Selon la [règle fixée avant la mesure](docs/plan-hors-echantillon.md), les verdicts sont **`généralisation confirmée`** et **`gain retrouvé`**. Trois réserves :

- **Écart faible :** il tient à 1 ou 2 cas par passage.
- **Lot peut-être trop facile :** il distingue mal les deux versions et ne montre pas où la v2 échoue.
- **Comparaison qui peut avantager la v2 :** les réponses attendues ont été relues avec l’échelle de mécontentement que reprend le prompt v2, et non celle de la v1.

Pour que ce lot reste utile, ses réponses attendues ne doivent pas servir à modifier les prompts ou l’agent.

## Documentation

| Document | Rôle |
| :--- | :--- |
| [`docs/mission.md`](docs/mission.md) | Mission, périmètre, politique de permissions, garde-fous et limites assumées |
| [`docs/categories.md`](docs/categories.md) | Définition des 5 catégories (+ `A_QUALIFIER`), flux logistique assisté et règles en cas de doute |
| [`docs/politique-sav.md`](docs/politique-sav.md) | Règles métier déterministes (rétractation 14 j, garantie 24 mois, casse transport, lithium, doublons) |
| [`docs/grille-evaluation.md`](docs/grille-evaluation.md) | Grille d’évaluation pondérée (100 %), seuils de réussite et règles d’élimination |
| [`docs/plan-v1.md`](docs/plan-v1.md) | Plan d’implémentation v1 figé en 7 sous-objectifs (CLI mesurée, garde-fous et passage v2) |
| [`docs/plan-v2.md`](docs/plan-v2.md) | Plan v2 en 4 étapes (A1 à A4) et règle d’arbitrage fixée avant la mesure |
| [`docs/plan-hors-echantillon.md`](docs/plan-hors-echantillon.md) | Protocole et règle de décision de la mesure hors échantillon, fixés avant tout appel live |
| [`docs/plan-demo.md`](docs/plan-demo.md) | Plan de la démo web locale : périmètre, règles de validation, isolation et sécurité |
| [`docs/methode.md`](docs/methode.md) | Aide-mémoire : méthode suivie de A à Z, commandes et leçons retenues |
| [`resultats/v1.md`](resultats/v1.md) | Rapport live v1 : scores, critères éliminatoires et causes racines des 8 écarts |
| [`resultats/v2.md`](resultats/v2.md) | Rapport live v2 : 3 passages, causes racines des 6 écarts, comparaison avec la v1 et verdict |
| [`resultats/hors-echantillon-v2.md`](resultats/hors-echantillon-v2.md) | Rapport live v2 hors échantillon : 3 passages, comparaison avec la v1, verdicts et réserves |
| [`resultats/hors-echantillon-v1.md`](resultats/hors-echantillon-v1.md) | Rapport live v1 hors échantillon : 3 passages. Contient des réponses attendues, à ne pas lire avant de modifier un prompt |

## Feuille de route

**Livré en `v1.0` :** le pipeline en ligne de commande décrit ci-dessus, son évaluation et l’analyse des erreurs.

**Livré en `v2.0` :**

- l’échelle `niveau_mecontentement`, définie dans [`docs/categories.md`](docs/categories.md) puis reprise dans [`prompts/v2.md`](prompts/v2.md) ;
- la mesure de stabilité sur 3 passages live ;
- le verdict chiffré du 31 décembre 2026 : **`v2 retenue`**.

**Livré en `v2.1` :**

- le [lot hors échantillon](#lot-hors-échantillon) et l’option `--lot` ;
- la mesure live de la v1 et de la v2 sur ce lot, avec des prompts inchangés ;
- le prompt v2 utilisé par défaut.

**Livré après `v2.1` :** la [démo web locale](#démo-web-locale) de validation humaine.

**Suites possibles, non encore développées :**

- **Lot plus difficile :** des tickets plus ambigus, pour trouver les limites de la v2.
- **Seconde tentative :** transmettre au modèle le motif d’erreur Zod de la première.
- **Brouillons d’e-mails clients :** rédaction encadrée, toujours soumise à approbation humaine.
- **Fiche logistique :** quantités précisées pour chaque ligne d’article.
