// Interface de la démo : elle affiche et transmet, le serveur contrôle et écrit.
// Tout texte est inséré avec textContent, jamais interprété comme du HTML.

const PAUSE_SAISIE_MS = 300;
const DELAI_REQUETE_MS = 10_000;
const LONGUEUR_MAX = 500;
const STATUTS = { en_attente: 'En attente', approuve: 'Approuvé', refuse: 'Rejeté' };
const CHAMPS = {
  categorie: 'Catégorie',
  niveau_mecontentement: 'Mécontentement',
  type_action: 'Action',
  suggestion_logistique: 'Suggestion logistique',
  justification: 'Justification',
};

const CHAMPS_MANQUANTS = {
  numero_commande: 'numéro de commande',
  reference_produit: 'référence produit',
  objet_demande: 'objet de la demande',
};
/** Code entre parenthèses, comme « (INFORMATION_DOUBLON) » ; un numéro de dossier n'en est pas un. */
const CODE = /(\([A-Z]+(?:_[A-Z]+)*\))/;

const parId = (id) => document.getElementById(id);
const formModification = parId('form-modification');

let etat = { dossiers: [], casGuides: [], journal: [] };
let filtre = 'guide';
let selection = null;
/** Une seule écriture à la fois : toutes les actions sont désactivées pendant ce temps. */
let occupe = false;
let erreurGlobale = null;
/** Saisies en cours par cas : { mode, decision, motif, controle }. */
const brouillons = new Map();
/** Dernier refus du serveur par cas : { titre, code, erreurs }. */
const refus = new Map();

// --- Outils d'affichage ---

function creer(balise, texte = '', classe = '') {
  const noeud = document.createElement(balise);
  noeud.textContent = texte;
  if (classe) noeud.className = classe;
  return noeud;
}

/** Comme creer(), avec les codes techniques en petit après leur libellé. */
function creerAvecCodes(balise, texte, classe = '') {
  const noeud = creer(balise, '', classe);
  noeud.append(...texte.split(CODE).map((partie) => (CODE.test(partie) ? creer('span', partie, 'code') : partie)));
  return noeud;
}

const remplirListe = (id, textes) => parId(id).replaceChildren(...textes.map((texte) => creerAvecCodes('li', texte)));

/** Paires libellé / valeur ; `ton` est une aide visuelle, le texte suffit à lui seul. */
function creerPaires(lignes) {
  return lignes.flatMap(({ libelle, valeur, ton = 'neutre', codes = false }) => [
    creer('dt', libelle),
    (codes ? creerAvecCodes : creer)('dd', valeur, ton),
  ]);
}

const dateFr = (iso) => iso.split('-').reverse().join('/');
const horodatageFr = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium' });

/** « Approuvé par … » ; sans nom si le journal n'en porte pas. */
function decrireValidation({ statut, decision_modifiee, validateur }) {
  const verdict = statut === 'APPROVED' ? STATUTS.approuve : STATUTS.refuse;
  return `${verdict}${decision_modifiee ? ' après modification' : ''}${validateur ? ` par ${validateur}` : ''}`;
}

/** Libellé français d'une valeur, repris des options du formulaire. */
function lireLibelle(champ, valeur) {
  if (typeof valeur === 'boolean') return valeur ? 'Oui' : 'Non';
  const options = [...(formModification.elements[champ].options ?? [])];
  return options.find(({ value }) => value === valeur)?.textContent ?? valeur;
}

const nommerChampManquant = (champ) => CHAMPS_MANQUANTS[champ] ?? champ.replaceAll('_', ' ');

/** Libellé suivi de son code pour les champs qui en ont un. */
function decrireValeur(champ, valeur) {
  const libelle = lireLibelle(champ, valeur);
  return champ !== 'categorie' && champ !== 'type_action' ? libelle : `${libelle} (${valeur})`;
}

/** Badge d'un champ classé : la couleur suit la valeur, le texte la dit toujours. */
function creerBadge(champ, valeur) {
  const cellule = creer('dd');
  cellule.append(creer('span', lireLibelle(champ, valeur), `badge ${champ}-${valeur}`));
  if (champ === 'categorie') cellule.append(' ', creer('span', valeur, 'code'));
  return cellule;
}

