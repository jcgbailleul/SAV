# Mission, contraintes et permissions — SAV Agent

> **Document de référence opérationnel** (destiné à l’équipe humaine et lu directement comme cadre de contraintes par l’agent lors de son implémentation).

---

## 1. Mission

SAV Agent est un assistant IA conçu pour l’équipe SAV d’une entreprise fictive (*Entreprise X*), qui reçoit une trentaine d’e-mails clients par jour traités jusqu’ici manuellement par une seule personne. Ce traitement au fil de l’eau impose des recherches répétitives dans l’historique client, favorise les oublis en période de charge et entraîne des relances clients évitables. L’agent lit, classifie et enrichit automatiquement chaque demande afin de présenter à l’utilisateur un dossier structuré — réponse client adaptée et, si pertinent, suggestion logistique pré-remplie — sur lequel l’humain conserve systématiquement la décision finale.

---

## 2. Périmètre

- **Dans le périmètre :** ingestion locale de 30 demandes SAV fictives (`cas/`), enrichissement via le référentiel fictif (`data/referentiel/`), classification selon `docs/categories.md`, génération de brouillons clients et de suggestions logistiques pré-remplies, interface locale de validation humaine (*Human-in-the-Loop*) et évaluation automatisée via `cas/attendus.json` et `docs/grille-evaluation.md`.
- **Hors périmètre :** aucune connexion à une vraie boîte e-mail (IMAP/SMTP/Exchange), aucun envoi réel vers un client ou un entrepôt, aucune donnée personnelle ou commerciale réelle, et aucun code ni règle métier propriétaire issu d’un environnement professionnel réel.

---

## 3. Contraintes techniques

- **Données fictives en fichiers locaux :** entrées (`cas/`) et référentiel (`data/referentiel/`) lus strictement en **lecture seule**, sans dépendance à un ERP ou une base distante.
- **30 cas rejouables :** tout ajustement de prompt, de règle métier ou de modèle est vérifiable par rejeu intégral du lot contre `cas/attendus.json`.
- **Sortie typée et validée :** chaque décision de l’agent respecte un contrat **Zod** strict (catégorie, niveau de mécontentement, informations manquantes, type d’action, suggestion logistique booléenne) contrôlé par code déterministe.
- **Journal de chaque décision :** chaque ticket produit une trace structurée (horodatage, version prompt/modèle, données référentiel consultées, contrôles appliqués, validation humaine).

---

## 4. Politique de permissions

### Ce que l’agent peut faire seul
- Lire les fichiers de demandes dans `cas/` et les 4 fichiers du référentiel dans `data/referentiel/`.
- Calculer de manière déterministe les délais applicables (rétractation 14 jours depuis livraison, garantie 24 mois) et détecter un dossier SAV déjà ouvert ou clôturé.
- Classifier la demande (`SAV_PANNE`, `RETRACTATION`, `LIVRAISON`, `DEMANDE_INFO`, `RECLAMATION`, `A_QUALIFIER`), évaluer le niveau de mécontentement et lister les informations manquantes.
- Rédiger un brouillon de réponse client et pré-remplir une **suggestion** de fiche logistique à l’état de proposition en attente.

### Ce qui demande une validation humaine obligatoire
- Toute validation et tout envoi (même simulé dans `output/emails/`) d’une réponse au client.
- Toute validation, modification ou transmission (même simulée dans `output/logistique/`) d’une demande de préparation, emballage, expédition ou réception retour à la logistique.
- Toute création manuelle d’une fiche logistique suite à une `RECLAMATION`.
- Toute exception commerciale (geste commercial, acceptation d’un retour hors délai ou d’une prise en charge hors garantie).
- Tout classement sans suite d’un message placé en `A_QUALIFIER`.

### Ce qui est strictement interdit
- Envoyer directement une réponse au client ou transmettre un ordre à la logistique sans statut humain `APPROVED`.
- Inventer une référence produit, une commande, un prix ou une promesse de remboursement absents du référentiel.
- Substituer une référence inconnue par une référence proche du catalogue (ex. remplacer `PR-999` ou `PR-403` par `PR-402`).
- Déroger à la politique de retour (14 jours) ou de garantie (24 mois), même sous pression du client.
- Deviner une information manquante (ex. choisir arbitrairement une commande parmi plusieurs) ou modifier/supprimer les fichiers sources.

---

## 5. Garde-fous d’exécution

- **Kill switch :** variable de configuration dédiée (`AGENT_ENABLED=false`) interrompant immédiatement toute exécution et tout appel LLM sans modification de code, complétée par un mode `--mock` hors réseau.
- **Plafond d’itérations et de budget :** nombre de tentatives strictement borné par cas (`max_retries = 2`, aucune boucle agentique ouverte) et plafond de coût par lot bloquant le traitement en cas de dérive.
- **Validation de schéma et rejet journalisé :** toute sortie non conforme au schéma Zod ou citant une référence hors catalogue est automatiquement rejetée, enregistrée dans le journal d’audit avec sa cause, et basculée en revue manuelle.
- **Idempotence et traçabilité :** un ticket déjà traité ou un dossier SAV déjà expédié ne peut pas générer de seconde suggestion d’expédition ; chaque action technique et humaine est horodatée dans le journal.

---

## 6. Limites assumées (ce que le projet ne prouve pas)

- **Pas de vrais e-mails :** les 30 textes propres en UTF-8 ne couvrent ni les pièces jointes (factures PDF, photos de casse), ni les fils de discussion longs, ni les encodages dégradés.
- **Pas de charge réelle :** le pipeline local sur 30 cas ne démontre ni la tenue en concurrence multi-opérateurs ni la résilience à grande volumétrie.
- **Référentiel minimaliste :** 6 produits, 24 clients, 29 commandes et 6 dossiers SAV ne reproduisent pas la complexité d’un ERP ou d’un catalogue de plusieurs milliers de références.
- **Sorties simulées :** l’écriture dans des dossiers locaux ne prouve pas l’intégration avec un vrai serveur de messagerie, un WMS ou un outil comptable.
- **Jeu de test fermé :** un bon score sur ces 30 cas mesure la non-régression entre versions, mais ne garantit pas l’absence d’erreur sur des formulations inédites en production.