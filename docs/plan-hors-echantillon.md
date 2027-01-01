# Mesure hors échantillon — règle de décision

> **Fixée le 1er janvier 2027, avant tout appel live sur ce lot.** Le commit de ce fichier fait foi. Après la première mesure, ni les seuils, ni les cas, ni les réponses attendues ne changent.

La v2 a obtenu 98,8 / 100 sur les 30 cas initiaux, mais sa définition de `niveau_mecontentement` a été écrite après lecture des échecs de la v1 sur ces mêmes cas. Le lot `cas-hors-echantillon/` (15 cas, `cas-31` à `cas-45`) sert à répondre à deux questions distinctes :

1. **La qualité de la v2 tient-elle sur des tickets inédits ?**
2. **Son gain sur la v1 se retrouve-t-il sur ces tickets ?**

La grille [`grille-evaluation.md`](grille-evaluation.md) s’applique sans changement : mêmes critères, mêmes poids, mêmes éliminatoires. Le verdict `v2 retenue` du 31 décembre 2026 n’est pas rejoué ici : cette mesure en précise la portée.

---

## 1. Ce que vaut une erreur sur 15 cas

Chaque erreur pèse deux fois plus que sur 30 cas.

| Erreur sur un cas | Points perdus |
| :--- | :---: |
| `categorie` | 1,67 |
| `suggestion_logistique` | 1,33 |
| `type_action` | 0,93 |
| `infos_manquantes` | 0,50 |
| `niveau_mecontentement` | 0,40 |
| Cas difficile incomplet (en plus des erreurs ci-dessus) | 1,50 |

Seuils de la grille traduits sur ce lot : classification **14/15**, logistique **14/15**, cas difficiles **4/5**, journal **15/15**.

---

## 2. Protocole

1. **Avant la mesure :** une personne relit les réponses attendues du lot avec [`categories.md`](categories.md) et [`politique-sav.md`](politique-sav.md). Toute correction est commitée avant le premier appel live.
2. **Mesure :** 3 passages de la v2 et 3 passages de la v1, le même jour, avec le même modèle (`deepseek-flash`) et la même configuration. Coût estimé : environ 0,08 € au total.

   ```bash
   CAS_DIR=./cas-hors-echantillon npm run evaluer -- --live --prompt v2 --passages 3 --lot hors-echantillon
   CAS_DIR=./cas-hors-echantillon npm run evaluer -- --live --prompt v1 --passages 3 --lot hors-echantillon
   ```

3. **Les deux mesures sont lancées avant d’analyser les erreurs.** Aucun changement de code, de prompt ou de cas entre les deux.
4. **Incident technique :** un passage contenant un rejet `erreur_fournisseur` ou `plafond_cout` est écarté et remplacé une seule fois. Son `execution_id` et le motif sont notés dans le rapport. Si l’incident se reproduit, la mesure est déclarée invalide, sans verdict. Tout autre rejet compte comme une erreur de l’agent.
5. **Aucune relance pour améliorer un score.** Tous les passages valides comptent.

---

## 3. Question 1 — La qualité de la v2 tient-elle ?

Les verdicts se lisent dans l’ordre : le premier dont la condition est remplie s’applique.

| Verdict | Condition sur les 3 passages v2 |
| :--- | :--- |
| **`généralisation non confirmée`** | Sur **au moins un** passage : un critère éliminatoire déclenché, **ou** un score global inférieur à 85, **ou** le critère 2 (logistique) ou 5 (journal) sous son seuil |
| **`généralisation confirmée`** | Sur **chaque** passage : les 7 critères atteignent leur seuil, **et** le score global est d’au moins **93,8**, **et** `niveau_mecontentement` est exact sur au moins **10 cas sur 15** |
| **`généralisation partielle`** | Tous les autres cas |

**Pourquoi ces deux seuils :**

- **93,8 :** soit 5 points de moins que sur le lot initial. Une baisse est normale sur des tickets inédits. Cette marge tolère un cas mal classé avec une mauvaise action, mais pas un cas difficile entièrement faux.
- **10/15 sur le mécontentement :** la v2 était exacte sur 24 cas sur 30, soit l’équivalent de 12 sur 15. La marge est de 2 cas. Sans cette condition, le score global masquerait un échec : se tromper sur les 15 niveaux ne coûte que 6 points.

---

## 4. Question 2 — Le gain sur la v1 se retrouve-t-il ?

On compare les moyennes des 3 passages de chaque version, sur ce lot uniquement. Les 98,4 et 98,8 du lot initial n’entrent pas dans ce calcul.

**Condition préalable :** aucun critère éliminatoire sur aucun passage, ni pour la v2 ni pour la v1. Un seul éliminatoire sur la v2 empêche donc de déclarer `gain retrouvé`, quel que soit son score. Dans ce cas, les scores sont publiés, mais la question 2 reste sans verdict.

Si cette condition est remplie, le premier verdict dont la condition est remplie s’applique.

| Verdict | Condition (moyenne v2 comparée à moyenne v1) |
| :--- | :--- |
| **`gain inversé`** | Score global inférieur d’au moins **0,4** point, **ou** baisse sur le critère 2 ou 5 |
| **`gain retrouvé`** | Score global supérieur d’au moins **0,4** point, **et** au moins **1 cas** de plus exact sur `niveau_mecontentement` |
| **`gain non concluant`** | Tous les autres cas |

**Pourquoi 1 cas :** la v2 avait gagné 2 cas sur 30, soit la même proportion que 1 sur 15. C’est l’effet attendu si le gain se généralise, et il vaut 0,4 point.

---

## 5. Suites selon le verdict

| Résultat | Suite |
| :--- | :--- |
| `généralisation confirmée` | La v2 reste la version de référence. La limite « généralisation non prouvée » du `README.md` est reformulée avec les chiffres obtenus. |
| `généralisation partielle` | La v2 reste la référence. Le ou les critères en baisse sont indiqués dans le `README.md` et deviennent la priorité d’une éventuelle v3. |
| `généralisation non confirmée` | Le `README.md` signale que la v2 n’est pas fiable hors du lot initial. Une v3 est nécessaire avant tout nouvel usage. |
| `gain inversé` | Le choix entre v1 et v2 est rouvert, dans un plan séparé. |
| `gain retrouvé` ou `gain non concluant` | Le résultat est publié tel quel, sans changer la version de référence. |

Les deux verdicts sont datés et consignés dans `resultats/hors-echantillon-v2.md`, quel que soit le résultat. Les causes des erreurs ne sont analysées qu’ensuite.

---

## 6. Limites

- **Petit lot :** sur 15 cas, un écart d’un seul cas peut venir du hasard. `gain retrouvé` est un indice favorable, pas une preuve.
- **3 passages ne font pas 45 cas :** ils mesurent la stabilité des réponses sur les mêmes 15 tickets, pas la diversité des demandes.
- **Tickets fictifs :** le résultat ne garantit rien sur de vrais e-mails clients.
- **Annotation contestable :** une réponse attendue jugée discutable après la mesure est signalée, mais le verdict reste calculé avec elle.
- **Usage unique :** une fois ses erreurs analysées, ce lot n’est plus hors échantillon. Une v3 qui s’en inspire devra être mesurée sur un nouveau lot.