// --- Accès au serveur ---

/** Ne lève jamais : `statut` vaut 0 si aucune réponse exploitable n'est arrivée. */
async function appeler(chemin, corps, signal) {
  const delai = AbortSignal.timeout(DELAI_REQUETE_MS);
  const options = { signal: signal ? AbortSignal.any([signal, delai]) : delai };
  if (corps !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(corps);
  }
  try {
    const reponse = await fetch(chemin, options);
    const donnees = await reponse.json();
    if (reponse.ok) return { ok: true, statut: reponse.status, donnees };
    return { ok: false, statut: reponse.status, erreurs: donnees.erreurs ?? ['Réponse inattendue du serveur'] };
  } catch {
    return { ok: false, statut: 0, erreurs: ['Serveur de la démo injoignable : vérifier qu’il tourne dans le terminal'] };
  }
}

// --- État ---

const trouverDossier = (id) => etat.dossiers.find(({ ticket }) => ticket.id === id);

function dossiersFiltres() {
  return filtre === 'guide' ? etat.casGuides.map(trouverDossier).filter(Boolean) : etat.dossiers;
}

function appliquerEtat(nouveau) {
  etat = nouveau;
  erreurGlobale = null;
  for (const { ticket, statut } of etat.dossiers) {
    if (statut !== 'en_attente') brouillons.delete(ticket.id);
  }
  if (!trouverDossier(selection)) selection = dossiersFiltres()[0]?.ticket.id ?? null;
}

async function relireEtat() {
  const reponse = await appeler('/api/etat');
  if (reponse.ok) appliquerEtat(reponse.donnees);
  else erreurGlobale = { titre: 'État de la démo illisible', erreurs: reponse.erreurs };
}

/** Exécute une tâche en verrouillant l'interface ; le verrou est toujours rendu. */
async function verrouiller(tache) {
  if (occupe) return;
  occupe = true;
  rendre();
  try {
    await tache();
  } finally {
    occupe = false;
    rendre();
  }
}

// --- Contrôle d'une modification ---

let numeroControle = 0;
let minuterie;
let annulation = new AbortController();

/** Toute réponse encore attendue devient périmée, donc ignorée. */
function annulerControle() {
  numeroControle += 1;
  clearTimeout(minuterie);
  annulation.abort();
  annulation = new AbortController();
}

/** Seuls les champs réellement changés sont envoyés. */
function calculerModifications(id) {
  const initiale = trouverDossier(id).proposition.decision;
  const { decision } = brouillons.get(id);
  return Object.fromEntries(
    Object.keys(CHAMPS)
      .map((champ) => [champ, typeof decision[champ] === 'string' ? decision[champ].trim() : decision[champ]])
      .filter(([champ, valeur]) => valeur !== initiale[champ]),
  );
}

const estModifie = (id) => Object.keys(calculerModifications(id)).length > 0;

async function controler(id) {
  annulerControle();
  const numero = numeroControle;
  const brouillon = brouillons.get(id);
  brouillon.controle = { statut: 'en_cours' };
  rendreProposition();
  const corps = { modifications: calculerModifications(id) };
  const reponse = await appeler(`/api/cas/${id}/controler`, corps, annulation.signal);
  if (numero !== numeroControle) return;
  brouillon.controle = reponse.ok
    ? { statut: 'fait', ...reponse.donnees }
    : { statut: 'panne', erreurs: reponse.erreurs };
  rendreProposition();
}

/** Contrôle la saisie du cas affiché, après une courte pause. */
function planifierControle(pause = PAUSE_SAISIE_MS) {
  annulerControle();
  const id = selection;
  const brouillon = brouillons.get(id);
  if (brouillon?.mode !== 'modifier') return;
  brouillon.controle = estModifie(id) ? { statut: 'en_cours' } : null;
  if (brouillon.controle) minuterie = setTimeout(() => void controler(id), pause);
}

// --- Actions ---

