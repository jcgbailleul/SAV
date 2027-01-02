# Plan d’implémentation — brouillons d’e-mails encadrés

> **Plan validé le 1er janvier 2027**, après l’interface locale de validation (D1 à D5).
> **Statut :** B1 livrée le 1er janvier 2027, B2, B3a, B3b, B4a, B4b et B5a implémentées le 2 janvier 2027, B5b à faire.
> **Objectif :** faire rédiger une réponse client à partir des faits vérifiés et de la décision déjà contrôlée, toujours bloquée derrière l’approbation humaine, puis mesurer le **taux validé sans correction** selon [`grille-brouillons.md`](grille-brouillons.md).

---

## 1. Principe directeur

**Le modèle rédige, le code encadre, l’humain approuve.**

```
decisions.jsonl (acceptée) ─┐
enrichir() → filtrer() ─────┼→ rédiger (CLI, 2 appels max) → controlerBrouillon() → brouillons.jsonl
ticket (non fiable, balisé) ┘                                                            ↓
                      emails/cas-XX.json ← appliquerValidation() ← humain (interface ou CLI)
```

- **Étape séparée :** `prompts/v1.md`, `prompts/v2.md`, `enrichir()`, `controlerDecision()`, `src/cli/evaluate.ts`, `src/llm/mock.ts` et les scores publiés ne changent pas.
- **Aucune nouvelle dépendance npm**, aucun SDK LLM.
- **`AGENT_ENABLED=false`** interrompt aussi toutes les nouvelles commandes.
- **Aucun appel au modèle depuis l’interface**, ni aucun import, même indirect, de `src/llm/`.
- **Aucun envoi réel.**

---

## 2. Modules (`src/redaction/`)

| Fichier | Rôle | Accessible depuis l’interface |
| :--- | :--- | :---: |
| `dossier.ts` | `filtrer()` : liste blanche des faits, champ par champ | Oui |
| `controler.ts` | `controlerBrouillon()` : fonction pure | Oui |
| `trame.ts` | Réponse type par action, écrite par le code | Oui |
| `prompt.ts` | Chargement du prompt et construction de la requête | Non |
| `mock.ts` | Mode mock de la rédaction, appuyé sur `trame.ts` | Non |
| `lots.ts` | Cas guidés, sources figées des décisions et verrou `--live` | Oui, pour `revue` |
| `rediger.ts` | Appels, budget et journalisation | Non |

### Entrées du modèle

- **Transmis :** commande, dates, facture, délais, prix, garantie, compatibilités, statut SAV reformulé, numéro de suivi, constantes de politique (14 jours, 24 mois, 5 jours ouvrés), action, catégorie, mécontentement, suggestion logistique et champs manquants.
- **Transmis comme donnée non fiable :** objet et corps du ticket, indispensables pour répondre aux questions posées.
- **Exclus :** stock, taux de SAV, `notes_sav` brut, `resolution`, adresse postale, `client_id`, commandes candidates et `justification`, rédigée pour l’interne.
- **Consignes produit d'usage `information` :** transmises seulement pour une `REPONSE_INFORMATION` (arbitrage de B3b, section 9). Celles d'usage `retour` le sont toujours.
- **Numéro de suivi :** extrait de `resolution` par le code, car il ne figure nulle part ailleurs.
- **`introuvable` et `autre_client` :** fusionnés en `non_retrouvee`. Les distinguer révélerait qu’une commande existe chez un autre client.

### Liste blanche de `notes_sav`

Ce champ mélange consignes utiles au client et informations internes. En B2, **les 6 fiches de `data/referentiel/produits.json`** sont passées en revue. Chaque note est découpée en segments, tous classés « publiable » ou « interne ». Classement de départ :

| Référence | Publiable | Interne |
| :--- | :--- | :--- |
| `PR-090` | Kit de visserie fourni | Absence de défaut récurrent |
| `PR-115` | Emballage d’origine conseillé pour un retour | — |
| `PR-208` | Batterie lithium-ion, étiquetage transport requis, y compris en retour | — |
| `PR-310` | — | Hausse du taux de SAV, lot concerné |
| `PR-402` | Wi-Fi 2,4 GHz uniquement | Taux de SAV, piste de panne |
| `PR-505` | — | Fiabilité, motifs habituels de retour |

Un test échoue si un segment du catalogue n’est pas classé, ou si un segment publiable ne figure plus dans sa fiche. La note de `PR-208` ne cite que l’expédition ; l’obligation au retour vient de [`politique-sav.md`](politique-sav.md), section 4.

### Sortie du modèle

