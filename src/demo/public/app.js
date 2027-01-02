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

let etat = { dossiers: [], casGuides: [], journal: [], revue: null };
let filtre = 'guide';
let selection = null;
/** Une seule écriture à la fois : toutes les actions sont désactivées pendant ce temps. */
let occupe = false;
let erreurGlobale = null;
/**
 * Saisies en cours par cas : { mode, decision, motif, controle, texte, revue, confirmation }.
 * `mode` : modifier, rejeter ou approuver (approbation directe, en attente de confirmation).
 */
const saisies = new Map();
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
  // La démo guidée n'a pas de sens en revue : tous les cas du lot sont à relire.
  if (etat.revue) filtre = 'tous';
  for (const { ticket, statut } of etat.dossiers) {
    if (statut !== 'en_attente') saisies.delete(ticket.id);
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
  const { decision } = saisies.get(id);
  return Object.fromEntries(
    Object.keys(CHAMPS)
      .map((champ) => [champ, typeof decision[champ] === 'string' ? decision[champ].trim() : decision[champ]])
      .filter(([champ, valeur]) => valeur !== initiale[champ]),
  );
}

/** Brouillon du modèle pour ce cas ; `null` sans passage de rédaction. */
const lireBrouillon = (id) => trouverDossier(id).brouillon;

const sansReponse = (decision) => decision.type_action === 'CLASSEMENT_SANS_SUITE';

/** Texte de départ : celui du modèle, sinon la réponse type. */
function creerTexte(brouillon) {
  if (!brouillon) return null;
  const { corps, trame } = brouillon;
  const depart = corps === null ? { origine: 'trame', corps: trame ?? '' } : { origine: 'modele', corps };
  return {
    ...depart,
    trame,
    etat: brouillon.statut === 'accepte' ? 'valide' : brouillon.statut,
    /** Texte demandé explicitement : modele, trame ou aucun. */
    choix: null,
    /** Vrai dès que le validateur a écrit dans la zone de texte. */
    touche: false,
    confirme: false,
  };
}

/** Après un contrôle : suit la réponse type de la décision, sans jamais écraser une saisie humaine. Vrai si le texte change. */
function ajusterTexte(id) {
  const saisie = saisies.get(id);
  const { texte, controle } = saisie;
  if (!texte || !controle?.reponse) return false;
  saisie.qualifications = controle.reponse.qualifications;
  const { corps: duModele } = lireBrouillon(id);
  const { etat: etatTexte, trame } = controle.reponse;
  Object.assign(texte, { etat: etatTexte, trame });
  if (texte.touche || trame === null) return false;
  const veutModele = duModele !== null && (texte.choix === 'modele' || (texte.choix === null && etatTexte === 'valide'));
  const voulu = veutModele ? { origine: 'modele', corps: duModele } : { origine: 'trame', corps: trame };
  if (voulu.corps === texte.corps) return false;
  Object.assign(texte, voulu);
  return true;
}

/** Ce qui part au serveur ; rien si aucune réponse n'est attendue. */
function calculerTexte(id) {
  const { texte, decision } = saisies.get(id);
  if (!texte || sansReponse(decision) || (texte.corps === '' && !texte.touche)) return {};
  const { origine, corps, confirme } = texte;
  return { texte: { origine, corps, ...(confirme ? { confirme } : {}) } };
}

/** Vrai si la saisie diffère de la proposition ; un brouillon inutilisable appelle toujours un autre texte. */
function estModifie(id) {
  if (Object.keys(calculerModifications(id)).length > 0) return true;
  const { texte } = calculerTexte(id);
  return texte !== undefined && texte.corps !== lireBrouillon(id).corps;
}

/** Statuts admis par le serveur pour cette saisie ; `null` tant que le contrôle ne les a pas donnés. */
function lireQualifications(id) {
  const saisie = saisies.get(id);
  const { statut } = lireBrouillon(id);
  if (statut === 'sans_objet') return [];
  if (saisie.mode === 'rejeter' || statut === 'rejete') return ['REJETE'];
  if (saisie.mode === 'approuver') return ['VALIDE_SANS_CORRECTION'];
  const admises = estModifie(id) ? saisie.qualifications : null;
  // Grille, section 4 : un critère éliminatoire exclut la correction mineure.
  if (admises === null || saisie.revue.eliminatoires.length === 0) return admises;
  return admises.filter((statutRevue) => statutRevue !== 'VALIDE_AVEC_CORRECTION_MINEURE');
}