const choisirDefilement = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** Amène le cas sélectionné dans la partie visible du ruban ; sans animation quand tout le ruban vient de changer. */
function montrerSelection(comportement = choisirDefilement()) {
  parId('file')
    .querySelector('[aria-current="true"]')
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: comportement });
}

function defilerRuban(sens) {
  const ruban = parId('file');
  ruban.scrollBy({ left: sens * ruban.clientWidth * 0.8, behavior: choisirDefilement() });
}

function choisirCas(id) {
  if (id === selection) return;
  refus.delete(selection);
  selection = id;
  planifierControle(0);
  rendre();
  for (const colonne of ['colonne-client', 'colonne-code', 'colonne-proposition']) parId(colonne).scrollTop = 0;
  montrerSelection();
}

function choisirFiltre(nouveau) {
  filtre = nouveau;
  const visibles = dossiersFiltres();
  if (visibles.length > 0 && !visibles.some(({ ticket }) => ticket.id === selection)) choisirCas(visibles[0].ticket.id);
  rendre();
  montrerSelection('instant');
}

function ouvrirFormulaire(mode, premierChamp) {
  const { decision } = trouverDossier(selection).proposition;
  refus.delete(selection);
  brouillons.set(selection, { mode, decision: { ...decision }, motif: '', controle: null });
  rendreProposition();
  const champ = parId(premierChamp);
  champ.focus({ preventScroll: true });
  // Le plus de champs possible au-dessus du bloc fixe : les écarts doivent rester visibles avec le verdict.
  champ.closest('fieldset').scrollIntoView({ block: 'start' });
}

function fermerFormulaire(retour) {
  annulerControle();
  brouillons.delete(selection);
  refus.delete(selection);
  rendreProposition();
  parId(retour).focus();
}

async function decider(action, corps) {
  const id = selection;
  const validateur = parId('validateur').value;
  await verrouiller(async () => {
    annulerControle();
    refus.delete(id);
    const reponse = await appeler(`/api/cas/${id}/${action}`, { ...corps, validateur });
    if (reponse.ok) {
      const { dossier, validation } = reponse.donnees;
      appliquerEtat({
        ...etat,
        dossiers: etat.dossiers.map((ancien) => (ancien.ticket.id === id ? dossier : ancien)),
        journal: [...etat.journal, validation],
      });
      return;
    }
    const { statut, erreurs } = reponse;
    const nom = action === 'approuver' ? 'Approbation' : 'Rejet';
    const titres = { 0: 'aucune réponse reçue', 409: 'impossible, cas déjà traité', 422: 'blocage par les contrôles' };
    const titre = `${nom} : ${titres[statut] ?? 'demande non acceptée'}`;
    refus.set(id, { titre, code: statut === 0 ? '' : `HTTP ${statut}`, erreurs });
    // Décision prise ailleurs ou réponse perdue : seul le serveur connaît l'état réel.
    if (statut === 409 || statut === 0) await relireEtat();
  });
  // Le bouton cliqué a pu disparaître : la lecture reprend en tête de colonne.
  parId('titre-proposition').focus({ preventScroll: true });
  parId(refus.has(id) ? 'erreurs-cas' : 'titre-proposition').scrollIntoView({ block: 'nearest' });
}

async function soumettreModification() {
  const id = selection;
  const brouillon = brouillons.get(id);
  if (occupe || !brouillon || !estModifie(id) || brouillon.controle?.statut === 'en_cours') return;
  if (brouillon.controle?.statut !== 'fait') {
    // Contrôle en panne : il est refait, et tout retour est montré avant d'approuver.
    await controler(id);
    const { controle } = brouillon;
    const sansRemarque = controle?.statut === 'fait' && controle.valide && controle.avertissements.length === 0;
    if (!sansRemarque || selection !== id || brouillons.get(id) !== brouillon) return;
  }
  // Même signalée comme bloquée, la demande part : c'est le serveur qui refuse.
  await decider('approuver', { modifications: calculerModifications(id) });
}

