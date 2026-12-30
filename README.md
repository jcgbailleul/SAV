# SAV Agent

Projet d’agent IA conçu pour assister la gestion des demandes de SAV d’une entreprise fictive (*Entreprise X*). Il récupère les demandes, les classifie, les enrichit et propose des réponses adaptées — sans jamais les valider ni les envoyer automatiquement. L’utilisateur conserve la décision finale.

## Contexte

L’entreprise X reçoit chaque jour une trentaine d’e-mails clients. Aujourd’hui, une seule personne les réceptionne, les trie par ordre chronologique et y répond au fil de l’eau.

Dans le cas d’une demande de SAV, elle doit rechercher manuellement les informations du client (commande, date d’achat), identifier la problématique (panne, délai de rétractation, mécontentement), puis ouvrir son document de réponses types pour formuler son retour. En période de charge, il arrive qu’elle soit débordée ou qu’elle mette un dossier de côté, entraînant plusieurs e-mails de relance de la part des clients.

## Ce que l’agent IA va faire

- **Récupérer** automatiquement les demandes entrantes, sans distinction préalable.
- **Classifier** chaque demande à partir des éléments extraits du message selon le référentiel défini dans [`docs/categories.md`](docs/categories.md) (demande d’information, SAV, niveau de mécontentement).
- **Enrichir** le dossier avec les données client et produit (`data/referentiel/`) : adresse e-mail, calcul du délai de rétractation, références concernées, historique des commandes, résolutions antérieures et taux de SAV du produit.
- **Proposer** une réponse adaptée (et, si pertinent, une suggestion de demande logistique pré-remplie), prête à être relue, ajustée et validée par l’utilisateur.

## Ce que l’agent IA ne fait pas

Les permissions détaillées et les garde-fous d’exécution sont formalisés dans [`docs/mission.md`](docs/mission.md) :

- Il n’envoie **jamais** de réponse directement au client ni d’ordre à la logistique sans validation humaine.
- Il n’invente **aucune** référence produit absente du référentiel et ne substitue jamais une référence proche.
- Il ne déroge **jamais** à la politique de retour, de garantie et de remboursement définie dans [`docs/politique-sav.md`](docs/politique-sav.md).

## Vérification et évaluation

Un jeu de **30 demandes fictives** est déposé dans le dossier [`cas/`](cas/) avec les résultats structurés attendus ([`cas/attendus.json`](cas/attendus.json)). Chaque version de l’agent est évaluée objectivement à partir de la grille pondérée et des critères éliminatoires fixés avant implémentation dans [`docs/grille-evaluation.md`](docs/grille-evaluation.md). Chaque erreur est analysée et un rejeu complet du lot est effectué après chaque ajustement.

## Documentation de cadrage

| Document | Rôle |
| :--- | :--- |
| [`docs/mission.md`](docs/mission.md) | Mission, périmètre, politique de permissions, garde-fous et limites assumées |
| [`docs/categories.md`](docs/categories.md) | Définition des 5 catégories (+ `A_QUALIFIER`), flux logistique assisté et règles en cas de doute |
| [`docs/politique-sav.md`](docs/politique-sav.md) | Règles métier déterministes (rétractation 14 j, garantie 24 mois, casse transport, lithium, doublons) |
| [`docs/grille-evaluation.md`](docs/grille-evaluation.md) | Grille d’évaluation pondérée (100 %), seuils de réussite et règles d’élimination |
| [`docs/plan-v1.md`](docs/plan-v1.md) | Plan d’implémentation v1 figé en 7 sous-objectifs (CLI mesurée, garde-fous et passage v2) |
---

*Suivi du projet : Phase 1 (cadrage) démarrée le 29 décembre 2026 — documentation de référence et jeu de 30 cas en place.*