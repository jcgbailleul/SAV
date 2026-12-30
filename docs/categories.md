# Catégories de classification — SAV Agent

Ce document définit le référentiel de classification utilisé par l’agent IA pour trier les e-mails entrants, ainsi que les règles à appliquer en cas d’information manquante ou d’ambiguïté.

Chaque demande est classée dans **une seule catégorie principale** parmi les 5 ci-dessous (ou basculée en statut `A_QUALIFIER` en cas de doute).

---

## Vue d’ensemble

| Code | Catégorie | Déclenche potentiellement un flux SAV / logistique |
| :--- | :--- | :---: |
| `SAV_PANNE` | Panne ou produit défectueux | Oui |
| `RETRACTATION` | Rétractation ou retour produit | Oui |
| `LIVRAISON` | Problème de livraison ou d’erreur de commande | Oui |
| `DEMANDE_INFO` | Demande d’information | Non |
| `RECLAMATION` | Réclamation ou relance sans nouveau diagnostic technique | Selon revue humaine |
| `A_QUALIFIER` | *(Statut de repli)* Message ambigu ou hors périmètre | Non (revue humaine requise) |

---

## Détail des 5 catégories

### 1. `SAV_PANNE` — Panne ou produit défectueux

- **Définition :** Le client a bien reçu son produit, mais celui-ci ne fonctionne pas, fonctionne mal, tombe en panne à l’usage ou présente un défaut de fabrication.
- **Inclus :** dysfonctionnement au déballage, panne sous garantie ou hors garantie, pièce défaillante, défaut matériel constaté après mise en service.
- **Exclus :** colis abîmé durant le transport (voir `LIVRAISON`), simple question d’utilisation sans panne avérée (voir `DEMANDE_INFO`).
- **Enrichissement prioritaire :** date d’achat (vérification garantie), référence produit, taux de SAV du produit, résolutions antérieures.
- **Exemple :**
  > « Bonjour, j’ai commandé la référence PR-402 (commande #2026-1042) le mois dernier. Depuis hier l’appareil ne s’allume plus malgré la charge complète. Que puis-je faire ? »

### 2. `RETRACTATION` — Rétractation ou retour produit

- **Définition :** Le client souhaite renvoyer un produit qui ne présente pas de panne (changement d’avis, erreur de choix, produit qui ne convient pas) et demande un retour, un échange ou un remboursement.
- **Inclus :** exercice du droit de rétractation légal, demande de retour hors délai (à vérifier par calcul déterministe), demande d’échange de modèle ou de taille.
- **Exclus :** retour motivé par un produit cassé ou en panne (voir `SAV_PANNE` ou `LIVRAISON`).
- **Enrichissement prioritaire :** date de livraison/achat pour le calcul automatique du délai de rétractation, conformité avec la politique de retour.
- **Exemple :**
  > « Bonjour, je souhaite exercer mon droit de rétractation pour ma commande #2026-1188 reçue le 21 décembre. Le produit PR-115 est encore dans son emballage d’origine. Quelle est la marche à suivre ? »

### 3. `LIVRAISON` — Problème de livraison ou d’erreur de commande

- **Définition :** Le problème concerne l’acheminement du colis ou le contenu reçu par rapport à ce qui a été commandé.
- **Inclus :** colis non reçu, retard important, colis endommagé à la livraison, article manquant dans le carton, erreur de référence expédiée.
- **Exclus :** produit reçu conforme et intact qui tombe en panne par la suite (voir `SAV_PANNE`).
- **Enrichissement prioritaire :** historique de commande, références commandées, statut et date d’expédition.
- **Exemple :**
  > « Bonjour, j’ai reçu ma commande #2026-1204 ce matin mais il manque un article sur les deux commandés (réf. PR-208) et le carton était éventré sur le côté. »

### 4. `DEMANDE_INFO` — Demande d’information

- **Définition :** Le client pose une question simple ne nécessitant ni prise en charge SAV, ni retour, ni action logistique.
- **Inclus :** question avant-vente, compatibilité produit, notice ou conseil d’utilisation, demande de duplicata de facture, question générale sur les conditions de garantie ou de retour.
- **Exclus :** signalement d’une panne ou d’un colis non reçu formulé sous forme de question (voir `SAV_PANNE` ou `LIVRAISON`).
- **Enrichissement prioritaire :** fiche référence du produit (si mentionné dans le référentiel), historique client éventuel.
- **Exemple :**
  > « Bonjour, pouvez-vous me confirmer si l’accessoire PR-090 est compatible avec le modèle PR-402 et m’indiquer la durée de garantie ? »

### 5. `RECLAMATION` — Réclamation ou relance

- **Définition :** Le message porte avant tout sur une insatisfaction vis-à-vis du service, une relance suite à une absence de réponse, un litige commercial ou une demande d’escalade sans nouvelle anomalie produit/livraison à qualifier.
- **Inclus :** relance après plusieurs e-mails restés sans réponse, mécontentement sur un délai de remboursement, contestation d’une décision précédente, demande de geste commercial.
- **Exclus :** message très mécontent mais qui signale pour la première fois une panne ou une erreur de livraison (classer dans `SAV_PANNE` ou `LIVRAISON` avec un niveau de mécontentement élevé).
- **Enrichissement prioritaire :** historique des échanges et résolutions antérieures, dossiers ouverts pour ce client.
- **Exemple :**
  > « C’est mon troisième e-mail en dix jours concernant mon dossier précédent et je n’ai toujours aucun retour de votre part. Je demande un point immédiat sur le remboursement promis. »

---

## Distinction entre catégorie et niveau de mécontentement

Pour éviter les erreurs de classification, le **niveau de mécontentement** est évalué dans un champ séparé (`faible` | `moyen` | `eleve`) sur **toutes** les catégories.

| Niveau | Définition |
| --- | --- |
| `faible` | Ton factuel ou courtois, sans urgence exprimée, sans agacement et sans incident de livraison ou d’expédition. Inclut une panne d’usage signalée calmement, une rétractation simple, une question d’information ou un simple renvoi de précaution. |
| `moyen` | Au moins un de ces signaux, même sur un ton courtois : urgence ou impatience exprimée ; gêne, agacement léger, déception modérée ou contestation calme ; première relance courtoise ; incident à la livraison ou à l’expédition (colis endommagé, casse transport, article manquant, erreur de référence expédiée). |
| `eleve` | Au moins un de ces signaux : colère explicite ou irritation fortement marquée ; mots forts ou jugement sévère ; menace ou pression insistante (avis négatif, litige, exigence de dérogation) ; relances répétées restées sans réponse ou engagement SAV non tenu. |

Si des signaux de plusieurs niveaux coexistent, retenir le plus élevé.

> **Note méthodologique :** le niveau évalue la combinaison du ton, de l’urgence et de l’incident de livraison ou d’expédition, et non le ton seul.
> Un message courtois peut donc relever de `moyen`. Certains cas frontières restent par nature discutables.

Un client furieux parce que son appareil reçu hier est en panne est donc classé en :
- **Catégorie :** `SAV_PANNE`
- **Niveau de mécontentement :** `eleve`

---

## Règles en cas de doute ou d’information manquante

L’agent ne doit jamais deviner une donnée absente ni inventer une référence pour « forcer » une classification ou une décision SAV.

### Cas 1 — La catégorie est claire, mais une information clé manque

*Exemples : le client signale une panne sans donner de numéro de commande ni de référence produit ; demande de rétractation sans date ni référence identifiable par l’adresse e-mail.*

- **Classification :** attribuer la catégorie détectée (ex. `SAV_PANNE` ou `RETRACTATION`).
- **Indicateurs :** positionner `infos_manquantes = true` et lister explicitement les champs absents (`numero_commande`, `reference_produit`, `date_achat`, `photo_constat`, etc.).
- **Action proposée :** **aucune** décision de prise en charge, de remboursement ni d’ordre logistique n’est préparée ; l’agent propose une réponse type polie demandant les éléments manquants (en priorité le numéro de commande et la référence produit).

### Cas 2 — La référence produit citée n’existe pas dans le référentiel

- **Classification :** conserver la catégorie si l’intention est claire, sinon `A_QUALIFIER`.
- **Action proposée :** signaler l’écart dans la fiche d’analyse (`reference_introuvable = true`), ne jamais substituer une référence proche sans validation humaine, et proposer une réponse demandant au client de vérifier la référence inscrite sur la facture ou l’étiquette.

### Cas 3 — Le message est ambigu, incomplet ou hors sujet

*Exemples : « Bonjour, j’ai un souci avec mon achat, merci de me rappeler », spam, démarchage commercial, pièce jointe attendue mais absente.*

- **Classification :** attribuer le statut de repli **`A_QUALIFIER`**.
- **Justification obligatoire :** l’agent résume en une phrase la raison de l’incertitude.
- **Action proposée :**
  - Si le message provient d’un client réel avec un besoin flou : proposer une réponse de clarification demandant l’objet précis de la demande, le numéro de commande et la référence concernée.
  - Si le message est hors périmètre (spam, démarchage) : marquer pour classement sans suite après vérification humaine.

### Cas 4 — Le message mélange plusieurs sujets (règle de priorité)

Si un même e-mail aborde deux sujets distincts, l’agent applique l’ordre de priorité suivant pour la catégorie principale et mentionne le sujet secondaire en note d’analyse :

1. `SAV_PANNE` ou `LIVRAISON` (impact opérationnel / matériel immédiat)
2. `RETRACTATION` (contrainte de délai légal)
3. `RECLAMATION` (relance / litige)
4. `DEMANDE_INFO` (question annexe)

## Détail du flux SAV / logistique (suggestion assistée)

La mention **« Déclenche potentiellement un flux SAV / logistique »** dans le tableau récapitulatif signifie uniquement que la catégorie peut donner lieu à une **proposition de demande logistique**, jamais à un envoi automatique.

### Principe : suggestion pré-remplie, décision humaine

- **Aucun envoi direct :** l’agent IA ne transmet **jamais** d’ordre de préparation, d’emballage ou d’expédition à la logistique de sa propre initiative.
- **Proposition prête à l’emploi :** lorsque le contexte le justifie, l’agent prépare une **fiche de demande logistique pré-remplie** à partir des informations extraites du message et vérifiées dans le référentiel client/produit.
- **Action à la main de l’utilisateur :** dans l’interface de validation, l’utilisateur visualise cette suggestion en parallèle de la réponse client et choisit librement de :
  1. **Valider et transmettre** la demande à la logistique (en même temps que la validation de la réponse client ou indépendamment) ;
  2. **Modifier les champs** pré-remplis (quantité, type d’emballage, remarque) avant de déclencher l’envoi ;
  3. **Ignorer ou annuler** la suggestion logistique si le dossier ne nécessite finalement pas de mouvement physique.

### Éléments pré-remplis proposés à l’utilisateur

Lorsqu’une demande logistique est suggérée, l’agent complète automatiquement les champs suivants à partir du ticket et du référentiel :

- **Identifiants du dossier :** numéro de ticket, numéro de commande, date d’achat.
- **Destinataire :** nom et adresse de livraison issus du référentiel client.
- **Produit(s) concerné(s) :** référence produit vérifiée dans le catalogue et quantité.
- **Type d’opération suggérée :** préparation/expédition d’un remplacement, envoi d’article manquant, envoi de pièce détachée ou préparation d’une réception retour.
- **Consignes logistiques :** niveau de priorité, besoin d’emballage renforcé (ex. casse transport) et motif synthétique pour l’équipe entrepôt.

### Cas d’activation par catégorie

| Code | Suggestion logistique | Exemple d’action proposée à l’utilisateur |
| :--- | :--- | :--- |
| `SAV_PANNE` | **Conditionnelle** | Expédition d’un produit de remplacement ou d’une pièce détachée, ou attente de retour atelier (selon garantie). |
| `RETRACTATION` | **Conditionnelle** | Préparation d’un dossier de réception retour (uniquement si le délai de rétractation est respecté). |
| `LIVRAISON` | **Conditionnelle** | Réexpédition du colis, envoi de l’article manquant ou remplacement avec emballage renforcé. |
| `DEMANDE_INFO` | **Non** | Aucune demande logistique suggérée. |
| `RECLAMATION` | **Sur revue humaine** | Aucune création automatique ; l’utilisateur peut déclencher une fiche manuellement si la relance concerne une expédition bloquée. |
| `A_QUALIFIER` | **Non** | Bloquée tant que la demande n’est pas clarifiée. |

### Cas où la suggestion logistique est bloquée par défaut

Même sur une catégorie éligible (`SAV_PANNE`, `RETRACTATION`, `LIVRAISON`), l’agent **ne prépare pas** de suggestion d’expédition si l’une des conditions suivantes est détectée :

- une information indispensable manque (`infos_manquantes = true`, ex. numéro de commande ou adresse introuvable) ;
- la référence produit citée n’existe pas dans le référentiel (`reference_introuvable = true`) ;
- la demande sort du cadre de la politique de retour ou de garantie (ex. délai de rétractation dépassé, hors garantie) : l’utilisateur en est informé et garde la main s’il décide d’une exception commerciale.