function lireQualification(id) {
  const admises = lireQualifications(id) ?? [];
  const { qualification } = saisies.get(id).revue;
  if (admises.length === 1) return admises[0];
  return admises.includes(qualification) ? qualification : null;
}

/** Vrai si tous les champs de revue attendus sont remplis ; toujours vrai en démo. */
function revueComplete(id) {
  if (!etat.revue || lireBrouillon(id).statut === 'sans_objet') return true;
  const saisie = saisies.get(id);
  return lireQualification(id) !== null && (saisie.mode !== 'rejeter' || saisie.revue.cause !== null);
}

/** Champs de revue à envoyer ; aucun en démo ni pour un brouillon sans objet. */
function calculerRevue(id) {
  if (!etat.revue || lireBrouillon(id).statut === 'sans_objet') return {};
  const { mode, revue } = saisies.get(id);
  return {
    qualification_revue: lireQualification(id),
    eliminatoires: revue.eliminatoires,
    ...(mode === 'rejeter' ? { cause_rejet: revue.cause } : {}),
  };
}

async function controler(id) {
  annulerControle();
  const numero = numeroControle;
  const saisie = saisies.get(id);
  saisie.controle = { statut: 'en_cours' };
  rendreProposition();
  const corps = { modifications: calculerModifications(id), ...calculerTexte(id) };
  const reponse = await appeler(`/api/cas/${id}/controler`, corps, annulation.signal);
  if (numero !== numeroControle) return;
  saisie.controle = reponse.ok
    ? { statut: 'fait', ...reponse.donnees }
    : { statut: 'panne', erreurs: reponse.erreurs };
  // Le verdict reçu portait sur l'ancien texte : le nouveau est contrôlé à son tour.
  if (ajusterTexte(id) && estModifie(id)) {
    await controler(id);
    return;
  }
  if (!estModifie(id)) saisie.controle = null;
  rendreProposition();
}

