import type { Ticket } from '../data/loader.ts';
import { extraireReferences } from '../enrichissement/enrichir.ts';
import type { FaitsCommande, FaitsEnrichis } from '../enrichissement/enrichir.ts';
import type { Decision } from '../schemas/decision.ts';

/** Lignes en cause de la commande retenue : celles citées dans le ticket, sinon toutes. */
export function lignesConcernees({ commande, produits }: FaitsEnrichis): FaitsCommande['lignes'] {
  const lignes = commande.retenue?.lignes ?? [];
  const citees = lignes.filter((ligne) =>
    produits.some((produit) => produit.cite_dans_ticket && produit.reference === ligne.reference),
  );
  return citees.length > 0 ? citees : lignes;
}

/** Garantie expirée pour tous les produits en cause. */
function garantieExpiree(faits: FaitsEnrichis): boolean {
  const enCause = lignesConcernees(faits);
  return enCause.length > 0 && enCause.every(({ garantie }) => garantie !== null && !garantie.active);
}

/** Confronte la décision du modèle aux faits, sans jamais la corriger. Vide si elle est cohérente. */
export function controlerDecision(decision: Decision, ticket: Ticket, faits: FaitsEnrichis): string[] {
  const erreurs: string[] = [];

  if (decision.suggestion_logistique) {
    const { categorie, type_action } = decision;
    const bloquer = (raison: string) => erreurs.push(`suggestion_logistique : interdite, ${raison}`);

    if (faits.doublons_expedition.length > 0) {
      bloquer(`remplacement déjà expédié (${faits.doublons_expedition.join(', ')})`);
    }
    if (faits.commande.retenue === null) bloquer(`aucune commande retenue (${faits.commande.statut})`);
    if (faits.references_inconnues.length > 0) {
      bloquer(`référence inconnue (${faits.references_inconnues.join(', ')})`);
    }
    // Délais limités à leur propre flux : une panne sous garantie survit au délai de 14 jours.
    if (
      (categorie === 'RETRACTATION' || type_action === 'PROCEDURE_RETRACTATION') &&
      faits.commande.retenue?.retractation?.dans_delai === false
    ) {
      bloquer('délai de rétractation dépassé');
    }
    if (
      (categorie === 'SAV_PANNE' || type_action === 'PRISE_EN_CHARGE_GARANTIE') &&
      garantieExpiree(faits)
    ) {
      bloquer('garantie expirée');
    }
  }

  const connues = extraireReferences(`${ticket.objet}\n${ticket.corps}\n${JSON.stringify(faits)}`);
  for (const reference of extraireReferences(decision.justification)) {
    if (!connues.includes(reference)) {
      erreurs.push(`justification : ${reference} absente du ticket et des faits`);
    }
  }
  return erreurs;
}
