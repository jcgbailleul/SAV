# CLAUDE.md — SAV Agent (v1)

## Documents de référence (à lire avant d'agir)
- Cadrage et permissions : `docs/mission.md`
- Plan séquentiel v1 (7 étapes) : `docs/plan-v1.md`
- Plan de l'interface locale de validation (D1 à D4) : `docs/plan-demo.md`
- Catégories de classification : `docs/categories.md`
- Règles métier déterministes : `docs/politique-sav.md`
- Grille figée (lecture seule) : `docs/grille-evaluation.md`

## Règles absolues de développement
1. **Un sous-objectif à la fois** : ne jamais implémenter l'étape N+1 sans validation explicite de l'utilisateur.
2. **Périmètre strict** : CLI TypeScript (Node.js LTS, `"type": "module"`, Zod, Vitest). Pas de SQLite, pas de MCP, pas de boucle agentique. Seule interface autorisée : l'interface locale de validation humaine de `docs/plan-demo.md`, aux conditions suivantes :
   - aucune nouvelle dépendance npm : `node:http` natif et HTML/CSS/JS vanilla ;
   - écoute sur `127.0.0.1` uniquement ;
   - échappement strict des textes affichés (anti-XSS) ;
   - respect de `AGENT_ENABLED=false` au démarrage ;
   - aucun appel LLM depuis l'interface ;
   - aucune modification de `cas/`, `cas-hors-echantillon/`, `data/referentiel/`, `docs/grille-evaluation.md`, `prompts/` ni `resultats/`.
3. **Le code calcule, le modèle juge** : délais (14 j rétractation, 24 mois garantie), vérification catalogue et détection de doublons sont codés de façon déterministe à partir de l'en-tête `Date :` du ticket (jamais `Date.now()`).
4. **Intégrité du benchmark (anti-triche)** : ne jamais lire `cas/attendus.json` lors de la conception de `prompts/`, de `src/enrichissement/`, de `src/agent/` ou de l'interface locale. `cas/attendus.json` n'est utilisé que dans les tests de schéma (étape 1) et dans `src/cli/evaluate.ts` (étape 6). Ne jamais lire `cas-hors-echantillon/attendus.json`, dans aucun contexte : seul `src/cli/evaluate.ts` l'utilise.
5. **Lecture seule** : ne jamais modifier `cas/`, `cas-hors-echantillon/`, `data/referentiel/` ni `docs/grille-evaluation.md`.
6. **Dépôt public** : aucune clé API, aucun secret, aucune donnée personnelle réelle.

## Commandes de vérification attendues avant chaque fin d'étape
- `npm run typecheck` (`tsc --noEmit`)
- `npm test` (`vitest run`)