/** Contrôle la saisie du cas affiché, après une courte pause. */
function planifierControle(pause = PAUSE_SAISIE_MS) {
  annulerControle();
  const id = selection;
  const saisie = saisies.get(id);
  if (saisie?.mode !== 'modifier' || saisie.confirmation) return;
  // Une décision remise à l'initiale rend aussi le texte du modèle, s'il n'a pas été retouché.
  const aControler = estModifie(id);
  saisie.controle = aControler ? { statut: 'en_cours' } : null;
  if (aControler) minuterie = setTimeout(() => void controler(id), pause);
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

const creerSaisie = (mode, decision) => ({
  mode,
  decision: { ...decision },
  motif: '',
  controle: null,
  texte: creerTexte(lireBrouillon(selection)),
  /** Derniers statuts admis reçus du serveur. */
  qualifications: null,
  revue: { qualification: null, eliminatoires: [], cause: null },
  confirmation: null,
});

function ouvrirFormulaire(mode, premierChamp) {
  const { decision } = trouverDossier(selection).proposition;
  refus.delete(selection);
  saisies.set(selection, creerSaisie(mode, decision));
  planifierControle(0);
  rendreProposition();
  const champ = parId(premierChamp);
  champ.focus({ preventScroll: true });
  // Le plus de champs possible au-dessus du bloc fixe : les écarts doivent rester visibles avec le verdict.
  (champ.closest('fieldset') ?? champ).scrollIntoView({ block: 'start' });
}

function fermerFormulaire(retour) {
  annulerControle();
  saisies.delete(selection);
  refus.delete(selection);
  rendreProposition();
  parId(retour).focus();
}

/** En revue, montre ce qui va être journalisé et attend « Confirmer » ; en démo, envoie aussitôt. */
async function proposerDecision(action, corps) {
  if (!etat.revue) {
    await decider(action, corps);
    return;
  }
  annulerControle();
  saisies.get(selection).confirmation = { action, corps: { ...corps, ...calculerRevue(selection) } };
  rendreProposition();
  const encart = parId('confirmation-revue');
  encart.focus({ preventScroll: true });
  encart.scrollIntoView({ block: 'nearest' });
}

/** Approbation directe de la proposition, sans passer par le formulaire. */
function approuverTelQuel() {
  if (etat.revue) {
    refus.delete(selection);
    saisies.set(selection, creerSaisie('approuver', trouverDossier(selection).proposition.decision));
  }
  void proposerDecision('approuver', {});
}

/** Revient à la saisie, intacte, ou aux boutons après une approbation directe. */
function annulerConfirmation(id) {
  const saisie = saisies.get(id);
  if (saisie?.mode === 'approuver') saisies.delete(id);
  else if (saisie) saisie.confirmation = null;
}

async function confirmerDecision() {
  const { action, corps } = saisies.get(selection).confirmation;
  await decider(action, corps);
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
    annulerConfirmation(id);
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
  const saisie = saisies.get(id);
  if (occupe || !saisie || !estModifie(id) || !revueComplete(id) || saisie.controle?.statut === 'en_cours') return;
  if (saisie.controle?.statut !== 'fait') {
    // Contrôle en panne : il est refait, et tout retour est montré avant d'approuver.
    await controler(id);
    const { controle } = saisie;
    const sansRemarque = controle?.statut === 'fait' && controle.valide && controle.avertissements.length === 0 &&
      !controle.reponse?.avertissements.length;
    if (!sansRemarque || selection !== id || saisies.get(id) !== saisie) return;
  }
  // Même signalée comme bloquée, la demande part : c'est le serveur qui refuse.
  await proposerDecision('approuver', { modifications: calculerModifications(id), ...calculerTexte(id) });
}

async function reinitialiser() {
  await verrouiller(async () => {
    annulerControle();
    const reponse = await appeler('/api/demo/reinitialiser', {});
    if (reponse.ok) {
      saisies.clear();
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

const decrireRevue = ({ lot, execution_id, mode }) =>
  `Mode revue · lot ${lot} · passage ${execution_id} · ${mode}${mode === 'mock' ? ' : essai, hors mesure' : ''}`;

/** Brouillons attendus par la grille : tous, sauf les classements sans suite. */
function compterQualifies() {
  const attendus = etat.dossiers.filter(({ brouillon }) => brouillon.statut !== 'sans_objet');
  return `${attendus.filter(({ validation }) => validation?.qualification_revue).length} / ${attendus.length}`;
}

function rendreGlobal() {
  parId('validateur').disabled = occupe;
  const { revue } = etat;
  parId('nom-mode').textContent = revue ? 'Revue locale' : 'Démo locale';
  parId('bandeau-revue').hidden = !revue;
  parId('bandeau-revue').textContent = revue ? decrireRevue(revue) : '';
  parId('bandeau-revue').classList.toggle('essai', revue?.mode === 'mock');
  parId('reinitialiser').hidden = Boolean(revue);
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
    `approuvés : ${approuves} · rejetés : ${rejetes} · en attente : ${attente}` +
    (etat.revue ? ` · brouillons qualifiés : ${compterQualifies()}` : '');
  parId('filtre-guide').hidden = Boolean(etat.revue);
  parId('filtre-tous').textContent = `Tous les cas (${etat.dossiers.length})`;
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

const lireChoix = (nom) => [...document.querySelectorAll(`#revue input[name="${nom}"]`)];
/** Libellé d'un choix de revue, repris du HTML. */
const nommerChoix = (nom, valeur) =>
  lireChoix(nom).find(({ value }) => value === valeur)?.parentElement.textContent.trim() ?? valeur;

/** Lignes de revue, pour la confirmation comme pour un cas traité. */
function decrireQualification({ qualification_revue: qualification, eliminatoires, cause_rejet: cause }) {
  const lignes = [];
  if (qualification) {
    lignes.push(
      { libelle: 'Qualification', valeur: `${nommerChoix('qualification_revue', qualification)} (${qualification})`, codes: true },
      {
        libelle: 'Éliminatoires',
        valeur: eliminatoires.map((critere) => nommerChoix('eliminatoires', critere)).join(', ') || 'Aucun',
        ton: eliminatoires.length > 0 ? 'alerte' : 'neutre',
      },
    );
  }
  if (cause) lignes.push({ libelle: 'Cause du rejet', valeur: nommerChoix('cause_rejet', cause) });
  return lignes;
}

/** Trace d'un cas traité : qui a changé quoi, et ce qui a été créé. */
function rendreDecisionPrise({ proposition, statut, validation, fiches }) {
  const lignes = [{ libelle: 'Le', valeur: horodatageFr(validation.horodatage) }];
  if (validation.motif !== undefined) lignes.push({ libelle: 'Motif', valeur: validation.motif });
  lignes.push(...decrireQualification(validation));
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
  const envoye = fiches.email?.corps;
  parId('decision-prise').replaceChildren(
    creer('h3', decrireValidation(validation), `statut ${statut}`),
    paires,
    ...(envoye ? [creer('h4', 'Texte approuvé'), creer('p', envoye, 'texte-reponse lettre')] : []),
    creer('p', 'Cas traité, en lecture seule.', 'discret'),
  );
}

/** N'écrit que si la valeur change, pour ne pas déplacer le curseur. */
function ecrireValeur(champ, valeur) {
  if (champ.type === 'checkbox') champ.checked = valeur;
  else if (champ.value !== valeur) champ.value = valeur;
}

function decrireControle(controle) {
  if (!controle) return 'Aucune modification pour l’instant.';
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
  const { texte } = calculerTexte(id);
  const texteChange = texte !== undefined && texte.corps !== lireBrouillon(id).corps;
  const libelles = [...modifies.map((champ) => CHAMPS[champ]), ...(texteChange ? ['Texte de la réponse'] : [])];
  const nombre = libelles.length;
  const noms = libelles.join(', ');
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

function rendreModification(saisie, bloquee) {
  rendreEcarts(selection);
  for (const champ of Object.keys(CHAMPS)) ecrireValeur(formModification.elements[champ], saisie.decision[champ]);
  parId('champs-modification').disabled = occupe;
  parId('compteur-justification').textContent = `${saisie.decision.justification.length} / ${LONGUEUR_MAX} caractères`;

  const { controle } = saisie;
  const avertissements = controle?.avertissements ?? [];
  const erreursControle = [...(controle?.erreurs ?? []), ...(controle?.reponse?.erreurs ?? [])];
  // Un refus du serveur est déjà affiché plus haut : inutile de répéter les mêmes motifs.
  const erreurs = bloquee ? [] : erreursControle;
  const enPanne = controle?.statut === 'panne';
  parId('controle-etat').textContent = decrireControle(controle);
  parId('controle-avertissements').hidden = avertissements.length === 0;
  remplirListe('controle-avertissements-liste', avertissements);
  parId('controle-erreurs').hidden = erreurs.length === 0;
  parId('controle-erreurs-titre').textContent = enPanne ? 'Contrôle impossible' : 'Blocage par les contrôles du code';
  remplirListe('controle-erreurs-liste', erreurs);
  parId('reessayer-controle').hidden = !enPanne;
  parId('reessayer-controle').disabled = occupe;
  parId('soumettre-modification').disabled =
    occupe || !controle || controle.statut === 'en_cours' || !revueComplete(selection);
  parId('annuler-modification').disabled = occupe;
  degagerChampActif();
}

function rendreRejet({ motif }) {
  ecrireValeur(parId('champ-motif'), motif);
  parId('champs-rejet').disabled = occupe;
  parId('compteur-motif').textContent = `${motif.length} / ${LONGUEUR_MAX} caractères`;
  parId('soumettre-rejet').disabled = occupe || motif.trim() === '' || !revueComplete(selection);
  parId('annuler-rejet').disabled = occupe;
}

const ETATS_REPONSE = {
  valide: '',
  perime: 'Brouillon périmé : la décision a changé. ',
  rejete: 'Brouillon du modèle inutilisable. ',
  sans_objet: 'Aucun brouillon rédigé pour cette nouvelle action. ',
};

/** D'où vient le texte affiché, et pourquoi. */
function decrireReponse({ brouillon, statut }, texte, sansTexte) {
  if (sansTexte) return 'Aucune réponse n’est envoyée pour un classement sans suite.';
  const { rejet, corps } = brouillon;
  const details = rejet ? `${rejet.motif}${rejet.controles.length > 0 ? ` : ${rejet.controles.join(', ')}` : ''}. ` : '';
  if (statut !== 'en_attente' && !rejet) return 'Brouillon initial du modèle.';
  let origine = 'Texte modifié par le validateur.';
  if (texte.corps === corps) origine = 'Texte rédigé par le modèle, à relire avant d’approuver.';
  else if (texte.corps === texte.trame) origine = 'Réponse type affichée, à relire avant d’approuver.';
  return `${ETATS_REPONSE[texte.etat]}${details}${origine}`;
}

/** Réponse au client : toujours visible, et modifiable sur place dans le formulaire ouvert. */
function rendreReponse(dossier, saisie) {
  const { brouillon, proposition, statut } = dossier;
  parId('reponse').hidden = !brouillon;
  if (!brouillon) return;
  const enAttente = statut === 'en_attente';
  const edition = saisie?.mode === 'modifier' && !saisie.confirmation;
  const texte = saisie?.texte ?? creerTexte(brouillon);
  const sansTexte = sansReponse(saisie?.decision ?? proposition.decision);
  const perime = !sansTexte && texte.etat === 'perime';
  const duModele = brouillon.corps;

  const resume = decrireReponse(dossier, texte, sansTexte);
  if (parId('reponse-etat').textContent !== resume) parId('reponse-etat').textContent = resume;
  parId('reponse-etat').className = perime || (brouillon.rejet && !sansTexte) ? 'rappel' : 'discret';

  const { destinataire, objet, salutation, signature } = brouillon.entete;
  parId('reponse-entetes').hidden = sansTexte;
  parId('reponse-entetes').replaceChildren(
    ...creerPaires([
      { libelle: 'À', valeur: destinataire },
      { libelle: 'Objet', valeur: objet },
    ]),
  );
  parId('reponse-lettre').hidden = sansTexte;
  parId('reponse-salutation').textContent = salutation;
  parId('reponse-signature').textContent = signature;
  parId('reponse-corps').hidden = edition;
  parId('reponse-corps').textContent = texte.corps;
  parId('champ-corps').hidden = !edition;
  parId('champ-corps').disabled = occupe || sansTexte;
  ecrireValeur(parId('champ-corps'), texte.corps);
  parId('compteur-corps').hidden = !edition || sansTexte;
  parId('compteur-corps').textContent = `${texte.corps.length} caractères, entre 80 et 2 000`;

  const identique = texte.corps === duModele;
  parId('ligne-confirmer-perime').hidden = !(edition && perime && identique);
  parId('confirmer-perime').checked = texte.confirme;
  parId('confirmer-perime').disabled = occupe;
  parId('modifier-texte').hidden = !enAttente || Boolean(saisie) || sansTexte;
  parId('modifier-texte').disabled = occupe;
  parId('utiliser-trame').hidden = !edition || sansTexte || texte.trame === null || texte.corps === texte.trame;
  parId('utiliser-trame').disabled = occupe;
  parId('reprendre-modele').hidden = !edition || sansTexte || duModele === null || identique;
  parId('reprendre-modele').disabled = occupe;

  // Consultable dès que le texte affiché n'est plus celui du modèle.
  parId('texte-initial').hidden = duModele === null || (identique && !sansTexte);
  parId('texte-initial-corps').textContent = duModele ?? '';
  parId('reponse-points').hidden = brouillon.points_a_verifier.length === 0;
  remplirListe('reponse-points-liste', brouillon.points_a_verifier);
  const avertissements = saisie?.controle?.reponse?.avertissements ?? (identique ? brouillon.avertissements : []);
  parId('reponse-avertissements').hidden = avertissements.length === 0 || sansTexte;
  remplirListe('reponse-avertissements-liste', avertissements);
}

/** Qualification du brouillon ; masquée en démo et pour un brouillon sans objet. */
function rendreRevue(dossier, saisie) {
  const visible = Boolean(
    etat.revue && saisie && !saisie.confirmation && saisie.mode !== 'approuver' && dossier.brouillon.statut !== 'sans_objet',
  );
  parId('revue').hidden = !visible;
  if (!visible) return;
  const { revue, mode } = saisie;
  const admises = lireQualifications(selection);
  const choisie = lireQualification(selection);
  const auChoix = admises !== null && admises.length > 1;
  parId('revue').disabled = occupe;
  let consigne = 'Qualification à choisir (obligatoire) ; en cas de doute, correction majeure.';
  if (admises === null) consigne = 'Qualification disponible après le contrôle d’une modification.';
  else if (!auChoix) consigne = `Qualification imposée : ${nommerChoix('qualification_revue', choisie)} (${choisie})`;
  parId('revue-consigne').replaceChildren(creerAvecCodes('span', consigne));
  parId('revue-qualifications').hidden = !auChoix;
  for (const choix of lireChoix('qualification_revue')) {
    choix.parentElement.hidden = !admises?.includes(choix.value);
    choix.checked = choix.value === choisie;
  }
  // Un brouillon bloqué avant la revue n'en déclenche aucun (grille, section 2).
  parId('revue-eliminatoires').hidden = dossier.brouillon.statut === 'rejete';
  for (const choix of lireChoix('eliminatoires')) choix.checked = revue.eliminatoires.includes(choix.value);
  parId('revue-cause').hidden = mode !== 'rejeter';
  for (const choix of lireChoix('cause_rejet')) choix.checked = choix.value === revue.cause;
}

/** Résumé du texte retenu, pour la confirmation. */
function decrireTexteRetenu(id, { brouillon }) {
  const { texte, decision } = saisies.get(id);
  if (sansReponse(decision)) return 'Aucune réponse envoyée';
  if (texte.corps === brouillon.corps) return 'Texte du modèle, inchangé';
  return texte.corps === texte.trame ? 'Réponse type' : 'Texte modifié par le validateur';
}

function rendreConfirmation(dossier, saisie) {
  const confirmation = saisie?.confirmation;
  parId('confirmation-revue').hidden = !confirmation;
  if (!confirmation) return;
  const { action, corps } = confirmation;
  const approbation = action === 'approuver';
  parId('confirmation-revue-titre').textContent = `${approbation ? 'Approuver' : 'Rejeter'} ${dossier.ticket.id} ?`;
  parId('confirmation-revue-rappel').replaceChildren(
    ...creerPaires([
      {
        libelle: approbation ? 'Décision retenue' : 'Décision rejetée',
        valeur: decrireValeur('type_action', saisie.decision.type_action),
        codes: true,
      },
      ...(approbation
        ? [{ libelle: 'Réponse', valeur: decrireTexteRetenu(selection, dossier) }]
        : [{ libelle: 'Motif', valeur: corps.motif }]),
      ...decrireQualification(corps),
    ]),
  );
  parId('confirmer-revue').className = approbation ? 'principal' : 'danger';
  parId('confirmer-revue').disabled = occupe;
  parId('annuler-revue').disabled = occupe;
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

  const saisie = saisies.get(selection);
  rendreReponse(dossier, saisie);
  const traite = statut !== 'en_attente';
  parId('decision').hidden = traite;
  parId('decision-prise').hidden = !traite;
  if (traite) {
    rendreDecisionPrise(dossier);
    return;
  }
  rendreRevue(dossier, saisie);
  rendreConfirmation(dossier, saisie);
  const enConfirmation = Boolean(saisie?.confirmation);
  parId('actions').hidden = Boolean(saisie);
  for (const id of ['approuver', 'ouvrir-modification', 'ouvrir-rejet']) parId(id).disabled = occupe;
  // Un brouillon bloqué appelle un autre texte : il ne peut pas être approuvé tel quel.
  if (dossier.brouillon?.rejet) parId('approuver').disabled = true;
  formModification.hidden = saisie?.mode !== 'modifier' || enConfirmation;
  parId('form-rejet').hidden = saisie?.mode !== 'rejeter' || enConfirmation;
  if (saisie?.mode === 'modifier') rendreModification(saisie, Boolean(dernierRefus));
  if (saisie?.mode === 'rejeter') rendreRejet(saisie);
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

parId('approuver').addEventListener('click', approuverTelQuel);
parId('modifier-texte').addEventListener('click', () => ouvrirFormulaire('modifier', 'champ-corps'));
parId('confirmer-revue').addEventListener('click', () => void confirmerDecision());
parId('annuler-revue').addEventListener('click', () => {
  const { mode } = saisies.get(selection);
  annulerConfirmation(selection);
  rendreProposition();
  parId({ approuver: 'approuver', modifier: 'soumettre-modification', rejeter: 'soumettre-rejet' }[mode]).focus();
});
parId('ouvrir-modification').addEventListener('click', () => ouvrirFormulaire('modifier', 'champ-categorie'));
parId('ouvrir-rejet').addEventListener('click', () => ouvrirFormulaire('rejeter', 'champ-motif'));
parId('annuler-modification').addEventListener('click', () => fermerFormulaire('ouvrir-modification'));
parId('annuler-rejet').addEventListener('click', () => fermerFormulaire('ouvrir-rejet'));
parId('reessayer-controle').addEventListener('click', () => void controler(selection));

formModification.addEventListener('input', ({ target }) => {
  const { decision } = saisies.get(selection);
  decision[target.name] = target.type === 'checkbox' ? target.checked : target.value;
  refus.delete(selection);
  const { texte } = saisies.get(selection);
  // La confirmation vaut pour la décision affichée à ce moment-là, pas pour une autre.
  if (texte) texte.confirme = false;
  planifierControle();
  rendreProposition();
});
formModification.addEventListener('submit', (evenement) => {
  evenement.preventDefault();
  void soumettreModification();
});

/** Applique un changement de texte, puis le fait contrôler. */
function changerTexte(changements) {
  Object.assign(saisies.get(selection).texte, changements);
  refus.delete(selection);
  planifierControle(changements.touche ? PAUSE_SAISIE_MS : 0);
  rendreProposition();
}

parId('champ-corps').addEventListener('input', ({ target }) => changerTexte({ corps: target.value, touche: true, confirme: false }));
parId('confirmer-perime').addEventListener('change', ({ target }) => changerTexte({ confirme: target.checked }));
parId('utiliser-trame').addEventListener('click', () => {
  const { trame } = saisies.get(selection).texte;
  changerTexte({ corps: trame, origine: 'trame', choix: 'trame', touche: false, confirme: false });
  parId('champ-corps').focus();
});
parId('reprendre-modele').addEventListener('click', () => {
  changerTexte({ corps: lireBrouillon(selection).corps, origine: 'modele', choix: 'modele', touche: false, confirme: false });
  parId('champ-corps').focus();
});

parId('revue').addEventListener('change', ({ target }) => {
  const { revue } = saisies.get(selection);
  if (target.name === 'qualification_revue') revue.qualification = target.value;
  if (target.name === 'cause_rejet') revue.cause = target.value;
  if (target.name === 'eliminatoires') {
    revue.eliminatoires = lireChoix('eliminatoires').filter(({ checked }) => checked).map(({ value }) => value);
  }
  refus.delete(selection);
  rendreProposition();
});

parId('champ-motif').addEventListener('input', ({ target }) => {
  saisies.get(selection).motif = target.value;
  refus.delete(selection);
  rendreProposition();
});
parId('form-rejet').addEventListener('submit', (evenement) => {
  evenement.preventDefault();
  const { motif } = saisies.get(selection);
  if (motif.trim() !== '' && revueComplete(selection)) void proposerDecision('rejeter', { motif });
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