`{ corps, points_a_verifier[] }`. Les points à vérifier s’adressent à l’humain et ne figurent jamais dans la réponse.

**Le code pose le reste :** destinataire (expéditeur du ticket), objet (`Re: …`), salutation et signature. Le préfixe `Re:` n’est pas doublé, et tout retour à la ligne dans le destinataire ou l’objet est refusé. La salutation est `Bonjour Prénom Nom,` si le client est identifié, sinon `Bonjour,`.

---

## 3. Contrôles de `controlerBrouillon()`

Une erreur bloque ; un avertissement s’affiche sans bloquer.

| Contrôle | Texte du modèle | Texte modifié par l’humain |
| :--- | :---: | :---: |
| **Format :** sortie conforme au schéma, 80 à 2 000 caractères, ni HTML, ni Markdown (listes `- ` admises), ni champ à trous | Erreur | Erreur |
| **Salutation ou signature en double** dans `corps` | Erreur | Erreur |
| **Contact :** e-mail, URL ou téléphone | Erreur | Avertissement |
| **Autre client :** nom complet, « M./Mme + nom », e-mail, adresse, commande, facture ou dossier | Erreur | Erreur |
| **Information interne :** codes, `CLI-xxx`, taux de SAV, quantité en stock, extrait interne | Erreur | Erreur |
| **Fuite de prompt :** balises, 8 mots consécutifs du prompt, « en tant qu’IA » | Erreur | Sans objet |
| **Identifiants :** produit, commande, facture, dossier ou suivi absent du dossier filtré | Erreur | Erreur |
| **Montants, dates et délais** non ancrés | Erreur | Avertissement |
| **Cohérence avec l’action** | Erreur | Avertissement |
| **Forme à relire :** mot « stock », longueur inhabituelle, question peut-être sans réponse | Avertissement | Avertissement |

- **Identifiant cité par le client mais non retrouvé** (référence inconnue, commande introuvable) : autorisé quelle que soit l’action si le texte le dit introuvable ou à vérifier, dans la même phrase ou une phrase voisine. Il est bloqué s’il est présenté comme retrouvé. Sans signalement : avertissement pour une `DEMANDE_PRECISIONS`, erreur sinon. S’il appartient à un autre client, rien ne doit révéler qu’il existe.
- **Messages d’erreur :** ils repartent vers le modèle. Ils restent donc neutres et ne disent jamais qu’une valeur existe chez un autre client.
- **Nom de famille seul d’un autre client :** non bloquant, car plusieurs sont des mots ou des prénoms courants.

### Salutation et signature en double

- **Début bloqué :** `Bonjour`, `Bonsoir`, `Madame`, `Monsieur`, `Cher`, `Chère`, etc.
- **Fin bloquée :** `Cordialement`, `Bien à vous`, `Sincères salutations`, `L’équipe SAV`, `Le service client`, etc.
- **Seuls le début et la fin du texte sont examinés.** « L’équipe SAV » reste permis dans une phrase du milieu.

### Cohérence avec l’action

| Action | Exigé | Interdit |
| :--- | :--- | :--- |
| `REFUS_HORS_POLITIQUE` | Refus explicite et son motif | Acceptation, remboursement, geste commercial |
| `INFORMATION_DOUBLON` | Numéro de suivi exact, s’il est connu | Nouvel envoi |
| `DEMANDE_PRECISIONS` | Demande d’au moins un champ manquant ; avertissement s’il en reste | Prise en charge acquise |
| `ESCALADE_RECLAMATION` | Transmission à un responsable | Date de virement, compensation |
| `REPONSE_INFORMATION` | Aucun mot imposé | Prise en charge, mouvement de colis |
| `PROCEDURE_RETRACTATION` | Marche à suivre du retour | Remboursement acquis sans condition |
| `PRISE_EN_CHARGE_GARANTIE`, `PRISE_EN_CHARGE_LIVRAISON` | Prise en charge explicite | Refus, date de livraison promise |

Si `suggestion_logistique = false`, annoncer une expédition est bloquant, sauf l’envoi déjà effectué d’un doublon.

### Prévention des faux blocages

**Extraits internes.** Une suite de 5 mots de `notes_sav` ou `resolution` ne bloque que si elle est absente des textes autorisés : dossier filtré, segments publiables, constantes de politique, réponses types et ticket du client. « Prise en charge sous garantie » ou un nom de produit ne bloquent donc pas. Une courte liste d’expressions sensibles (« carte d’alimentation », « oubli interne », etc.) complète cette règle, sauf si le client les emploie. La règle des 8 mots du prompt exempte aussi les formules autorisées. Pour ce contrôle, le ticket sert seulement de comparaison : il n’autorise aucun identifiant ni montant nouveau.

