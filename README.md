# SAV Agent

Projet d’agent IA conçu pour assister la gestion des demandes de SAV d’une entreprise fictive (*Entreprise X*). Il récupère les demandes, les classifie, les enrichit et propose des réponses adaptées — sans jamais les valider ni les envoyer automatiquement. L’utilisateur conserve la décision finale.

## Contexte

L’entreprise X reçoit chaque jour une trentaine d’e-mails clients. Aujourd’hui, une seule personne les réceptionne, les trie par ordre chronologique et y répond au fil de l’eau.

Dans le cas d’une demande de SAV, elle doit rechercher manuellement les informations du client (commande, date d’achat), identifier la problématique (panne, délai de rétractation, mécontentement), puis ouvrir son document de réponses types pour formuler son retour. En période de charge, il arrive qu’elle soit débordée ou qu’elle mette un dossier de côté, entraînant plusieurs e-mails de relance de la part des clients.

## Ce que l’agent IA va faire

- **Récupérer** automatiquement les demandes entrantes, sans distinction préalable.
- **Classifier** chaque demande à partir des éléments extraits du message (demande d’information, SAV, niveau de mécontentement).
- **Enrichir** le dossier avec les données client et produit : adresse e-mail, calcul du délai de rétractation, références concernées, historique des commandes, résolutions antérieures et taux de SAV du produit.
- **Proposer** une réponse adaptée, prête à être relue, ajustée et validée par l’utilisateur.

## Ce que l’agent IA ne fait pas

- Il n’envoie **jamais** de réponse directement au client sans validation humaine.
- Il n’invente **aucune** référence produit absente du référentiel.
- Il ne déroge **jamais** à la politique de retour et de remboursement de l’entreprise.

## Vérification et évaluation

Un jeu de **30 demandes fictives** est déposé dans un dossier dédié avec les résultats attendus. Un score de classification est établi et mesuré, chaque erreur est analysée, et un rejeu complet du lot est effectué après chaque ajustement.

---

*Suivi du projet : Phase 1 (cadrage) démarrée le 29 décembre 2026.*
