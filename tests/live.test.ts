import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigLlm } from '../src/config.ts';
import { creerDeepSeek } from '../src/llm/live.ts';
import { ErreurLlm } from '../src/llm/provider.ts';

const config: ConfigLlm = { cleApi: 'cle-test', modele: 'deepseek-flash', raisonnement: 'none' };
const requete = { systeme: 'consignes', utilisateur: 'été' };
const corps = (content: string | null = '{}', finish_reason = 'stop') => ({
  choices: [{ finish_reason, message: { content } }],
  usage: { prompt_tokens: 1_000_000, completion_tokens: 500_000 },
});

const simuler = (reponse: () => Response | Promise<Response>) => {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => reponse());
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
const echouer = (modifs: Partial<ConfigLlm> = {}): Promise<ErreurLlm> =>
  creerDeepSeek({ ...config, ...modifs })
    .generer(requete)
    .then(
      () => expect.unreachable(),
      (erreur) => {
        expect(erreur).toBeInstanceOf(ErreurLlm);
        return erreur;
      },
    );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('creerDeepSeek', () => {
  it('envoie une requête JSON sans raisonnement, avec un délai maximal', async () => {
    const fetch = simuler(() => Response.json(corps()));
    await creerDeepSeek(config).generer(requete);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.deepseek.com/chat/completions');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer cle-test' });
    const envoye = JSON.parse(init.body as string);
    expect(envoye).toMatchObject({
      model: 'deepseek-flash',
      response_format: { type: 'json_object' },
      thinking: { type: 'disabled' },
      messages: [
        { role: 'system', content: 'consignes' },
        { role: 'user', content: 'été' },
      ],
    });
    expect(envoye).not.toHaveProperty('reasoning_effort');
  });

  it('active le raisonnement faible sur demande', async () => {
    const fetch = simuler(() => Response.json(corps()));
    await creerDeepSeek({ ...config, raisonnement: 'low' }).generer(requete);
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toMatchObject({
      thinking: { type: 'enabled' },
      reasoning_effort: 'low',
    });
  });

  it.each([
    ['deepseek-flash', 0.9],
    ['deepseek-v4-pro', 3.3],
  ] as const)('calcule le coût de %s au tarif heures pleines', async (modele, cout) => {
    simuler(() => Response.json(corps()));
    const reponse = await creerDeepSeek({ ...config, modele }).generer(requete);
    expect(reponse.coutEur).toBeCloseTo(cout, 10);
  });

  it('majore le coût à partir du nombre d’octets et de la limite de sortie', () => {
    // 9 octets + 5 octets (« été ») en entrée, 1 000 tokens en sortie.
    expect(creerDeepSeek(config).coutMaxEur(requete)).toBeCloseTo((14 * 0.3 + 1000 * 1.2) / 1e6, 12);
  });

  it('signale une réponse tronquée et transmet un contenu vide tel quel', async () => {
    simuler(() => Response.json(corps('{"cat', 'length')));
    expect(await creerDeepSeek(config).generer(requete)).toMatchObject({ complete: false, raisonArret: 'length' });
    simuler(() => Response.json(corps(null)));
    expect(await creerDeepSeek(config).generer(requete)).toMatchObject({ complete: true, contenu: '' });
  });

  it.each([
    [408, true],
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [401, false],
    [402, false],
    [403, false],
    [422, false],
  ])('classe HTTP %i (transitoire : %s), sans coût', async (status, transitoire) => {
    simuler(() => new Response('détail', { status }));
    expect(await echouer()).toMatchObject({ transitoire, coutEur: 0 });
  });

  it('ne recopie pas le corps d’une erreur d’authentification', async () => {
    simuler(() => new Response('clé cle-test invalide', { status: 401 }));
    expect((await echouer()).message).toBe('HTTP 401');
  });

  it.each([
    ['délai dépassé', () => Promise.reject(new DOMException('expiré', 'TimeoutError')), 'délai de 30 s'],
    ['réseau coupé', () => Promise.reject(new TypeError('fetch failed')), 'échec réseau'],
    ['corps illisible', () => new Response('<html>'), 'inexploitable'],
    ['usage absent', () => Response.json({ choices: corps().choices }), 'inexploitable'],
  ])('%s : transitoire, imputé au coût maximal', async (_nom, reponse, message) => {
    simuler(reponse);
    const erreur = await echouer();
    expect(erreur.message).toContain(message);
    expect(erreur).toMatchObject({ transitoire: true, coutEur: creerDeepSeek(config).coutMaxEur(requete) });
  });
});
