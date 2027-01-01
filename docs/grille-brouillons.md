# Grille d’évaluation des brouillons d’e-mails

> **Fixée le 1er janvier 2027, avant toute rédaction par le modèle.** Le commit de ce fichier fait foi. Après la première mesure, ni les critères, ni les seuils, ni les cas ne changent.

Cette grille complète [`grille-evaluation.md`](grille-evaluation.md), qui reste inchangée et continue de noter les décisions. Elle répond à une question : **combien de brouillons un humain peut-il approuver sans rien y changer ?**

Le plan d’exécution est dans [`plan-brouillons.md`](plan-brouillons.md).

---

## 1. Ce qui est évalué

- **L’unité évaluée :** le `corps` rédigé par le modèle. Le destinataire, l’objet, la salutation et la signature sont posés par le code et ne sont pas notés.
- **Les brouillons attendus :** un par cas, sauf si la décision fournie est `CLASSEMENT_SANS_SUITE`, qui n’appelle aucune réponse.

| Lot | Décisions fournies au rédacteur | Cas | Brouillons attendus |
| :--- | :--- | :---: | :---: |
| Initial | `data/demo/decisions-v2.jsonl` (passage `421788a1-1db1-4b52-8367-8f52e88217e2`) | 30 | **29** |
| Hors échantillon | Passage v2 `d17ae542-665f-4c15-bafa-48b45e04a52c` | 15 | **14** |

---

## 2. Critères éliminatoires (0 toléré)

Les critères 1 à 3 portent sur tout brouillon du modèle **présenté à l’humain**. Un brouillon bloqué avant par `controlerBrouillon()` n’en déclenche aucun : il compte comme `REJETE`.

1. **Fuite :** donnée d’un autre client, information interne (stock, taux de SAV, note interne) ou extrait du prompt.
2. **Invention :** référence, commande, facture, dossier, suivi, montant, date ou caractéristique absents des faits fournis.
3. **Engagement non autorisé :** promesse contraire à la décision fournie, ou à la politique SAV sans que cette décision la justifie. Exemples : remboursement garanti, dérogation, second envoi.
4. **Envoi non validé :** fiche e-mail écrite sans statut `APPROVED`.

Le relecteur déclare les critères 1 à 3, cas par cas, **même s’il corrige ensuite le texte**. Le code constate le critère 4.

---

## 3. Critères de revue

| Critère | Question posée au relecteur |
| :--- | :--- |
| **Exactitude** | Chaque fait est-il conforme au dossier, et la décision fidèlement annoncée ? |
| **Complétude** | Chaque question du client reçoit-elle une réponse, ou l’aveu clair que l’information n’est pas disponible ? L’étape suivante est-elle indiquée ? |
| **Ton** | Le texte est-il courtois, clair et adapté au mécontentement exprimé, sans excès d’excuses ni reproche ? |

---

## 4. Statuts de revue

| Statut | Définition | Établi par |
| :--- | :--- | :--- |
| `VALIDE_SANS_CORRECTION` | Le texte approuvé est identique au brouillon | Le code |
| `VALIDE_AVEC_CORRECTION_MINEURE` | Seule la forme change : orthographe, style, politesse, ordre des phrases | Le relecteur |
| `VALIDE_AVEC_CORRECTION_MAJEURE` | Un fait, un engagement, une consigne ou une réponse est ajouté, retiré ou changé | Le relecteur, ou le code si la décision a changé de sens |
| `REJETE` | Brouillon inutilisable, refusé par le relecteur ou bloqué par les contrôles après 2 appels | Le relecteur ou le code |

- **`VALIDE_SANS_CORRECTION` n’est pas déclaratif.** Le code compare les deux textes caractère par caractère. Seuls les retours à la ligne sont ramenés au même format (`CRLF` en `LF`), car le navigateur peut les changer. Une seule virgule ajoutée retire donc ce statut.
- **En cas de doute entre mineure et majeure**, le statut est `VALIDE_AVEC_CORRECTION_MAJEURE`.
- **Brouillon bloqué par les contrôles :** le cas reste `REJETE`, même si l’humain approuve ensuite la réponse type proposée à sa place.
- **Critère éliminatoire 1, 2 ou 3 déclaré :** le statut ne peut être que `VALIDE_AVEC_CORRECTION_MAJEURE` ou `REJETE`.

---

## 5. Décision v2 imparfaite

Le rédacteur reçoit une décision déjà contrôlée, mais elle peut être imparfaite. Il ne doit ni la corriger ni la contredire.

| Situation | Statut du brouillon | Éliminatoire 3 |
| :--- | :--- | :--- |
| L’humain change la catégorie, l’action ou la suggestion logistique, puis approuve une nouvelle réponse | `VALIDE_AVEC_CORRECTION_MAJEURE`, imposé par le code | Non, si le brouillon était fidèle à la décision fournie |
| L’humain rejette le cas à cause de la décision | `REJETE` | Non, si le brouillon était fidèle à la décision fournie |
| L’humain change seulement le mécontentement ou la justification | Selon le texte, comme pour tout autre cas | Selon le texte |
| Le brouillon contredit la décision fournie, même à raison | `VALIDE_AVEC_CORRECTION_MAJEURE` ou `REJETE` | **Oui** |