**Négation.** Les interdits sont cherchés proposition par proposition. Une proposition niée (`ne … pas`, `ne … plus`, `aucun`, `sans`, `ni`, `impossible de`) ne déclenche pas l’interdit. Phrases à tester en B2, au minimum :

| Phrase | Action | Interdit déclenché |
| :--- | :--- | :---: |
| « Nous ne pouvons pas procéder au remboursement. » | `REFUS_HORS_POLITIQUE` | Non |
| « Aucun nouvel envoi n’est nécessaire. » | `INFORMATION_DOUBLON` | Non |
| « Nous ne pouvons pas accepter ce retour, mais nous vous remboursons. » | `REFUS_HORS_POLITIQUE` | Oui |
| « Nous ne manquerons pas de vous rembourser. » | `REFUS_HORS_POLITIQUE` | Oui |

**Ancrage.** Les valeurs sont normalisées avant comparaison :

| Valeur | Variantes équivalentes |
| :--- | :--- |
| Date | `2026-11-18`, `18/11/2026`, `18 novembre 2026`, `1er` pour le premier du mois ; `18 novembre` si une seule date admise correspond |
| Montant | `89 €`, `89,00 €`, `89.00 EUR`, `89 euros` |
| Durée | `24 mois` = `2 ans` = `deux ans` ; `14 jours` = `quatorze jours` |

- **Constantes de politique :** 14 jours et 24 mois sont toujours ancrés. « 5 jours ouvrés » n’est admis comme délai annoncé que pour une `PROCEDURE_RETRACTATION`, après réception conforme du retour. Ailleurs, une durée citée par le client peut être rappelée, jamais promise à nouveau.
- **Date d’expédition d’un remplacement :** elle ne figure que dans `resolution` et n’est pas transmise. Un brouillon qui la cite est bloqué.
- **Dates citées par le client :** admises, car le brouillon peut devoir y répondre.

**Limite assumée :** ces règles ne comprennent pas le sens d’une phrase. Une formulation inattendue peut passer ou être bloquée à tort, d’où la revue humaine et la réponse type de secours.

### Après une erreur

Un second et dernier appel reçoit la liste des erreurs. S’il échoue aussi, le brouillon est journalisé comme rejeté, et l’humain voit la réponse type. Rien n’est corrigé en silence.

---

## 4. Quand l’humain modifie la décision

- **Le brouillon est périmé** si la catégorie, l’action ou la suggestion logistique change. Modifier le mécontentement ou la justification ne le périme pas.
- **L’interface propose la réponse type de la nouvelle action**, sans appel au modèle. L’ancien brouillon reste consultable.
- **Le serveur refuse (`422`)** une approbation avec un brouillon périmé ou sans texte confirmé.
- **Exemple, `cas-11` reclassé en prise en charge :** la réponse type annonce un retour accepté « à titre exceptionnel ». L’avertissement existant demeure, et `controlerDecision()` garde la main sur la logistique.
- **Mesure :** la grille, section 5, fixe le statut de ces cas.

---

## 5. Schémas

- **`brouillons.jsonl` (nouveau) :** statut `accepte`, `rejete` ou `sans_objet` (classement sans suite, aucun appel), `execution_id` propre, `execution_id` de la décision, prompt, modèle, tokens, coût, erreurs et avertissements.
- **`validations.jsonl` :** champs **optionnels**, donc les anciens journaux restent lisibles :
  - `reponse` : `brouillon_execution_id`, `etat_brouillon` (`valide`, `perime`, `rejete` ou `sans_objet`), `origine` (`modele` ou `trame`) et `brouillon_modifie`. Les deux derniers sont absents si aucun texte n'est retenu : refus ou classement sans suite ;
  - `qualification_revue` : l’un des 4 statuts de la grille ;
  - `eliminatoires` : `fuite`, `invention` ou `engagement_non_autorise` (critères 1 à 3), liste vide si aucun ;
  - `cause_rejet` : `decision` ou `brouillon`, pour un rejet.
- **En mode revue**, la qualification, les éliminatoires et la cause d’un rejet sont obligatoires, sauf pour un brouillon `sans_objet` : hors des 29 attendus, il ne reçoit aucune qualification.
- **Cohérence imposée par Zod :** un texte modifié, une réponse type ou un éliminatoire déclaré est incompatible avec `VALIDE_SANS_CORRECTION`. Un brouillon `rejete` reste `REJETE`, même si une réponse type est approuvée.
- **Brouillon périmé gardé à l'identique :** admis seulement avec une confirmation explicite et le contrôle strict du modèle sur la nouvelle décision ; il compte en correction majeure.
- **Décision changée en classement sans suite :** aucune réponse écrite, correction majeure, et le cas reste au dénominateur.
- **`emails/cas-XX.json` :** ajout de `corps`, le texte final avec salutation et signature. Sans brouillon, la fiche reste identique à aujourd’hui.

