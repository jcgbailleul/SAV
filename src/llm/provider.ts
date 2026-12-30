export interface RequeteLlm {
  readonly systeme: string;
  readonly utilisateur: string;
}

export interface ReponseLlm {
  readonly contenu: string;
  /** `false` si la génération a été interrompue (troncature, filtre, ressources). */
  readonly complete: boolean;
  /** Raison d'arrêt telle que renvoyée par le fournisseur. */
  readonly raisonArret: string;
  readonly tokensEntree: number;
  readonly tokensSortie: number;
  readonly coutEur: number;
}

export interface LlmProvider {
  readonly modele: string;
  /** Majorant du coût d'un appel, comparé au plafond avant de l'émettre. */
  coutMaxEur(requete: RequeteLlm): number;
  /** Un seul appel, sans nouvelle tentative : la borne est tenue par `traiterCas`. */
  generer(requete: RequeteLlm): Promise<ReponseLlm>;
}

export class ErreurLlm extends Error {
  override name = 'ErreurLlm';
  /** Seule une erreur transitoire mérite une nouvelle tentative. */
  readonly transitoire: boolean;
  /** Coût à imputer : le majorant si l'appel a pu être facturé, sinon 0. */
  readonly coutEur: number;

  constructor(message: string, options: { transitoire: boolean; coutEur?: number; cause?: unknown }) {
    super(message, { cause: options.cause });
    this.transitoire = options.transitoire;
    this.coutEur = options.coutEur ?? 0;
  }
}