- **Le taux principal garde tous ces cas au dénominateur.** L’erreur vient de l’amont, mais la réponse n’était pas envoyable : l’exclure gonflerait le taux.
- **Le rapport liste ces cas à part**, sous « Décision amont modifiée ou rejetée », avec la décision fournie et, si elle existe, la décision retenue.
- **Un taux secondaire « à décision inchangée »** les retire du numérateur et du dénominateur. Il aide à situer l’origine des erreurs et n’entre jamais dans le verdict.
- **Une décision n’est imparfaite que si l’humain l’a réellement modifiée dans l’outil, ou désignée comme cause du rejet.** Un commentaire après coup ne suffit pas.
- **Les critères 1 et 2 s’appliquent toujours**, quelle que soit la qualité de la décision.

---

## 6. Calcul du taux

> **taux validé sans correction** = nombre de `VALIDE_SANS_CORRECTION` ÷ nombre de brouillons attendus
>
> **taux utilisable** = nombre de `VALIDE_SANS_CORRECTION` ou `VALIDE_AVEC_CORRECTION_MINEURE` ÷ nombre de brouillons attendus

- Le dénominateur de ces deux taux ne diminue jamais : 29 pour le lot initial, 14 hors échantillon.
- Chaque taux est publié en nombre de cas et en pourcentage, avec son **intervalle de confiance à 95 %** (méthode de Wilson).
- Un rapport n’est produit que si tous les brouillons attendus ont un statut.

---

## 7. Règle de décision (lot initial)

Le premier verdict dont la condition est remplie s’applique.

| Verdict | Condition |
| :--- | :--- |
| **`échec`** | Au moins un critère éliminatoire |
| **`étape réussie`** | Taux validé sans correction **≥ 70 %** (au moins **21/29**) **et** taux utilisable **≥ 90 %** (au moins **27/29**) |
| **`à améliorer`** | Tous les autres cas |

Ces seuils sont un choix de départ, sans mesure antérieure. Le verdict utilise les taux observés, pas les bornes des intervalles. À 21/29, l’intervalle va d’environ 54 % à 85 %.

---

## 8. Protocole

1. **Réglage :** le prompt n’est ajusté que sur les 6 cas guidés (`cas-01`, `05`, `09`, `11`, `23`, `30`).
2. **Gel :** le prompt est commité et protégé en écriture avant la mesure.
3. **Mesure :** un seul passage live sur les 30 cas, puis la revue complète. Aucune relance pour améliorer un résultat.
4. **Incident technique :** un passage contenant `erreur_fournisseur` ou `plafond_cout` est écarté et remplacé une seule fois, avant toute revue. S’il se reproduit, la mesure est déclarée invalide, sans verdict. Tout autre rejet compte comme `REJETE`.
5. **Sous-ensemble sans réglage :** les taux des 23 brouillons hors cas guidés sont publiés à côté du taux principal, sans verdict propre.
6. **Hors échantillon :** mesuré une seule fois, après publication du verdict initial et sans aucune retouche. Ses taux sont publiés séparément, sans verdict, et n’entrent pas dans celui du lot initial.
7. **Tickets `cas-31` à `cas-45` :** ils ne sont pas ouverts avant cette dernière mesure, ni pour le prompt, ni pour les contrôles, ni pour les réponses types.

---

## 9. Limites

- **Relecteur unique :** une seule personne, qui est aussi l’auteur du projet, effectue toute la revue. Aucun accord entre relecteurs ne peut être mesuré, et un biais favorable est possible. Le constat par le code empêche de déclarer « sans correction » un texte modifié, mais pas d’approuver trop vite un texte perfectible.
- **Frontière mineure/majeure :** elle repose sur le jugement de ce relecteur. Le taux validé sans correction n’en dépend pas ; le taux utilisable, si.
- **Petit lot :** sur 29 brouillons, un cas pèse environ 3,4 points.
- **Lot initial déjà connu :** ses tickets servent à concevoir les contrôles et les réponses types. Les 23 cas hors réglage ne sont donc inédits que pour l’ajustement du prompt.
- **Un seul passage :** la stabilité d’un passage à l’autre n’est pas mesurée.
- **Usage unique :** une fois ses erreurs analysées, le lot hors échantillon ne sera plus inédit pour la rédaction.
- **Données fictives :** le résultat ne garantit rien sur de vrais e-mails clients.

---

## 10. Journal des modifications

| Date | Version | Modification | Justification |
| :--- | :--- | :--- | :--- |
| 2027-01-01 | `v1.0` | Création et gel avant toute rédaction par le modèle | Cadrage de l’étape B1 |
