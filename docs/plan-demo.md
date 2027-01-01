# Plan d’implémentation — interface locale de validation (démo)

> **Plan validé le 1er janvier 2027**, après la version `v2.1`.
> **Statut : livré** le 1er janvier 2027, étapes D1 à D4b, puis D5a et D5b après une revue de l’interface.
> **Objectif :** montrer en 2 minutes, sans réseau ni clé API, qu’un humain garde la décision finale sur chaque proposition de l’agent.

---

## 1. Principe directeur

**L’interface affiche et transmet ; le code déjà testé contrôle et écrit.**

- **Aucun appel au modèle :** la démo rejoue des décisions v2 enregistrées, figées dans le dépôt.
- **Un seul point d’écriture :** toute approbation passe par `appliquerValidation()`, comme `npm run decider`.
- **Mesures comparables :** `controlerDecision()`, les prompts et les rapports v1 et v2 ne changent pas.

---

## 2. Périmètre strict

### Ce que l’interface fait

- **Écran unique** : un ruban horizontal des demandes, trois colonnes métier (client, code, agent), puis le journal des décisions en pied d’écran :
  1. la liste des demandes, filtrée sur « Démo guidée (6 cas) » par défaut (`cas-01`, `11`, `05`, `09`, `23`, `30`) ou « Tous les cas (30) » ;
  2. « Ce que dit le client » (le ticket), puis « Dossier client et commande » (les faits de `enrichir()`) ;
  3. la proposition de l’agent, avec Approuver, Modifier et Rejeter.
- **Lecture dans l’ordre :** la demande et les faits précèdent toujours la proposition, y compris sur petit écran.
- **Motif obligatoire** pour rejeter depuis l’interface.
- **Rejouable :** « Réinitialiser la démo » remet l’état à zéro, après confirmation.

### Ce que l’interface ne fait pas

- **Aucun envoi réel**, ni e-mail ni ordre logistique.
- **Aucune nouvelle dépendance npm :** `node:http` et HTML/CSS/JS sans bibliothèque.
- **Aucune modification** de `cas/`, `cas-hors-echantillon/`, `data/referentiel/`, `docs/grille-evaluation.md`, `prompts/`, `resultats/` ni `src/llm/mock.ts`.

---

## 3. Règles de validation

| Situation | Comportement |
| :--- | :--- |
| Champs modifiables | Catégorie, mécontentement, action, suggestion logistique et justification |
| Modification | Repasse par `DecisionSchema` et `controlerDecision()` ; tous les motifs de blocage sont affichés |
| Saisie mal formée | Refusée avant tout contrôle métier |
| Approbation d’une modification | Les fiches reflètent la décision finale ; `decisions.jsonl` garde la proposition initiale |
| Trace de la modification | `decision_modifiee` dans `validations.jsonl`, seulement si un champ diffère réellement |
| Écarts à l’écran | Sous chaque champ modifié, la valeur proposée par l’agent ; près du bouton, la liste des champs modifiés |
| Justification inchangée | Rappel non bloquant si la catégorie ou l’action change sans elle |
| Motifs de blocage | Traduits dans `src/demo/presenter.ts`, code en petit ; les messages de `controlerDecision()` ne changent pas |
| Rejet | `motif` tracé ; il reste optionnel dans le schéma pour `npm run decider` |
| Validateur | Profil fictif choisi dans le bandeau et tracé dans `validations.jsonl` ; hors de la liste fermée `VALIDATEURS`, refus `422`. Optionnel, pour relire les anciens journaux et garder `npm run decider` |

**Exception à la politique SAV : avertir et tracer.** Remplacer un `REFUS_HORS_POLITIQUE` par une prise en charge affiche un avertissement, sans bloquer, car [`docs/mission.md`](mission.md) réserve ces exceptions à l’humain. Un mouvement logistique refusé par `controlerDecision()` reste bloqué dans tous les cas.

**Limite assumée :** `controlerDecision()` vérifie les délais selon la catégorie et l’action choisies. Reclasser une rétractation hors délai en panne sous garantie lève donc le blocage logistique ; l’avertissement et la trace couvrent ce cas.

---

## 4. Données et isolation

- **Source :** `data/demo/decisions-v2.jsonl`, copie sans retouche des 30 entrées du passage live v2 `421788a1-1db1-4b52-8367-8f52e88217e2`.
- **État :** `output/demo/`, ignoré par Git. Ni `output/logs/`, ni `output/emails/`, ni `output/logistique/` ne sont touchés, donc `npm run evaluer` n’est pas affecté.
- **Chemins fixes :** la démo ignore `CAS_DIR` et `OUTPUT_DIR`. La réinitialisation n’efface que les fichiers attendus de `output/demo/`.

---

## 5. Sécurité

- Écoute sur `127.0.0.1` uniquement, avec contrôle des en-têtes `Host` et `Origin`.
- `AGENT_ENABLED=false` interrompt la commande avant l’ouverture du port.
- Textes insérés comme texte, jamais comme HTML ; politique CSP stricte ; aucune ressource externe.
- Corps de requête limité à 16 Ko.

---

## 6. Découpage en sous-étapes

Chaque sous-étape s’arrête pour validation. `npm run typecheck` et `npm test` doivent réussir à chaque fois.

| Étape | Contenu | Fait quand | Statut |
| :---: | :--- | :--- | :---: |
| **D1** | `CLAUDE.md`, ce plan, `src/schemas/journal.ts` et `src/validation/dispatchSimule.ts` | Motif et modification sont tracés, et les tests existants de `decider` passent sans changement | Livré |
| **D2** | `data/demo/`, `src/demo/etat.ts`, `src/demo/presenter.ts` et `.gitignore` | Les 30 entrées sont conformes et la réinitialisation ne touche que `output/demo/` | Livré |
| **D3** | `src/demo/serveur.ts`, `src/cli/demo.ts` et le script `demo` | Chaque route est testée en succès et en erreur, et une approbation hors règle est refusée | Livré |
| **D4a** | `src/demo/public/` et `tests/demo-public.test.ts` | L’interface respecte la CSP et le parcours des 6 cas guidés est vérifié dans le navigateur | Livré |
| **D4b** | `README.md`, `docs/methode.md`, `docs/plan-demo.md` et `docs/captures/` | La démo se rejoue en suivant le README et les captures sont prêtes | Livré |
| **D5a** | Écarts champ par champ et rappel sur la justification | La proposition reste visible pendant la modification, à 1440×900 et avec un zoom de 125 % | Livré |
| **D5b** | Libellés français, objets des demandes sur deux lignes, note sur le validateur et nouvelles captures | Aucun identifiant technique ne reste dans les motifs de blocage des 30 cas | Livré |

**Limite des tests :** sans nouvelle dépendance, les clics dans le navigateur ne sont pas testés automatiquement. La logique reste donc côté serveur, et le README contient une courte vérification manuelle.
