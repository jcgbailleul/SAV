import { AgentDesactive, chargerConfig, ErreurConfig } from '../config.ts';
import { chargerCas, chargerReferentiel, ErreurDonnees } from '../data/loader.ts';

const NB_CAS_V1 = 30;

function main(): void {
  const config = chargerConfig(process.env, process.argv.slice(2));
  const referentiel = chargerReferentiel(config.referentielDir);
  const cas = chargerCas(config.casDir);
  if (cas.length !== NB_CAS_V1) {
    throw new ErreurDonnees(`${config.casDir} : ${cas.length} cas trouvés, ${NB_CAS_V1} attendus`);
  }

  console.log(
    `Mode ${config.mode} | plafond ${config.maxBatchCostEur.toFixed(2)} EUR | ${config.maxRetries} tentatives max`,
  );
  console.log(
    `Référentiel : ${referentiel.produits.length} produits, ${referentiel.clients.length} clients, ` +
      `${referentiel.commandes.length} commandes, ${referentiel.resolutions.length} dossiers SAV\n`,
  );
  const largeur = Math.max(...cas.map((ticket) => ticket.expediteur.length));
  for (const { id, date, heure, expediteur, objet } of cas) {
    console.log(`${id}  ${date} ${heure}  ${expediteur.padEnd(largeur)}  ${objet}`);
  }
  console.log(`\n${cas.length} cas chargés.`);
}

try {
  main();
} catch (erreur) {
  const attendue =
    erreur instanceof AgentDesactive || erreur instanceof ErreurConfig || erreur instanceof ErreurDonnees;
  if (!attendue) throw erreur;
  console.error(erreur.message);
  process.exitCode = 1;
}