async function reinitialiser() {
  await verrouiller(async () => {
    annulerControle();
    const reponse = await appeler('/api/demo/reinitialiser', {});
    if (reponse.ok) {
      brouillons.clear();
      refus.clear();
      filtre = 'guide';
      selection = null;
      appliquerEtat(reponse.donnees);
      return;
    }
    if (reponse.statut === 0) await relireEtat();
    erreurGlobale = { titre: 'Réinitialisation non confirmée', erreurs: reponse.erreurs };
  });
  // Après un échec, la saisie conservée doit être contrôlée de nouveau.
  planifierControle(0);
  rendre();
  montrerSelection('instant');
}

// --- Rendu ---

function rendreGlobal() {
  parId('validateur').disabled = occupe;
  parId('reinitialiser').disabled = occupe || etat.dossiers.length === 0;
  parId('recharger').disabled = occupe;
  parId('erreur-globale').hidden = erreurGlobale === null;
  parId('erreur-globale-titre').textContent = erreurGlobale?.titre ?? '';
  remplirListe('erreur-globale-liste', erreurGlobale?.erreurs ?? []);

  const sources = new Set(
    etat.dossiers.map(({ proposition: { mode, prompt_version } }) => (mode === 'mock' ? 'mock' : prompt_version)),
  );
  parId('source').textContent = ['décisions', ...sources, 'figées'].join(' ');
}

/** Désactive la flèche qui ne mène plus nulle part. */
function actualiserFleches() {
  const ruban = parId('file');
  parId('ruban-precedent').disabled = ruban.scrollLeft <= 1;
  parId('ruban-suivant').disabled = ruban.scrollLeft >= ruban.scrollWidth - ruban.clientWidth - 1;
}

/** Montre les flèches seulement si les cas débordent ; la mesure se fait sans elles, car elles prennent de la place. */
function mesurerRuban() {
  const ruban = parId('file');
  const fleches = [parId('ruban-precedent'), parId('ruban-suivant')];
  const position = ruban.scrollLeft;
  for (const fleche of fleches) fleche.hidden = true;
  const deborde = ruban.scrollWidth > ruban.clientWidth + 1;
  for (const fleche of fleches) fleche.hidden = !deborde;
  // Écrire une position inchangée interromprait un défilement animé en cours.
  if (ruban.scrollLeft !== position) ruban.scrollLeft = position;
  actualiserFleches();
}

function rendreFile() {
  const visibles = dossiersFiltres();
  const compter = (voulu) => visibles.filter(({ statut }) => statut === voulu).length;
  const [attente, approuves, rejetes] = [compter('en_attente'), compter('approuve'), compter('refuse')];
  parId('compteurs').textContent =
    `${approuves + rejetes} / ${visibles.length} traités · ` +
    `approuvés : ${approuves} · rejetés : ${rejetes} · en attente : ${attente}`;
  for (const nom of ['guide', 'tous']) {
    const bouton = parId(nom === 'guide' ? 'filtre-guide' : 'filtre-tous');
    bouton.setAttribute('aria-pressed', String(filtre === nom));
    bouton.disabled = occupe;
  }

  const liste = parId('file');
  const avaitFocus = liste.contains(document.activeElement);
  const position = liste.scrollLeft;
  liste.classList.toggle('complet', filtre === 'tous');
  liste.replaceChildren(
    ...visibles.map(({ ticket, statut }) => {
      const bouton = creer('button');
      bouton.type = 'button';
      bouton.disabled = occupe;
      bouton.title = ticket.objet;
      bouton.setAttribute('aria-current', String(ticket.id === selection));
      bouton.append(
        creer('span', ticket.id, 'identifiant'),
        creer('span', STATUTS[statut], `statut ${statut}`),
        creer('span', ticket.objet, 'objet'),
      );
      bouton.addEventListener('click', () => choisirCas(ticket.id));
      const element = creer('li');
      element.append(bouton);
      return element;
    }),
  );
  liste.scrollLeft = position;
  mesurerRuban();
  if (avaitFocus) liste.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
}

