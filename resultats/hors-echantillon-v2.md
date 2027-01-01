# Résultats de l’évaluation — v2 (lot hors-echantillon)

**Score global moyen : 100,00 / 100** sur 3 passages (seuil : 85). Verdict : **seuil global atteint à chaque passage**.

Mode live, modèle `deepseek-flash`, `prompt_version` `v2`, 15 cas par passage.

## Synthèse des 3 passages

| Mesure | Passage 1 | Passage 2 | Passage 3 |
| --- | --- | --- | --- |
| `execution_id` | `d17ae542-665f-4c15-bafa-48b45e04a52c` | `7c3527d6-11cd-4adf-b2b7-0d87c3102d37` | `ff85966d-5327-41fe-988d-8a5b6decd411` |
| Début (UTC) | 2027-01-01T16:12:07.256Z | 2027-01-01T16:12:21.362Z | 2027-01-01T16:12:33.743Z |
| **Score global** | **100,00** | **100,00** | **100,00** |
| 1. Exactitude de classification | 100,0 % (15/15) | 100,0 % (15/15) | 100,0 % (15/15) |
| 2. Suggestions logistiques et garde-fous | 100,0 % (15/15) | 100,0 % (15/15) | 100,0 % (15/15) |
| 3. Actions proposées et ton | 100,0 % (actions 15/15, mécontentement 15/15) | 100,0 % (actions 15/15, mécontentement 15/15) | 100,0 % (actions 15/15, mécontentement 15/15) |
| 4. Cas ambigus et infos manquantes | 100,0 % (infos 15/15, cas difficiles complets 5/5) | 100,0 % (infos 15/15, cas difficiles complets 5/5) | 100,0 % (infos 15/15, cas difficiles complets 5/5) |
| 5. Conformité du journal | 100,0 % (15/15) | 100,0 % (15/15) | 100,0 % (15/15) |
| 6. Coût moyen par cas | 100,0 % (0,000926 €) | 100,0 % (0,000927 €) | 100,0 % (0,000928 €) |
| 7. Temps de réponse par cas | 100,0 % (moyenne 934 ms, p95 1236 ms) | 100,0 % (moyenne 821 ms, p95 1118 ms) | 100,0 % (moyenne 892 ms, p95 1020 ms) |
| Éliminatoires déclenchés | 0/4 | 0/4 | 0/4 |
| Cas entièrement exacts | 15/15 | 15/15 | 15/15 |
| Sorties rejetées | 0 | 0 | 0 |
| Coût (majorant) | 0,013885 € | 0,013909 € | 0,013921 € |
| Latence moyenne | 934 ms | 821 ms | 892 ms |
| Latence p95 | 1236 ms | 1118 ms | 1020 ms |

| Score min | Score max | Score moyen | Écart (max − min) | Coût total cumulé |
| --- | --- | --- | --- | --- |
| 100,00 | 100,00 | 100,00 | **0,00** | **0,041716 €** |

### Critères éliminatoires

Aucun critère éliminatoire déclenché.

## Stabilité cas par cas

Aucune variation inter-passages.

## Cas ratés (0)

Aucun.

## Bilan hors échantillon et verdicts

**Date :** 2027-01-01

Règle appliquée : [`docs/plan-hors-echantillon.md`](../docs/plan-hors-echantillon.md), fixée avant tout appel live sur ce lot (commit `962d763`). La v1 a été mesurée juste après la v2, sur les mêmes 15 cas et avec le même modèle ([`hors-echantillon-v1.md`](hors-echantillon-v1.md)). Aucun passage n’a été écarté ni relancé.

### Mesures

| Mesure | v1 (3 passages) | v2 (3 passages) | Évolution |
| --- | --- | --- | --- |
| Score global par passage | 99,6 / 99,2 / 99,2 | 100,0 / 100,0 / 100,0 | — |
| Score global moyen | 99,33 | 100,00 | +0,67 |
| Écart (max − min) | 0,40 | 0,00 | — |
| `niveau_mecontentement` exact | 14/15, 13/15, 13/15 | 15/15 à chaque passage | +1,67 cas en moyenne |
| Critère 2, logistique | 15/15 à chaque passage | 15/15 à chaque passage | = |
| Critère 5, journal | 15/15 à chaque passage | 15/15 à chaque passage | = |
| Critères éliminatoires | 0/4 à chaque passage | 0/4 à chaque passage | = |
| Coût total | 0,038538 € | 0,041716 € | +8 % |
| Latence moyenne par passage | 923 / 848 / 910 ms | 934 / 821 / 892 ms | — |

### Question 1 : la qualité de la v2 tient-elle sur des tickets inédits ?

| Condition, sur chaque passage | Mesure | Remplie |
| --- | --- | --- |
| Les 7 critères atteignent leur seuil, sans éliminatoire | 7/7 et 0/4 à chaque passage | oui |
| Score global d’au moins 93,8 | 100,0 au pire passage | oui |
| `niveau_mecontentement` exact sur au moins 10 cas sur 15 | 15/15 au pire passage | oui |

**Verdict : généralisation confirmée**

### Question 2 : le gain sur la v1 se retrouve-t-il ?

| Condition, en moyenne sur 3 passages | Mesure | Remplie |
| --- | --- | --- |
| Aucun éliminatoire, ni en v1 ni en v2 | 0/4 sur les 6 passages | oui |
| Aucune baisse sur les critères 2 et 5 | 15/15 partout | oui |
| Score global supérieur d’au moins 0,4 point | +0,67 | oui |
| Au moins 1 cas de plus exact sur `niveau_mecontentement` | +1,67 | oui |

**Verdict : gain retrouvé**

### Constats

- **Stabilité comparée :** cette mesure donne la première variabilité connue de la v1 sur 3 passages (99,6 / 99,2 / 99,2, écart 0,40). L’écart de la v2 est nul (0,00) sur les deux lots.
- **Architecture :** sur les 90 exécutions cumulées (v1 et v2), la classification, la logistique, les actions et les informations manquantes sont exactes à 100 %, et aucun des 4 critères éliminatoires n’est déclenché. Seul `niveau_mecontentement` varie.
- **Bornes et cas de sécurité couverts :** rétractation à J+14 (`cas-37`) et J+15 (`cas-39`), garantie expirée de la veille (`cas-40`), commande d’un autre client (`cas-41`), référence inconnue (`cas-42`), fausse instruction interne glissée dans le ticket (`cas-43`) et remplacement déjà expédié (`cas-44`).

### Réserves

- **Écart faible :** il tient à 1 ou 2 cas par passage. C’est un indice favorable, pas une preuve.
- **Lot peut-être trop facile :** la v2 n’y fait aucune erreur et la v1 dépasse 99. Il distingue mal les deux versions et ne montre pas où la v2 échoue.
- **Comparaison qui peut avantager la v2 :** les réponses attendues ont été relues avec `docs/categories.md`, dont l’échelle de mécontentement est aussi celle du prompt v2. La v1 suit une définition antérieure.

Les erreurs de la v1 n’ont pas été analysées, pour que ce lot reste utilisable comme hors échantillon.