---

## 6. Commandes

| Commande | Effet |
| :--- | :--- |
| `npm run rediger -- cas-NN\|tous\|guides [--mock\|--live] [--lot initial\|hors-echantillon]` | Rédige et journalise dans `output/revue/<lot>/` |
| `npm run revue -- --lot <lot> [--execution <uuid>] [--port <N>]` | Ouvre l’interface sur un passage de ce lot, sans réinitialisation ; écrit dans `output/revue/<lot>/<execution_id>/` |
| `npm run rapport-brouillons -- --lot <lot> [--execution <uuid>]` | Écrit `resultats/brouillons-v1.md` ou `resultats/brouillons-v1-hors-echantillon.md` ; refuse une revue incomplète, un passage mock ou un écrasement |
| `npm run decider -- cas-NN --approuver --avec-brouillon` | Affiche puis approuve le brouillon ; sans `--approuver` ni `--refuser`, l’affiche sans rien écrire ; sans l’option, comportement actuel |

**Passage relu par `revue` :** par défaut, le seul passage live complet du lot. Un passage mock, ou un choix entre plusieurs, exige `--execution`. Un passage partiel, rédigé pour d'autres décisions ou contenant `erreur_fournisseur` ou `plafond_cout` est toujours refusé. Chaque passage a son propre dossier de revue.

**Règles du rapport (B5a) :**
- **Mesure invalide :** le verdict est remplacé par cette mention, sur les deux lots, si le lot contient deux passages live complets sans incident, ou deux avec incident. Les passages partiels ou mock ne comptent pas, mais tous sont listés.
- **« Sans correction » revérifié :** la fiche `emails/cas-XX.json` est comparée au brouillon, `CRLF` ramené en `LF`. Un écart ou une fiche absente bloque le rapport.
- **Taux secondaire :** il retire les cas dont la catégorie, l'action ou la suggestion logistique a changé, et les rejets causés par la décision. Un changement du mécontentement ou de la justification seuls est signalé sans retirer le cas.
- **Ordre :** le rapport hors échantillon est refusé tant que le rapport initial n'existe pas.
- **Contenu public :** aucun texte de brouillon ni sortie brute. Un motif de refus est échappé, ou retenu s'il recopie 5 mots consécutifs du brouillon.

`output/revue/` est ignoré par Git. Ces trois nouvelles commandes n’écrivent ni dans `output/logs/`, ni dans `output/demo/`.

---

## 7. Interface

- **Emplacement :** bloc « Réponse proposée » en colonne 3, entre la proposition et « Votre décision ». Pas d’onglet : un texte caché ne doit pas pouvoir être approuvé.
- **Modification :** zone de texte dans le formulaire existant, avec le même contrôle en direct.
- **Mode revue :** statut et éliminatoires obligatoires. Le code impose « sans correction » si le texte est intact ; sinon le relecteur choisit mineure ou majeure. Chaque approbation ou refus est confirmé dans la page, car il est définitif.
- **Brouillon rejeté :** seuls le motif et les contrôles en cause sont affichés, jamais la sortie brute ni ses extraits.
- **Démo :** elle rejoue des brouillons figés dans `data/demo/brouillons-v1.jsonl`, ajoutés après la mesure. D’ici là, elle fonctionne sans brouillon.

---

## 8. Découpage en sous-étapes

Chaque sous-étape s’arrête pour validation, avec un seul commit. `npm run typecheck` et `npm test` doivent réussir à chaque fois.

