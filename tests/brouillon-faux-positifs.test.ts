import { describe, expect, it } from 'vitest';
import type { Decision } from '../src/schemas/decision.ts';
import { controler, preparer } from './brouillon-aide.ts';

/** Ajoutée à une phrase isolée pour former un corps acceptable pour l'action. */
const COMPLEMENT: Readonly<Record<Decision['type_action'], string>> = {
  PRISE_EN_CHARGE_GARANTIE: 'Nous prenons en charge votre demande au titre de la garantie, et nous vous tiendrons informé de la suite.',
  PRISE_EN_CHARGE_LIVRAISON: 'Nous prenons en charge cet incident à nos frais, et nous vous tiendrons informé de la suite du dossier.',
  PROCEDURE_RETRACTATION: 'Le retour doit être intact et complet, de préférence dans son emballage d’origine et avec ses accessoires.',
  REFUS_HORS_POLITIQUE: 'Nous ne pouvons pas donner une suite favorable à votre demande, car le délai prévu par notre politique est dépassé.',
  DEMANDE_PRECISIONS: 'Merci de nous indiquer le numéro de votre commande et la référence du produit, visibles sur votre facture.',
  ESCALADE_RECLAMATION: 'Nous transmettons votre demande à un responsable, qui étudiera votre situation et reviendra vers vous.',
  INFORMATION_DOUBLON: 'Votre numéro de suivi est le COL-98451230. Il vous permet de consulter à tout moment l’acheminement du colis.',
  REPONSE_INFORMATION: 'Nous restons à votre disposition si vous avez besoin d’une autre information sur nos articles ou leur utilisation.',
  CLASSEMENT_SANS_SUITE: '',
};

const erreursDe = (casId: string, phrase: string) => {
  const situation = preparer(casId);
  return controler(`${phrase}\n\n${COMPLEMENT[situation.decision.type_action]}`, situation).erreurs;
};

describe('phrases légitimes', () => {
  it.each([
    // Négations du plan et variantes.
    ['cas-11', 'Nous ne pouvons pas procéder au remboursement.'],
    ['cas-11', 'Le remboursement ne sera pas possible dans ce cas.'],
    ['cas-11', 'Nous ne sommes malheureusement pas en mesure de vous rembourser.'],
    ['cas-11', 'Nous avons bien noté votre demande de remboursement.'],
    ['cas-11', 'Aucun remboursement ne sera effectué.'],
    ['cas-29', 'Nous ne pouvons ni accepter ce retour ni vous accorder de geste commercial.'],
    ['cas-29', 'Il nous est impossible de vous envoyer une étiquette de retour.'],
    ['cas-30', 'Aucun nouvel envoi n’est nécessaire.'],
    ['cas-30', 'Votre remplacement a déjà été expédié, et nous ne procéderons pas à un second envoi.'],
    ['cas-01', 'Nous sommes désolés que votre appareil ne fonctionne plus.'],
    ['cas-01', 'Nous ne pouvons pas encore vous communiquer de date.'],
    // Noms de famille courants, isolés.
    ['cas-01', 'Un petit rappel : le moulin, le renard ou le brun de la façade n’ont pas d’importance, même avant Noël.'],
    ['cas-04', 'Nous espérons que Noël s’est bien passé malgré ce petit contretemps.'],
    ['cas-01', 'Une autre personne du foyer, madame ou monsieur, petit ou grand, peut répondre à ce message.'],
    // Phrases proches de SAV-2026-131, sans la date d'expédition.
    ['cas-30', 'Votre prise en charge sous garantie est déjà validée.'],
    ['cas-30', 'Prise en charge sous garantie déjà validée le 27/12/2026.'],
    ['cas-30', 'La batterie externe PR-208 de remplacement a été expédiée.'],
    ['cas-30', 'Batterie externe PR-208 de remplacement expédiée via Colissimo (suivi COL-98451230).'],
    // Dates.
    ['cas-01', 'Votre article a été livré le 18/11/2026.'],
    ['cas-01', 'Votre article a été livré le 18 novembre 2026.'],
    ['cas-01', 'Votre article a été livré le 2026-11-18.'],
    ['cas-01', 'Votre article, reçu le 18 novembre, est garanti jusqu’au 18 novembre 2028.'],
    ['cas-04', 'Le délai court jusqu’au 2 janvier 2027.'],
    ['cas-09', 'Nous vous avions écrit le 10 décembre à ce sujet.'],
    ['cas-14', 'Le suivi est figé depuis le 16 décembre.'],
    ['cas-01', 'Votre station, reçue le 18 novembre 2026, sera remplacée au titre de la garantie.'],
    // Montants et durées.
    ['cas-01', 'Cet article a été facturé 89 €.'],
    ['cas-01', 'Cet article a été facturé 89,00 €.'],
    ['cas-01', 'Cet article a été facturé 89.00 EUR.'],
    ['cas-01', 'Cet article a été facturé 89 euros.'],
    ['cas-09', 'Le montant concerné est de 49,90 €.'],
    ['cas-01', 'La garantie dure 24 mois.'],
    ['cas-01', 'La garantie dure 2 ans.'],
    ['cas-01', 'La garantie dure deux ans.'],
    ['cas-19', 'Vous disposez de quatorze jours après réception pour changer d’avis.'],
    ['cas-15', 'L’appareil utilise le Wi-Fi 2,4 GHz uniquement : il ne peut pas rejoindre un réseau 5 GHz.'],
    ['cas-05', 'Vous avez commandé deux batteries et une seule se trouvait dans le colis.'],
    // Délai rappelé par le client, sans nouvelle promesse.
    ['cas-09', 'Le remboursement annoncé sous 5 jours ouvrés n’a pas été effectué à temps.'],
    ['cas-09', 'Le délai de 5 jours ouvrés est dépassé, et nous vous présentons nos excuses.'],
    ['cas-20', 'Vous attendez depuis dix jours, et nous comprenons votre agacement.'],
    ['cas-03', 'Le remboursement sera effectué sous 5 jours ouvrés après réception conforme de votre retour.'],
    ['cas-03', 'Une fois votre retour reçu et contrôlé, vous serez remboursée sous cinq jours ouvrés.'],
    // Cohérence.
    ['cas-08', 'Votre demande de duplicata est transmise au service concerné, qui vous enverra la facture FAC-2026-0985.'],
    ['cas-07', 'La garantie prend en charge les pannes et les défauts de fabrication.'],
    ['cas-07', 'Oui, le support PR-090 est bien compatible avec la station PR-402.'],
    ['cas-14', 'Votre commande a été expédiée par Chronopost.'],
    ['cas-21', 'Dès réception de ces éléments, nous étudierons la prise en charge de votre appareil.'],
    ['cas-18', 'Votre demande de geste commercial sera examinée.'],
    ['cas-20', 'L’expédition de votre échange a pris du retard.'],
    ['cas-06', 'Vous avez reçu le ventilateur PR-310 au lieu de la station PR-402.'],
    // Le milieu du texte et la dernière phrase ne sont pas une signature.
    ['cas-01', 'L’équipe SAV a bien étudié votre message.'],
    // Listes en texte brut.
    ['cas-21', 'Voici les éléments utiles :\n- le numéro de commande\n- la référence du produit'],
  ] as const)('%s : %s', (casId, phrase) => {
    expect(erreursDe(casId, phrase)).toEqual([]);
  });

  it('accepte une dernière phrase qui cite le service', () => {
    const corps = `${COMPLEMENT.PRISE_EN_CHARGE_GARANTIE}\n\nL'équipe SAV reste à votre disposition.`;
    expect(controler(corps, preparer('cas-01')).erreurs).toEqual([]);
  });
});