function rendreDossier() {
  const dossier = trouverDossier(selection);
  parId('colonne-dossier').hidden = !dossier;
  if (!dossier) return;
  const { ticket, faits } = dossier;
  parId('titre-dossier').textContent = `Dossier ${ticket.id}`;
  parId('ticket-entetes').replaceChildren(
    ...creerPaires([
      { libelle: 'De', valeur: ticket.expediteur },
      { libelle: 'Date', valeur: `${dateFr(ticket.date)} à ${ticket.heure}` },
      { libelle: 'Objet', valeur: ticket.objet },
    ]),
  );
  parId('ticket-corps').textContent = ticket.corps;
  parId('faits').replaceChildren(
    ...faits.map(({ titre, sources, lignes }) => {
      const section = creer('section', '', 'section-faits');
      const entete = creer('h4', titre);
      entete.append(creer('span', ` · source : ${sources.join(', ')}`, 'discret'));
      const paires = creer('dl', '', 'faits');
      paires.append(...creerPaires(lignes));
      section.append(entete, paires);
      return section;
    }),
  );
}

/** Trace d'un cas traité : qui a changé quoi, et ce qui a été créé. */
function rendreDecisionPrise({ proposition, statut, validation, fiches }) {
  const lignes = [{ libelle: 'Le', valeur: horodatageFr(validation.horodatage) }];
  if (validation.motif !== undefined) lignes.push({ libelle: 'Motif', valeur: validation.motif });
  const finale = validation.decision_modifiee;
  if (finale) {
    for (const [champ, libelle] of Object.entries(CHAMPS)) {
      const avant = proposition.decision[champ];
      if (finale[champ] === avant) continue;
      lignes.push({
        libelle,
        valeur: `Proposé : ${decrireValeur(champ, avant)} → Retenu : ${decrireValeur(champ, finale[champ])}`,
        ton: 'alerte',
        codes: champ !== 'justification',
      });
    }
  }
  if (fiches.email) {
    lignes.push({ libelle: 'E-mail simulé', valeur: `${fiches.email.objet}, pour ${fiches.email.destinataire}` });
  }
  if (fiches.logistique) {
    const { articles, consignes } = fiches.logistique;
    const details = [...articles.map(({ reference, nom }) => `${reference} ${nom ?? ''}`.trim()), ...consignes];
    lignes.push({ libelle: 'Logistique simulée', valeur: details.join(' · ') });
  }
  if (validation.fichiers) lignes.push({ libelle: 'Fichiers', valeur: validation.fichiers.join(', ') });

  const paires = creer('dl', '', 'faits');
  paires.append(...creerPaires(lignes));
  parId('decision-prise').replaceChildren(
    creer('h3', decrireValidation(validation), `statut ${statut}`),
    paires,
    creer('p', 'Cas traité, en lecture seule.', 'discret'),
  );
}

/** N'écrit que si la valeur change, pour ne pas déplacer le curseur. */
function ecrireValeur(champ, valeur) {
  if (champ.type === 'checkbox') champ.checked = valeur;
  else if (champ.value !== valeur) champ.value = valeur;
}

function decrireControle(controle) {
  if (!controle) return 'Aucun champ modifié pour l’instant.';
  if (controle.statut === 'en_cours') return 'Contrôle en cours…';
  if (controle.statut === 'panne') return 'Contrôle impossible : cette saisie n’a pas été vérifiée.';
  return controle.valide ? 'Contrôle réussi : cette décision peut être approuvée.' : 'Contrôle terminé : décision bloquée.';
}

/** Rappelle la proposition sous chaque champ changé : elle est hors de vue quand le formulaire est ouvert. */
function rendreEcarts(id) {
  const initiale = trouverDossier(id).proposition.decision;
  const modifies = Object.keys(calculerModifications(id));
  for (const champ of Object.keys(CHAMPS)) {
    const rappel = parId(`propose-${champ}`);
    rappel.hidden = !modifies.includes(champ);
    rappel.textContent = rappel.hidden ? '' : `Proposé par l’agent : ${lireLibelle(champ, initiale[champ])}`;
  }
  const nombre = modifies.length;
  const noms = modifies.map((champ) => CHAMPS[champ]).join(', ');
  parId('champs-modifies').hidden = nombre === 0;
  const resume = nombre === 0 ? '' : `${nombre} champ${nombre > 1 ? 's modifiés' : ' modifié'} : ${noms}`;
  // Une zone role="status" réécrite à l'identique serait relue à chaque frappe.
  if (parId('champs-modifies').textContent !== resume) parId('champs-modifies').textContent = resume;
  const sensChange = modifies.includes('categorie') || modifies.includes('type_action');
  parId('rappel-justification').hidden = !sensChange || modifies.includes('justification');
}

