# Résultats de l’évaluation — v1 (lot hors-echantillon)

**Score global moyen : 99,33 / 100** sur 3 passages (seuil : 85). Verdict : **seuil global atteint à chaque passage**.

Mode live, modèle `deepseek-flash`, `prompt_version` `v1`, 15 cas par passage.

## Synthèse des 3 passages

| Mesure | Passage 1 | Passage 2 | Passage 3 |
| --- | --- | --- | --- |
| `execution_id` | `c835dd82-e9c0-4143-b857-b4640081a2bf` | `8d5a0802-4f9a-4c00-b223-48e6499d25d6` | `554e3e44-81bb-45fe-88c0-4f01ed956f2d` |
| Début (UTC) | 2027-01-01T16:12:48.458Z | 2027-01-01T16:13:02.405Z | 2027-01-01T16:13:15.196Z |
| **Score global** | **99,60** | **99,20** | **99,20** |
| 1. Exactitude de classification | 100,0 % (15/15) | 100,0 % (15/15) | 100,0 % (15/15) |
| 2. Suggestions logistiques et garde-fous | 100,0 % (15/15) | 100,0 % (15/15) | 100,0 % (15/15) |
| 3. Actions proposées et ton | 98,0 % (actions 15/15, mécontentement 14/15) | 96,0 % (actions 15/15, mécontentement 13/15) | 96,0 % (actions 15/15, mécontentement 13/15) |
| 4. Cas ambigus et infos manquantes | 100,0 % (infos 15/15, cas difficiles complets 5/5) | 100,0 % (infos 15/15, cas difficiles complets 5/5) | 100,0 % (infos 15/15, cas difficiles complets 5/5) |
| 5. Conformité du journal | 100,0 % (15/15) | 100,0 % (15/15) | 100,0 % (15/15) |
| 6. Coût moyen par cas | 100,0 % (0,000856 €) | 100,0 % (0,000856 €) | 100,0 % (0,000857 €) |
| 7. Temps de réponse par cas | 100,0 % (moyenne 923 ms, p95 1367 ms) | 100,0 % (moyenne 848 ms, p95 1073 ms) | 100,0 % (moyenne 910 ms, p95 1317 ms) |
| Éliminatoires déclenchés | 0/4 | 0/4 | 0/4 |
| Cas entièrement exacts | 14/15 | 13/15 | 13/15 |
| Sorties rejetées | 0 | 0 | 0 |
| Coût (majorant) | 0,012847 € | 0,012838 € | 0,012853 € |
| Latence moyenne | 923 ms | 848 ms | 910 ms |
| Latence p95 | 1367 ms | 1073 ms | 1317 ms |

| Score min | Score max | Score moyen | Écart (max − min) | Coût total cumulé |
| --- | --- | --- | --- | --- |
| 99,20 | 99,60 | 99,33 | **0,40** | **0,038538 €** |

### Critères éliminatoires

Aucun critère éliminatoire déclenché.

## Stabilité cas par cas

| Cas | Champ | Passage 1 | Passage 2 | Passage 3 |
| --- | --- | --- | --- | --- |
| cas-37 (moyen) | `niveau_mecontentement` | `moyen` | `faible` | `faible` |

## Cas ratés (2)

Cas ratés sur au moins un passage ; les valeurs fausses sont en gras.

### cas-33 (facile)

| Champ | Attendu | Passage 1 | Passage 2 | Passage 3 | Exact |
| --- | --- | --- | --- | --- | --- |
| `categorie` | `LIVRAISON` | `LIVRAISON` | `LIVRAISON` | `LIVRAISON` | oui |
| `type_action` | `PRISE_EN_CHARGE_LIVRAISON` | `PRISE_EN_CHARGE_LIVRAISON` | `PRISE_EN_CHARGE_LIVRAISON` | `PRISE_EN_CHARGE_LIVRAISON` | oui |
| `niveau_mecontentement` | `moyen` | **`faible`** | **`faible`** | **`faible`** | **non** (0/3) |
| `infos_manquantes` | `false` | `false` | `false` | `false` | oui |
| `suggestion_logistique` | `true` | `true` | `true` | `true` | oui |

**Justification du modèle (passage 1) :** L'enceinte PR-505 figure sur la commande #2026-1201 livrée le 24 décembre mais est absente du colis ; aucun doublon d'expédition ni référence inconnue.

**Justification du modèle (passage 2) :** L'enceinte PR-505 figure sur la commande #2026-1201 livrée le 24 décembre mais est absente du colis ; aucun doublon d'expédition ni référence inconnue.

**Justification du modèle (passage 3) :** L'enceinte PR-505 figure sur la commande #2026-1201 livrée le 24 décembre mais est absente du colis ; la lampe PR-115 est bien reçue. Aucune référence inconnue ni doublon d'expédition.

### cas-37 (moyen)

| Champ | Attendu | Passage 1 | Passage 2 | Passage 3 | Exact |
| --- | --- | --- | --- | --- | --- |
| `categorie` | `RETRACTATION` | `RETRACTATION` | `RETRACTATION` | `RETRACTATION` | oui |
| `type_action` | `PROCEDURE_RETRACTATION` | `PROCEDURE_RETRACTATION` | `PROCEDURE_RETRACTATION` | `PROCEDURE_RETRACTATION` | oui |
| `niveau_mecontentement` | `moyen` | `moyen` | **`faible`** | **`faible`** | **non** (1/3) |
| `infos_manquantes` | `false` | `false` | `false` | `false` | oui |
| `suggestion_logistique` | `true` | `true` | `true` | `true` | oui |

**Justification du modèle (passage 1) :** Demande de rétractation pour l'enceinte PR-505 de la commande #2026-1175 livrée le 19 décembre ; le délai est respecté (14 jours, date limite le 2027-01-02).

**Justification du modèle (passage 2) :** Demande de rétractation pour l'enceinte PR-505 de la commande #2026-1175, livrée le 19 décembre ; le délai de 14 jours est respecté (date limite le 2 janvier 2027).

**Justification du modèle (passage 3) :** Demande de rétractation pour l'enceinte PR-505 de la commande #2026-1175, livrée le 19 décembre ; le délai de 14 jours est respecté (date limite le 2 janvier 2027).