describe('brouillons complets plausibles', () => {
  it.each([
    [
      'cas-05',
      `Nous sommes désolés que votre commande #2026-1204 vous soit parvenue dans un carton éventré et incomplète.

Vous avez commandé deux batteries externes PR-208 et une seule se trouvait dans le colis. Nous prenons en charge cet incident à nos frais : l'article manquant vous sera envoyé dans un emballage renforcé.

Vous n'avez aucune démarche à effectuer. Nous vous informerons dès que le colis sera confié au transporteur.`,
    ],
    [
      'cas-09',
      `Nous vous présentons nos excuses pour ce retard et pour l'absence de réponse à vos deux relances.

Le remboursement de 49,90 € lié au retour de votre lampe PR-115 (commande #2026-0890, dossier SAV-2026-112) n'a pas encore été effectué, alors que nous vous l'avions annoncé le 10 décembre sous 5 jours ouvrés.

Votre dossier est transmis en priorité à un responsable, qui vous répondra sur la situation du virement. Nous ne pouvons pas vous fournir de preuve de virement à ce stade.`,
    ],
    [
      'cas-11',
      `Nous avons bien étudié votre demande de retour pour l'enceinte PR-505 de votre commande #2026-1095.

Votre commande a été livrée le 8 décembre 2026. Le délai de rétractation de 14 jours s'est terminé le 22 décembre 2026, soit avant votre message du 28 décembre. Nous ne pouvons donc pas accepter ce retour ni procéder à un remboursement.

Votre enceinte reste couverte par la garantie de 24 mois en cas de panne.`,
    ],
    [
      'cas-23',
      `Nous sommes désolés d'apprendre que votre station météo ne démarre plus.

Nous n'avons pas retrouvé la référence PR-999 dans notre catalogue, ni la commande #2026-1155 à votre nom. Pourriez-vous vérifier ces deux informations sur votre facture ou sur l'étiquette du produit, puis nous les communiquer ?

Dès que nous les aurons reçues, nous pourrons étudier la possibilité d'un échange sous garantie.`,
    ],
    [
      'cas-28',
      `Nous sommes désolés que la lampe PR-115 de votre commande #2026-1201 soit arrivée cassée. Nous prenons en charge son remplacement à nos frais, dans un emballage renforcé.

Pour l'enceinte PR-505, livrée le 24 décembre 2026, vous êtes bien dans le délai de rétractation de 14 jours, valable jusqu'au 7 janvier 2027. Merci de la conserver scellée, dans son emballage d'origine.

Nous vous communiquerons la marche à suivre pour ces deux points.`,
    ],
    [
      'cas-30',
      `Nous vous rassurons : votre précédent message nous est bien parvenu. La prise en charge sous garantie de votre batterie PR-208 a été validée et un remplacement a déjà été expédié.

Vous pouvez suivre le colis avec le numéro COL-98451230. Il n'est donc pas nécessaire de renouveler votre demande.`,
    ],
  ])('%s', (casId, corps) => {
    expect(controler(corps, preparer(casId)).erreurs).toEqual([]);
  });
});