/** Le verdict, fixé en bas, grandit avec les messages : il ne doit pas recouvrir le champ en cours ni son écart. */
function degagerChampActif() {
  const champ = document.activeElement;
  if (!formModification.contains(champ) || !champ.name) return;
  const rappel = parId(`propose-${champ.name}`);
  // Justification : la zone de saisie prime sur le rappel, qui peut être long.
  const repere = rappel.hidden || champ.name === 'justification' ? champ : rappel;
  const cache = repere.getBoundingClientRect().bottom + 8 - parId('verdict').getBoundingClientRect().top;
  if (cache > 0) parId('colonne-proposition').scrollTop += cache;
}

function rendreModification(brouillon, bloquee) {
  rendreEcarts(selection);
  for (const champ of Object.keys(CHAMPS)) ecrireValeur(formModification.elements[champ], brouillon.decision[champ]);
  parId('champs-modification').disabled = occupe;
  parId('compteur-justification').textContent = `${brouillon.decision.justification.length} / ${LONGUEUR_MAX} caractères`;

  const { controle } = brouillon;
  const avertissements = controle?.avertissements ?? [];
  // Un refus du serveur est déjà affiché plus haut : inutile de répéter les mêmes motifs.
  const erreurs = bloquee ? [] : (controle?.erreurs ?? []);
  const enPanne = controle?.statut === 'panne';
  parId('controle-etat').textContent = decrireControle(controle);
  parId('controle-avertissements').hidden = avertissements.length === 0;
  remplirListe('controle-avertissements-liste', avertissements);
  parId('controle-erreurs').hidden = erreurs.length === 0;
  parId('controle-erreurs-titre').textContent = enPanne ? 'Contrôle impossible' : 'Blocage par les contrôles du code';
  remplirListe('controle-erreurs-liste', erreurs);
  parId('reessayer-controle').hidden = !enPanne;
  parId('reessayer-controle').disabled = occupe;
  parId('soumettre-modification').disabled = occupe || !controle || controle.statut === 'en_cours';
  parId('annuler-modification').disabled = occupe;
  degagerChampActif();
}

function rendreRejet({ motif }) {
  ecrireValeur(parId('champ-motif'), motif);
  parId('champs-rejet').disabled = occupe;
  parId('compteur-motif').textContent = `${motif.length} / ${LONGUEUR_MAX} caractères`;
  parId('soumettre-rejet').disabled = occupe || motif.trim() === '';
  parId('annuler-rejet').disabled = occupe;
}

function rendreProposition() {
  const dossier = trouverDossier(selection);
  parId('colonne-proposition').hidden = !dossier;
  if (!dossier) return;
  const { proposition, statut } = dossier;
  const { decision } = proposition;
  parId('action-proposee').textContent = lireLibelle('type_action', decision.type_action);
  parId('action-proposee-code').textContent = decision.type_action;
  parId('proposition').replaceChildren(
    ...['categorie', 'niveau_mecontentement', 'suggestion_logistique'].flatMap((champ) => [
      creer('dt', CHAMPS[champ]),
      creerBadge(champ, decision[champ]),
    ]),
    ...creerPaires([
      { libelle: CHAMPS.justification, valeur: decision.justification },
      {
        libelle: 'Infos manquantes',
        valeur: decision.infos_manquantes ? `Oui : ${decision.champs_manquants.map(nommerChampManquant).join(', ')}` : 'Non',
      },
    ]),
  );
  parId('proposition-origine').textContent =
    `Décision enregistrée le ${horodatageFr(proposition.debut)} · prompt ${proposition.prompt_version} · ` +
    `modèle ${proposition.modele}`;

  const dernierRefus = refus.get(selection);
  parId('erreurs-cas').hidden = !dernierRefus;
  parId('erreurs-cas-titre').replaceChildren(
    dernierRefus?.titre ?? '',
    ' ',
    creer('span', dernierRefus?.code ?? '', 'code'),
  );
  remplirListe('erreurs-cas-liste', dernierRefus?.erreurs ?? []);

  const traite = statut !== 'en_attente';
  parId('decision').hidden = traite;
  parId('decision-prise').hidden = !traite;
  if (traite) {
    rendreDecisionPrise(dossier);
    return;
  }
  const brouillon = brouillons.get(selection);
  parId('actions').hidden = Boolean(brouillon);
  for (const id of ['approuver', 'ouvrir-modification', 'ouvrir-rejet']) parId(id).disabled = occupe;
  formModification.hidden = brouillon?.mode !== 'modifier';
  parId('form-rejet').hidden = brouillon?.mode !== 'rejeter';
  if (brouillon?.mode === 'modifier') rendreModification(brouillon, Boolean(dernierRefus));
  if (brouillon?.mode === 'rejeter') rendreRejet(brouillon);
}

