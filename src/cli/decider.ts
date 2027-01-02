import path from 'node:path';
import { trouverBrouillon } from '../agent/journal.ts';
import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';
import type { Ticket } from '../data/loader.ts';
import { enrichir } from '../enrichissement/enrichir.ts';
import { assembler } from '../redaction/trame.ts';
import type { Constat, EntreeBrouillon } from '../schemas/brouillon.ts';
import { CasIdSchema } from '../schemas/journal.ts';
import { appliquerValidation, ErreurValidation, trouverEntreeEnAttente } from '../validation/dispatchSimule.ts';

const USAGE =
  'Usage : npm run decider -- cas-NN --approuver | --refuser [--avec-brouillon]\n' +
  '        npm run decider -- cas-NN --avec-brouillon   (affiche le brouillon sans rien écrire)';
const AVEC_BROUILLON = '--avec-brouillon';

const CHOIX = new Map<string | undefined, 'APPROVED' | 'REJECTED'>([
  ['--approuver', 'APPROVED'],
  ['--refuser', 'REJECTED'],
]);

function afficherAvertissements(avertissements: readonly Constat[]): void {
  for (const { message, extrait } of avertissements) {
    console.log(`  - à relire : ${message}${extrait ? ` (« ${extrait} »)` : ''}`);
  }
}

function afficherBrouillon(entree: EntreeBrouillon, ticket: Ticket, client: Parameters<typeof assembler>[1]): void {
  if (entree.statut === 'sans_objet') {
    console.log(`${entree.cas_id} : classement sans suite, aucun brouillon attendu`);
    return;
  }
  console.log(`${entree.cas_id} : brouillon ${entree.statut} (${entree.mode}, passage ${entree.execution_id})`);
  if (entree.statut === 'rejete') {
    console.log(`Motif : ${entree.motif}`);
    for (const erreur of entree.erreurs) console.log(`  - ${erreur}`);
    return;
  }
  // Assemblé comme à l'approbation : le texte affiché est celui qui sera écrit.
  const { destinataire, objet, texte_complet } = assembler(ticket, client, entree.brouillon.corps);
  console.log(`\nÀ : ${destinataire}\nObjet : ${objet}\n\n${texte_complet}\n`);
  for (const point of entree.points_a_verifier) console.log(`Point à vérifier : ${point}`);
}

function main(): void {
  // Aucun appel modèle ici : le mode mock évite d'exiger une clé API.
  const config = chargerConfig(process.env, ['--mock']);
  const [casId, ...options] = process.argv.slice(2);
  const [option, ...surplus] = options.filter((o) => o !== AVEC_BROUILLON);
  const avecBrouillon = options.includes(AVEC_BROUILLON);
  const id = CasIdSchema.safeParse(casId);
  const choix = CHOIX.get(option);
  const affichageSeul = avecBrouillon && option === undefined;
  if (!id.success || (!choix && !affichageSeul) || surplus.length > 0) throw new ErreurConfig(USAGE);

  const ticket = chargerCas(config.casDir).find((cas) => cas.id === id.data);
  if (!ticket) throw new ErreurDonnees(`${config.casDir} : ${id.data} introuvable`);
  const referentiel = chargerReferentiel(config.referentielDir);

  let entree: EntreeBrouillon | undefined;
  if (avecBrouillon) {
    const decision = trouverEntreeEnAttente(config.outputDir, ticket.id);
    entree = trouverBrouillon(path.join(config.outputDir, 'revue', 'initial'), decision);
    if (!entree) {
      throw new ErreurValidation(`${ticket.id} : aucun brouillon pour cette décision, lancer d'abord « rediger »`);
    }
    afficherBrouillon(entree, ticket, enrichir(ticket, referentiel).client);
  }
  if (!choix) {
    if (entree?.statut === 'accepte') afficherAvertissements(entree.avertissements);
    console.log('Affichage seul : rien n’a été écrit.');
    return;
  }

  const { validation, fichiers, avertissements } = appliquerValidation(
    choix,
    ticket,
    referentiel,
    config.outputDir,
    entree ? { brouillon: { entree } } : {},
  );
  afficherAvertissements(avertissements);
  console.log(`${id.data} : ${validation.statut} (validation humaine simulée, aucun envoi réel)`);
  for (const fichier of fichiers) console.log(`  - ${fichier}`);
}

try {
  main();
} catch (erreur) {
  const attendue =
    erreur instanceof AgentDesactive ||
    erreur instanceof ErreurConfig ||
    erreur instanceof ErreurDonnees ||
    erreur instanceof ErreurValidation;
  if (!attendue) throw erreur;
  console.error(erreur.message);
  process.exitCode = 1;
}