| Étape | Contenu | Fait quand | Statut |
| :---: | :--- | :--- | :---: |
| **B1** | Ce plan, la grille, `CLAUDE.md`, `.gitignore`, protections de `.claude/` et `tests/guard.test.ts` | La grille est protégée en écriture et le test le prouve | Livré |
| **B2** | `src/redaction/{dossier,trame,controler}.ts`, `src/schemas/brouillon.ts` et tests | Les réponses types des 29 cas passent les contrôles ; chaque contrôle a un exemple bloqué et un exemple légitime accepté | Livré |
| **B3a** | `src/redaction/{prompt,mock,lots,rediger}.ts`, `prompts/brouillon-v1.md`, `src/agent/{journal,prompt}.ts`, `src/cli/rediger.ts`, `package.json` et tests | Le lot mock complet coûte 0 € ; `--live` est refusé hors des 6 cas guidés | Livré |
| **B3b** | `prompts/brouillon-v1.md`, protections de `.claude/`, `CLAUDE.md`, `src/redaction/{dossier,lots}.ts`, `src/cli/rediger.ts` et tests | Le prompt est réglé en live sur les 6 cas guidés, puis protégé en écriture ; le verrou `--live` est levé pour le lot initial | Livré |
| **B4a** | `src/schemas/journal.ts`, `src/agent/journal.ts`, `src/validation/dispatchSimule.ts`, `src/cli/decider.ts` et tests | Les tests existants passent sans changement ; un brouillon périmé est refusé | Livré |
| **B4b** | `src/demo/{etat,presenter,revue,serveur}.ts`, `src/demo/public/`, `src/cli/{demo,revue,serveurLocal}.ts`, `src/agent/journal.ts`, `src/redaction/trame.ts`, `src/validation/dispatchSimule.ts`, `package.json` et tests | `cas-11` reclassé est vérifié dans le navigateur ; l’interface n’atteint toujours pas `src/llm/` | Livré |
| **B5a** | `src/evaluation/{rapport,rapportBrouillons}.ts`, `src/cli/rapportBrouillons.ts`, `src/demo/revue.ts`, `package.json` et tests | Taux, intervalles et verdicts sont testés sur des journaux fictifs, décision amont modifiée comprise | Livré |
| **B5b** | `resultats/`, `data/demo/brouillons-v1.jsonl`, `README.md` et `docs/methode.md` | Les deux revues sont terminées et le verdict est publié | À faire |

**Protection du prompt :** `prompts/brouillon-v1.md` est gelé depuis la fin de B3b. `guard.mjs` et `settings.json` refusent toute écriture.

**Verrou `--live` :** levé pour tout le lot initial. Il reste actif sur le lot hors échantillon jusqu'à B5b.

**Coût live estimé :** environ 0,04 € par passage de 30 cas, le double si chaque cas demande deux appels.

---

## 9. Réglage du prompt (B3b)

Quatre passages live, le 2 janvier 2027, sur les 6 cas guidés seulement. Chaque passage a donné 6 brouillons acceptés au premier appel, sans erreur ni avertissement.

| Essai | Changement testé | Tokens (entrée + sortie) | Coût max | Approuvables sans correction |
| :---: | :--- | :---: | :---: | :---: |
| 1 | Prompt de B3a | 13 926 + 1 181 | 0,005595 € | 2/6 |
| 2 | Six ajustements : suite inconnue, retard nommé, excuse unique, délai inconnu, style, points à vérifier | 15 252 + 1 060 | 0,005848 € | 5/6 |
| 3 | Consignes `information` limitées par le prompt, plancher de 400 caractères supprimé | 15 450 + 836 | 0,005638 € | 4/6 |
| 4 | Consignes `information` filtrées par le code, prompt inchangé | 15 419 + 906 | 0,005713 € | 5/6 |

La dernière colonne est une lecture indicative faite par l'assistant pendant le réglage. Elle ne remplace pas la revue humaine prévue par la grille.

- **Arbitrage du filtre :** aux essais 2 et 3, `cas-01` mentionnait le Wi-Fi sans rapport avec la panne, même avec une règle explicite dans le prompt. `filtrer()` ne transmet donc plus ces consignes hors `REPONSE_INFORMATION`, ce qui suit la politique SAV, section 2. Contrepartie : une question de paramétrage jointe à une panne recevra l'aveu que l'information n'est pas disponible.
- **Transparence :** avant cet arbitrage, un script a compté les dossiers exposés parmi les 30 du lot initial, dont les 23 brouillons hors réglage. Il affichait l'action, les consignes reçues et la présence de quelques mots-clés, jamais le texte des tickets. Résultat : 6 brouillons sur 29 recevaient une consigne `information` sans réponse d'information à donner. Ce comptage a pesé dans le choix du filtre, mais pas dans le prompt, inchangé depuis.
- **Réserve sur `cas-05` :** l'essai 4 annonce l'envoi de la batterie manquante, alors que le prompt demande de ne pas choisir la solution. Le prompt n'a pas été corrigé, pour éviter un surajustement.
- **Variabilité :** entre les essais 3 et 4, `cas-05` a reçu les mêmes données et le même prompt, mais les deux textes diffèrent sur cet engagement.
- **Second appel :** jamais déclenché en live. La correction après erreur n'est vérifiée que par les tests.
