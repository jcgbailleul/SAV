---
name: pre-commit-check
description: Audit lecture seule avant commit : fichiers protégés, secrets, isolation de cas/attendus.json, déterminisme des dates, typage et tests.
disable-model-invocation: true
---

Effectue un **audit complet en lecture seule** du dépôt avant commit.
**Ne modifie aucun fichier** et n’exécute ni `git commit` ni `git push`.

## Contrôles à exécuter dans l’ordre

1. **État Git et fichiers figés**
   - Exécute `git status --short`, `git diff --name-only` et `git diff --cached --name-only`.
   - **ÉCHEC** si un fichier modifié ou supprimé se trouve dans `cas/`, `cas-hors-echantillon/`, `data/referentiel/`, `docs/grille-evaluation.md`, `docs/grille-brouillons.md` ou `prompts/brouillon-v1.md`. Deux exceptions : la création de `docs/grille-brouillons.md`, absent du dernier commit, et le commit de gel de `prompts/brouillon-v1.md`, admis seulement si `git show HEAD:.claude/settings.json` ne protège pas encore ce fichier.

2. **Secrets et hygiène dépôt public**
   - Vérifie qu’aucun fichier `.env` (hors `.env.example`) ni `.claude/settings.local.json` n’est suivi ou stagé.
   - Parcourt le diff (`git diff` et `git diff --cached`) pour détecter toute trace de clé API, jeton (`sk-`, `AIza`, `ghp_`, `Bearer `), URL privée ou donnée réelle.

3. **Isolation du benchmark (anti-triche)**
   - Vérifie qu’aucun fichier dans `prompts/`, `src/agent/`, `src/enrichissement/`, `src/redaction/` ou `src/llm/` ne référence `attendus.json`.
   - **ÉCHEC** dès la moindre occurrence.

4. **Déterminisme des calculs de dates**
   - Si `src/enrichissement/` existe, vérifie l’absence d’appel à `Date.now()` ou `new Date()` sans argument dans ce dossier.
   - Même contrôle sur `dossier.ts`, `controler.ts` et `trame.ts` de `src/redaction/`, s’ils existent. L’horodatage des journaux reste permis dans les autres fichiers.

5. **Typage et tests**
   - Si `package.json` existe, exécute `npm run typecheck` et `npm test`.
   - **ÉCHEC** si une erreur TypeScript ou un test en échec subsiste.

## Format de restitution attendu

Affiche un tableau récapitulatif :

| Contrôle | Statut | Détail |
| :--- | :---: | :--- |
| Fichiers figés (`cas/`, `cas-hors-echantillon/`, `data/referentiel/`, grilles, `prompts/brouillon-v1.md`) | PASS / FAIL | ... |
| Secrets & hygiène dépôt public | PASS / FAIL | ... |
| Isolation des `attendus.json` | PASS / FAIL | ... |
| Déterminisme des dates | PASS / FAIL | ... |
| Typecheck (`tsc --noEmit`) | PASS / FAIL | ... |
| Tests (`vitest run`) | PASS / FAIL | ... |

- Si tous les contrôles sont **PASS** : indique **`PRÊT POUR COMMIT`** et propose un message de commit au format Conventional Commits correspondant exactement au diff.
- Si au moins un contrôle est **FAIL** : indique **`BLOQUÉ`** et liste précisément les points à corriger.
