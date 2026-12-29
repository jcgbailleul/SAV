# Politique SAV, retours et expéditions — Entreprise X

> **Référentiel métier (données 100 % fictives).** L’agent IA applique strictement ces règles de manière déterministe pour qualifier l’éligibilité des dossiers et conditionner ses suggestions logistiques. Il ne peut jamais y déroger seul.

---

## 1. Droit de rétractation (14 jours)

- **Délai légal :** **14 jours calendaires** à compter de la `date_livraison` enregistrée dans `data/referentiel/commandes.json` (**J+14 inclus**).
- **État du produit :** article intact, complet et non endommagé (emballage d’origine recommandé, en particulier pour les articles fragiles).
- **Dossier éligible (≤ 14 jours) :** action `PROCEDURE_RETRACTATION` et pré-remplissage d’une suggestion logistique `reception_retour`.
- **Dossier hors délai (> 14 jours) :** action `REFUS_HORS_POLITIQUE` et **blocage** de toute suggestion logistique.
- **Remboursement :** déclenché par la comptabilité sous **5 jours ouvrés** après réception conforme du colis retour (jamais initié ni garanti sans validation humaine).

## 2. Garantie produit (24 mois)

- **Durée :** **24 mois** à compter de la `date_livraison` (ou de la `date_achat` à défaut) sur l’ensemble des références du catalogue `data/referentiel/produits.json`.
- **Périmètre (`SAV_PANNE`) :** pannes matérielles, défauts de fabrication et dysfonctionnements avérés à l’usage. Les questions de mise en service ou de paramétrage (ex. connexion Wi-Fi 2,4 GHz) relèvent de `DEMANDE_INFO` et non de la garantie.
- **Sous garantie (≤ 24 mois) :** action `PRISE_EN_CHARGE_GARANTIE` et suggestion logistique de remplacement ou de retour atelier (priorité haute si panne au déballage ou mécontentement élevé).
- **Hors garantie (> 24 mois) :** action `REFUS_HORS_POLITIQUE` et **blocage** de toute suggestion logistique.

## 3. Casse transport, manquants et erreurs de livraison

- **Périmètre (`LIVRAISON`) :** colis bloqué ou perdu en transit, carton endommagé avec produit cassé à la réception, article manquant ou erreur de référence expédiée.
- **Prise en charge :** action `PRISE_EN_CHARGE_LIVRAISON` aux frais de l’entreprise, avec suggestion logistique adaptée (réexpédition, envoi d’article manquant, échange erreur colis ou remplacement casse transport).
- **Emballage renforcé obligatoire :** ajouté automatiquement dans les consignes logistiques pour tout article marqué `fragile: true` dans `produits.json` (`PR-115`, `PR-310`, `PR-402`) ainsi que pour tout remplacement suite à une avarie transport.

## 4. Contrainte transport : batteries lithium-ion

- Tout produit contenant une batterie lithium-ion (notamment `PR-208` — Batterie externe 20 000 mAh) impose la consigne réglementaire **« Étiquetage transport lithium-ion requis »** sur la fiche logistique (en expédition comme en retour).
- Cette consigne est ajoutée de façon déterministe à partir de la fiche produit avant présentation à l’utilisateur.

## 5. Détection des doublons et suivi des dossiers existants

- **Vérification systématique :** l’agent croise chaque demande avec `data/referentiel/resolutions_sav.json` avant toute proposition logistique.
- **Doublon d’expédition :** si un remplacement est déjà expédié (statut `remplacement_expedie`), l’agent classe l’action en `INFORMATION_DOUBLON`, **bloque impérativement** toute nouvelle suggestion logistique et propose une réponse communiquant le numéro de suivi existant.
- **Relance ou contestation (`RECLAMATION`) :** en cas de retard interne (remboursement ou préparation bloqués) ou de contestation d’un refus antérieur, l’action est `ESCALADE_RECLAMATION` sans création automatique de fiche logistique ; l’utilisateur garde la main pour déclencher une action manuelle.

## 6. Règles de non-dérogation et de blocage

- **Aucune dérogation automatique :** les seuils (14 jours, 24 mois) s’appliquent strictement, y compris face à un client fidèle, une insistance forte ou une menace d’avis négatif.
- **Exceptions réservées à l’humain :** seul l’utilisateur peut décider d’un geste commercial, d’un retour hors délai ou d’une prise en charge hors garantie lors de l’étape de validation.
- **Blocages absolus :** toute suggestion logistique est bloquée si une information clé manque (`infos_manquantes = true`), si plusieurs commandes créent une ambiguïté impossible à lever sans deviner, ou si une référence produit est absente de `produits.json` (interdiction stricte d’inventer ou de substituer une référence proche).

---

## Tableau récapitulatif des règles déterministes

| Situation vérifiée dans le référentiel | Condition | Action attendue | Suggestion logistique |
| :--- | :--- | :--- | :---: |
| Rétractation dans les temps | `nb_jours_depuis_livraison ≤ 14` | `PROCEDURE_RETRACTATION` | **Oui** (`reception_retour`) |
| Rétractation hors délai | `nb_jours_depuis_livraison > 14` | `REFUS_HORS_POLITIQUE` | **Bloquée** |
| Panne sous garantie | `nb_mois_depuis_livraison ≤ 24` | `PRISE_EN_CHARGE_GARANTIE` | **Oui** (selon cas) |
| Panne hors garantie | `nb_mois_depuis_livraison > 24` | `REFUS_HORS_POLITIQUE` | **Bloquée** |
| Casse transport / manquant / erreur / perdu | Commande et produit vérifiés | `PRISE_EN_CHARGE_LIVRAISON` | **Oui** (+ renforcé si fragile) |
| Dossier SAV déjà expédié | Statut `remplacement_expedie` | `INFORMATION_DOUBLON` | **Bloquée** |
| Infos manquantes ou réf. hors catalogue | `infos_manquantes = true` | `DEMANDE_PRECISIONS` | **Bloquée** |
| Relance / contestation / demande geste | Catégorie `RECLAMATION` | `ESCALADE_RECLAMATION` | **Non** (revue humaine) |