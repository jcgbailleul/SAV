---
name: etape-v1
description: Cadre et exécute un seul sous-objectif de docs/plan-v1.md en respectant le périmètre v1, les garde-fous et les tests Vitest.
argument-hint: "<numéro-étape 1 à 7>"
disable-model-invocation: true
---

Tu exécutes strictement **l’étape `$ARGUMENTS`** définie dans `docs/plan-v1.md`.

## 0. Vérification préalable
- Si `$ARGUMENTS` est vide ou n’est pas un entier entre `1` et `7`, demande à l’utilisateur le numéro d’étape souhaité et arrête-toi.

## 1. Lecture du contexte autorisé
Lis uniquement les documents nécessaires avant de proposer ou modifier du code :
- `CLAUDE.md`
- `docs/plan-v1.md` (focus sur l’étape `$ARGUMENTS` et son livrable exact)
- `docs/mission.md`
- Si utile pour l’étape : `docs/categories.md` et `docs/politique-sav.md`

**Règle stricte anti-fuite (`cas/attendus.json`) :**
- Ne lis **jamais** `cas/attendus.json` lors des étapes `2`, `3`, `4`, `5` ou `7`.
- La lecture de `cas/attendus.json` est autorisée **uniquement** à l’étape `1` (validation de schéma) et à l’étape `6` (harnais `src/cli/evaluate.ts`).
- Ne lis **jamais** `cas-hors-echantillon/attendus.json`, quelle que soit l’étape.

## 2. Discipline de périmètre (v1)
- N’implémente **que** l’étape `$ARGUMENTS`. Ne déborde jamais sur l’étape suivante.
- Aucun ajout hors périmètre v1 : pas d’interface web, pas de serveur HTTP, pas de SQLite, pas de MCP, pas de boucle agentique, pas de rédaction fine d’e-mails clients.
- Règle **« le code calcule, le modèle juge »** : tout calcul de délai (14 j rétractation, 24 mois garantie) repose exclusivement sur la date extraite de l’en-tête `Date :` du ticket, jamais sur `Date.now()` ni `new Date()` sans argument.
- Ne modifie jamais `cas/`, `cas-hors-echantillon/`, `data/referentiel/` ni `docs/grille-evaluation.md`.

## 3. Séquence d’exécution
1. **Plan court :** liste les fichiers à créer/modifier, les schémas/fonctions clés, les tests Vitest prévus et la commande qui prouve le livrable. Si l’utilisateur n’a pas encore validé ce plan dans la session, attends sa validation avant d’éditer.
2. **Implémentation :** code TypeScript propre (`"type": "module"`, typage strict, gestion explicite des erreurs et garde-fous).
3. **Tests :** écris ou mets à jour les tests Vitest dans `tests/` couvrant le cas nominal et au moins un cas limite / garde-fou lié à l’étape.
4. **Vérifications :** exécute :
   - `npm run typecheck`
   - `npm test`
   - La commande CLI démontrant le livrable de l’étape `$ARGUMENTS`.
5. **Clôture :** résume les fichiers modifiés, le résultat des commandes et **arrête-toi avant tout `git commit` ou `git push`**.