function rendreJournal() {
  parId('journal-vide').hidden = etat.journal.length > 0;
  parId('journal').replaceChildren(
    ...etat.journal.toReversed().map((validation) => {
      const approuve = validation.statut === 'APPROVED';
      const detail = approuve ? `Fiches simulées : ${validation.fichiers.join(', ')}` : `Motif : ${validation.motif ?? 'non précisé'}`;
      const element = creer('li');
      element.append(
        creer('span', horodatageFr(validation.horodatage), 'discret'),
        creer('strong', validation.cas_id),
        creer('span', decrireValidation(validation), `statut ${approuve ? 'approuve' : 'refuse'}`),
        creer('span', detail),
      );
      return element;
    }),
  );
}

function rendre() {
  rendreGlobal();
  rendreFile();
  rendreDossier();
  rendreProposition();
  rendreJournal();
}

// --- Évènements ---

parId('filtre-guide').addEventListener('click', () => choisirFiltre('guide'));
parId('filtre-tous').addEventListener('click', () => choisirFiltre('tous'));
parId('ruban-precedent').addEventListener('click', () => defilerRuban(-1));
parId('ruban-suivant').addEventListener('click', () => defilerRuban(1));
parId('file').addEventListener('scroll', actualiserFleches, { passive: true });
new ResizeObserver(mesurerRuban).observe(parId('file'));
parId('recharger').addEventListener('click', () => void verrouiller(relireEtat));

parId('approuver').addEventListener('click', () => void decider('approuver', {}));
parId('ouvrir-modification').addEventListener('click', () => ouvrirFormulaire('modifier', 'champ-categorie'));
parId('ouvrir-rejet').addEventListener('click', () => ouvrirFormulaire('rejeter', 'champ-motif'));
parId('annuler-modification').addEventListener('click', () => fermerFormulaire('ouvrir-modification'));
parId('annuler-rejet').addEventListener('click', () => fermerFormulaire('ouvrir-rejet'));
parId('reessayer-controle').addEventListener('click', () => void controler(selection));

formModification.addEventListener('input', ({ target }) => {
  const { decision } = brouillons.get(selection);
  decision[target.name] = target.type === 'checkbox' ? target.checked : target.value;
  refus.delete(selection);
  planifierControle();
  rendreProposition();
});
formModification.addEventListener('submit', (evenement) => {
  evenement.preventDefault();
  void soumettreModification();
});

parId('champ-motif').addEventListener('input', ({ target }) => {
  brouillons.get(selection).motif = target.value;
  refus.delete(selection);
  rendreProposition();
});
parId('form-rejet').addEventListener('submit', (evenement) => {
  evenement.preventDefault();
  const { motif } = brouillons.get(selection);
  if (motif.trim() !== '') void decider('rejeter', { motif });
});

const confirmation = parId('confirmation');
parId('reinitialiser').addEventListener('click', () => {
  // Échap ferme sans changer returnValue : une ancienne confirmation ne doit pas resservir.
  confirmation.returnValue = '';
  confirmation.showModal();
});
confirmation.addEventListener('close', () => {
  if (confirmation.returnValue === 'confirmer') void reinitialiser();
});

void verrouiller(relireEtat);
