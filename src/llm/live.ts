import { z } from 'zod';
import type { ConfigLlm, ModeleLlm } from '../config.ts';
import { ErreurLlm } from './provider.ts';
import type { LlmProvider, RequeteLlm } from './provider.ts';

const URL_DEEPSEEK = 'https://api.deepseek.com/chat/completions';
const DELAI_MAX_MS = 30_000;

/** EUR par million de tokens : tarif heures pleines, hors cache, avec 1 USD = 1 EUR. */
const TARIFS: Record<ModeleLlm, { readonly entree: number; readonly sortie: number }> = {
  'deepseek-flash': { entree: 0.3, sortie: 1.2 },
  'deepseek-v4-pro': { entree: 1.32, sortie: 3.96 },
};

// Le raisonnement consomme des tokens de sortie : la limite doit lui laisser de la place.
const MAX_TOKENS = { none: 1_000, low: 8_000 } as const;

const compteur = z.number().int().nonnegative();
const ReponseSchema = z.object({
  choices: z
    .array(z.object({ finish_reason: z.string(), message: z.object({ content: z.string().nullable() }) }))
    .min(1),
  usage: z.object({ prompt_tokens: compteur, completion_tokens: compteur }),
});

const estTransitoire = (statut: number): boolean => statut === 408 || statut === 429 || statut >= 500;

export function creerDeepSeek(config: ConfigLlm): LlmProvider {
  const { modele, raisonnement, cleApi } = config;
  const maxTokens = MAX_TOKENS[raisonnement];
  const coutEur = (entree: number, sortie: number): number =>
    (entree * TARIFS[modele].entree + sortie * TARIFS[modele].sortie) / 1_000_000;

  // Un token couvre au moins un octet : le nombre d'octets majore le nombre de tokens.
  const coutMaxEur = ({ systeme, utilisateur }: RequeteLlm): number =>
    coutEur(Buffer.byteLength(systeme) + Buffer.byteLength(utilisateur), maxTokens);

  return {
    modele,
    coutMaxEur,
    async generer(requete) {
      let statut: number;
      let texte: string;
      try {
        const reponse = await fetch(URL_DEEPSEEK, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cleApi}` },
          body: JSON.stringify({
            model: modele,
            messages: [
              { role: 'system', content: requete.systeme },
              { role: 'user', content: requete.utilisateur },
            ],
            response_format: { type: 'json_object' },
            max_tokens: maxTokens,
            temperature: 0,
            // Actif par défaut (effort `high`) chez DeepSeek : toujours explicite ici.
            ...(raisonnement === 'none'
              ? { thinking: { type: 'disabled' } }
              : { thinking: { type: 'enabled' }, reasoning_effort: raisonnement }),
          }),
          signal: AbortSignal.timeout(DELAI_MAX_MS),
        });
        statut = reponse.status;
        texte = await reponse.text();
      } catch (cause) {
        const expire = (cause as Error).name === 'TimeoutError';
        // L'appel a pu être facturé sans que sa réponse arrive.
        throw new ErreurLlm(expire ? `délai de ${DELAI_MAX_MS / 1000} s dépassé` : 'échec réseau', {
          transitoire: true,
          coutEur: coutMaxEur(requete),
          cause,
        });
      }

      if (statut < 200 || statut >= 300) {
        // Corps recopié seulement pour les requêtes mal formées : celui d'un 401 évoque la clé.
        const detail = statut === 400 || statut === 422 ? ` : ${texte.slice(0, 300)}` : '';
        throw new ErreurLlm(`HTTP ${statut}${detail}`, { transitoire: estTransitoire(statut) });
      }

      let corps: z.infer<typeof ReponseSchema>;
      try {
        corps = ReponseSchema.parse(JSON.parse(texte));
      } catch (cause) {
        throw new ErreurLlm('réponse HTTP inexploitable', {
          transitoire: true,
          coutEur: coutMaxEur(requete),
          cause,
        });
      }
      const { finish_reason, message } = corps.choices[0]!;
      const { prompt_tokens, completion_tokens } = corps.usage;
      return {
        contenu: message.content ?? '',
        complete: finish_reason === 'stop',
        raisonArret: finish_reason,
        tokensEntree: prompt_tokens,
        tokensSortie: completion_tokens,
        coutEur: coutEur(prompt_tokens, completion_tokens),
      };
    },
  };
}
