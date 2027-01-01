import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHEMINS_DEMO, initialiserDemo } from '../src/demo/etat.ts';
import { demarrerServeur, TAILLE_MAX_CORPS } from '../src/demo/serveur.ts';
import type { ServeurDemo } from '../src/demo/serveur.ts';
import { VALIDATEURS } from '../src/schemas/journal.ts';
import { AVERTISSEMENT_EXCEPTION } from '../src/validation/dispatchSimule.ts';

let racine: string;
let outputDir: string;
let publicDir: string;
let serveur: ServeurDemo;

beforeEach(async () => {
  racine = mkdtempSync(path.join(tmpdir(), 'sav-serveur-'));
  outputDir = path.join(racine, 'output/demo');
  publicDir = path.join(racine, 'public');
  mkdirSync(publicDir);
  initialiserDemo({ ...CHEMINS_DEMO, sortieDir: outputDir });
  serveur = await demarrerServeur({ port: 0, publicDir, outputDir });
});
afterEach(async () => {
  await serveur.fermer();
  vi.restoreAllMocks();
  rmSync(racine, { recursive: true, force: true });
});

interface Recue {
  readonly statut: number;
  readonly entetes: IncomingHttpHeaders;
  readonly texte: string;
}

/**
 * `node:http` plutôt que `fetch`, qui interdit de choisir `Host`.
 * Un POST porte l'`Origin` du serveur, comme depuis un navigateur ; `Origin: null` (valeur JS) le retire.
 */
const envoyer = (
  methode: string,
  chemin: string,
  { corps, entetes = {} }: { corps?: string | Buffer; entetes?: Record<string, string | null> } = {},
): Promise<Recue> =>
  new Promise((resolve, reject) => {
    const { port } = serveur.adresse;
    const tous = { ...(methode === 'POST' ? { Origin: serveur.url } : {}), ...entetes };
    const headers = Object.fromEntries(Object.entries(tous).filter((e): e is [string, string] => e[1] !== null));
    const requete = request(
      { host: '127.0.0.1', port, method: methode, path: chemin, headers, agent: false },
      (reponse) => {
        const morceaux: Buffer[] = [];
        reponse.on('data', (morceau: Buffer) => morceaux.push(morceau));
        reponse.on('end', () =>
          resolve({
            statut: reponse.statusCode ?? 0,
            entetes: reponse.headers,
            texte: Buffer.concat(morceaux).toString('utf8'),
          }),
        );
      },
    );
    requete.on('error', reject);
    requete.end(corps);
  });

const poster = async (chemin: string, donnees?: unknown) => {
  const recue = await envoyer(
    'POST',
    chemin,
    donnees === undefined
      ? {}
      : { corps: JSON.stringify(donnees), entetes: { 'Content-Type': 'application/json' } },
  );
  return { statut: recue.statut, json: JSON.parse(recue.texte) };
};
const lireEtat = async () => JSON.parse((await envoyer('GET', '/api/etat')).texte);
const lireDossier = async (id: string) =>
  (await lireEtat()).dossiers.find((d: { ticket: { id: string } }) => d.ticket.id === id);

const journalValidations = () => path.join(outputDir, 'logs/validations.jsonl');
const rienEcrit = () => {
  expect(readdirSync(outputDir, { recursive: true }).sort()).toEqual(['logs', path.join('logs', 'decisions.jsonl')]);
};

describe('écoute et assets', () => {
  it('écoute sur 127.0.0.1 uniquement', () => {
    expect(serveur.adresse.address).toBe('127.0.0.1');
    expect(serveur.url).toBe(`http://127.0.0.1:${serveur.adresse.port}`);
  });

  it('sert les trois assets avec leur type', async () => {
    for (const nom of ['index.html', 'app.css', 'app.js']) writeFileSync(path.join(publicDir, nom), `é ${nom}`);
    for (const [chemin, nom, type] of [
      ['/', 'index.html', 'text/html'],
      ['/app.css', 'app.css', 'text/css'],
      ['/app.js', 'app.js', 'text/javascript'],
    ] as const) {
      const recue = await envoyer('GET', chemin);
      expect(recue).toMatchObject({ statut: 200, texte: `é ${nom}` });
      expect(recue.entetes['content-type']).toBe(`${type}; charset=utf-8`);
    }
  });

  it('répond 404 si un asset manque, puis continue de servir', async () => {
    for (const chemin of ['/', '/app.css', '/app.js']) expect((await envoyer('GET', chemin)).statut).toBe(404);
    expect((await envoyer('GET', '/api/etat')).statut).toBe(200);
  });

  it.each(['/secret.txt', '/../secret.txt', '/%2e%2e/secret.txt', '/index.html', '//app.js'])(
    'ne sert rien hors de la liste fermée : %s',
    async (chemin) => {
      for (const dossier of [racine, publicDir]) writeFileSync(path.join(dossier, 'secret.txt'), 'secret');
      for (const nom of ['index.html', 'app.js']) writeFileSync(path.join(publicDir, nom), 'asset');
      expect((await envoyer('GET', chemin)).statut).toBe(404);
    },
  );
});

describe('sécurité HTTP', () => {
  it('pose les en-têtes de sécurité sur toutes les réponses, succès et erreurs', async () => {
    writeFileSync(path.join(publicDir, 'index.html'), 'ok');
    const reponses: [string, number, Recue][] = [
      ['/', 200, await envoyer('GET', '/')],
      ['/app.js', 404, await envoyer('GET', '/app.js')],
      ['/api/etat', 200, await envoyer('GET', '/api/etat')],
      ['/api/etat', 405, await envoyer('POST', '/api/etat')],
      ['/api/etat', 403, await envoyer('GET', '/api/etat', { entetes: { Host: 'exemple.test' } })],
      ['/api/inconnue', 404, await envoyer('GET', '/api/inconnue')],
    ];
    const controler = async (statut: number, corps: string, type = 'application/json') =>
      reponses.push([
        '/api/cas/cas-01/controler',
        statut,
        await envoyer('POST', '/api/cas/cas-01/controler', { corps, entetes: { 'Content-Type': type } }),
      ]);
    await controler(200, '{}');
    await controler(400, '{');
    await controler(413, ' '.repeat(TAILLE_MAX_CORPS + 1));
    await controler(415, '{}', 'text/plain');
    const rejeter = '/api/cas/cas-01/rejeter';
    reponses.push([rejeter, 422, await envoyer('POST', rejeter)]);
    await poster('/api/cas/cas-01/approuver');
    reponses.push([rejeter, 409, await envoyer('POST', rejeter)]);
    for (const [chemin, statut, recue] of reponses) {
      expect(recue.statut).toBe(statut);
      expect(recue.entetes).toMatchObject({
        'content-security-policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; " +
          "base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      });
      expect(recue.entetes['cache-control']).toBe(chemin.startsWith('/api/') ? 'no-store' : undefined);
    }
  });

  it('n’accepte que les Host locaux, avec le bon port', async () => {
    const { port } = serveur.adresse;
    const statut = async (Host: string) => (await envoyer('GET', '/api/etat', { entetes: { Host } })).statut;
    expect(await statut(`127.0.0.1:${port}`)).toBe(200);
    expect(await statut(`localhost:${port}`)).toBe(200);
    for (const host of ['localhost', '127.0.0.1:1', `exemple.test:${port}`, `localhost:${port}.exemple.test`]) {
      expect(await statut(host)).toBe(403);
    }
  });

  it('refuse une requête sans Host, avec les en-têtes de sécurité', async () => {
    const recue = await new Promise<Pick<Recue, 'statut' | 'entetes'>>((resolve, reject) => {
      request(`${serveur.url}/api/etat`, { setHost: false, agent: false }, (reponse) => {
        reponse.resume();
        resolve({ statut: reponse.statusCode ?? 0, entetes: reponse.headers });
      })
        .on('error', reject)
        .end();
    });
    expect(recue.statut).toBe(403);
    expect(recue.entetes['x-content-type-options']).toBe('nosniff');
  });

  it('refuse un POST sans Origin ou d’une autre origine, sans rien écrire', async () => {
    const { port } = serveur.adresse;
    const statut = async (Origin: string | null, action = 'cas/cas-01/approuver') =>
      (await envoyer('POST', `/api/${action}`, { entetes: { Origin } })).statut;
    for (const origine of [
      null,
      'null',
      'http://exemple.test',
      'http://127.0.0.1:1',
      `https://127.0.0.1:${port}`,
      `http://localhost:${port}`,
    ]) {
      for (const action of ['controler', 'approuver', 'rejeter']) {
        expect(await statut(origine, `cas/cas-01/${action}`)).toBe(403);
      }
      expect(await statut(origine, 'demo/reinitialiser')).toBe(403);
    }
    rienEcrit();
    expect(await statut(`http://127.0.0.1:${port}`)).toBe(200);
  });

  it.each([
    ['POST', '/', 'GET'],
    ['HEAD', '/app.css', 'GET'],
    ['DELETE', '/api/etat', 'GET'],
    ['GET', '/api/cas/cas-01/controler', 'POST'],
    ['GET', '/api/cas/cas-01/approuver', 'POST'],
    ['PUT', '/api/cas/cas-01/rejeter', 'POST'],
    ['GET', '/api/demo/reinitialiser', 'POST'],
  ])('répond 405 à %s %s', async (methode, chemin, autorisee) => {
    const recue = await envoyer(methode, chemin);
    expect(recue.statut).toBe(405);
    expect(recue.entetes.allow).toBe(autorisee);
  });

  it.each([
    '/api',
    '/api/cas',
    '/api/cas/cas-01',
    '/api/cas/cas-01/supprimer',
    '/api/cas/cas-99/controler',
    '/api/cas/cas-99/approuver',
    '/api/cas/cas-99/rejeter',
    '/api/cas/..%2Fcas-01/approuver',
    '/api/cas/cas-1/approuver',
    '/api/cas/CAS-01/approuver',
    '/api/cas/cas-01%00/approuver',
    '/api/cas//approuver',
    '/api/cas/__proto__/approuver',
  ])('répond 404 à POST %s', async (chemin) => {
    expect((await poster(chemin, {})).statut).toBe(404);
    rienEcrit();
  });
});

describe('corps des requêtes', () => {
  const ROUTES = [
    '/api/cas/cas-01/controler',
    '/api/cas/cas-01/approuver',
    '/api/cas/cas-01/rejeter',
    '/api/demo/reinitialiser',
  ];
  const JSON_TYPE = { 'Content-Type': 'application/json' };

  it.each(ROUTES)('%s : 415, 400 et 413 sans rien écrire', async (route) => {
    const statut = async (corps: string | Buffer, entetes: Record<string, string>) =>
      (await envoyer('POST', route, { corps, entetes })).statut;

    expect(await statut('{}', {})).toBe(415);
    expect(await statut('{}', { 'Content-Type': 'text/plain' })).toBe(415);
    expect(await statut('{}', { 'Content-Type': 'application/jsonp' })).toBe(415);

    expect(await statut('{', JSON_TYPE)).toBe(400);
    expect(await statut(Buffer.from([0x22, 0xff, 0x22]), JSON_TYPE)).toBe(400);
    for (const corps of ['null', '[]', '"texte"', '{"inconnu":1}']) expect(await statut(corps, JSON_TYPE)).toBe(400);

    const tropGrand = ' '.repeat(TAILLE_MAX_CORPS + 1);
    expect(await statut(tropGrand, JSON_TYPE)).toBe(413);
    expect(await statut(tropGrand, { ...JSON_TYPE, 'Transfer-Encoding': 'chunked' })).toBe(413);
    rienEcrit();
  });

  it('accepte un corps d’exactement 16 Ko et un Content-Type avec charset', async () => {
    const recue = await envoyer('POST', '/api/cas/cas-01/controler', {
      corps: '{}'.padEnd(16 * 1024),
      entetes: { 'Content-Type': 'application/json; charset=utf-8' },
    });
    expect(recue.statut).toBe(200);
  });

  it('refuse une taille annoncée excessive sans attendre le corps', async () => {
    const statut = await new Promise((resolve, reject) => {
      const requete = request(
        `${serveur.url}/api/cas/cas-01/controler`,
        { method: 'POST', headers: { ...JSON_TYPE, Origin: serveur.url, 'Content-Length': '1000000000' } },
        (reponse) => {
          resolve(reponse.statusCode);
          requete.destroy();
        },
      );
      requete.on('error', reject);
      requete.write('{');
    });
    expect(statut).toBe(413);
  });

  it('ferme la connexion au-delà de 16 Ko au lieu de lire un envoi sans fin', async () => {
    const { port } = serveur.adresse;
    const recu = await new Promise<string>((resolve) => {
      const client = connect(port, '127.0.0.1');
      let texte = '';
      client.on('data', (morceau) => (texte += morceau));
      // Le client ne termine jamais son corps : seul le serveur peut mettre fin à l'échange.
      client.on('error', () => {});
      client.on('close', () => resolve(texte));
      client.write(
        `POST /api/cas/cas-01/controler HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: ${serveur.url}\r\n` +
          'Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n' +
          `${(TAILLE_MAX_CORPS + 1).toString(16)}\r\n${' '.repeat(TAILLE_MAX_CORPS + 1)}\r\n`,
      );
    });
    expect(recu).toMatch(/^HTTP\/1\.1 413 /);
    expect(recu).toMatch(/^Connection: close\r$/im);
  });
});

describe('GET /api/etat', () => {
  it('renvoie 30 dossiers, les 6 cas guidés et un journal vide', async () => {
    const etat = await lireEtat();
    expect(etat.dossiers).toHaveLength(30);
    expect(etat.casGuides).toEqual(['cas-01', 'cas-11', 'cas-05', 'cas-09', 'cas-23', 'cas-30']);
    expect(etat.journal).toEqual([]);
    expect(etat.dossiers[0]).toMatchObject({
      ticket: { id: 'cas-01' },
      proposition: { cas_id: 'cas-01', prompt_version: 'v2', decision: { categorie: 'SAV_PANNE' } },
      statut: 'en_attente',
      validation: null,
      fiches: { email: null, logistique: null },
    });
    expect(etat.dossiers[0].faits.map((s: { titre: string }) => s.titre)).toContain('Garantie');
  });

  it('renvoie le HTML d’un ticket comme une simple donnée JSON', async () => {
    const casDir = path.join(racine, 'tickets');
    mkdirSync(casDir);
    for (const nom of readdirSync(CHEMINS_DEMO.casDir).filter((n) => /^cas-\d{2}\.txt$/.test(n))) {
      writeFileSync(path.join(casDir, nom), readFileSync(path.join(CHEMINS_DEMO.casDir, nom)));
    }
    const html = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
    writeFileSync(
      path.join(casDir, 'cas-01.txt'),
      `De: claire.martin@example.com\nDate: 28/12/2026 09:00\nObjet: <b>Panne</b>\n\n${html}\n`,
    );
    await serveur.fermer();
    serveur = await demarrerServeur({ port: 0, publicDir, outputDir, casDir });

    const recue = await envoyer('GET', '/api/etat');
    expect(recue.entetes['content-type']).toBe('application/json; charset=utf-8');
    expect(JSON.parse(recue.texte).dossiers[0].ticket).toMatchObject({ objet: '<b>Panne</b>', corps: html });
  });

  it('répond 500 sans chemin local si l’état est illisible', async () => {
    const trace = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync(path.join(outputDir, 'logs/decisions.jsonl'), 'illisible\n');
    const recue = await envoyer('GET', '/api/etat');
    expect(recue.statut).toBe(500);
    expect(recue.texte).not.toContain(racine);
    expect(trace).toHaveBeenCalledOnce();
  });
});

describe('POST /api/cas/:id/controler', () => {
  it('valide la proposition telle quelle, avec ou sans corps, sans rien écrire', async () => {
    const attendu = { statut: 200, json: { valide: true, erreurs: [], avertissements: [] } };
    expect(await poster('/api/cas/cas-01/controler')).toEqual(attendu);
    expect(await poster('/api/cas/cas-01/controler', { modifications: {} })).toEqual(attendu);
    rienEcrit();
  });

  it('cumule les motifs du schéma et du métier pour cas-30', async () => {
    const { statut, json } = await poster('/api/cas/cas-30/controler', {
      modifications: { suggestion_logistique: true },
    });
    expect(statut).toBe(200);
    expect(json).toEqual({
      valide: false,
      erreurs: [
        "Suggestion logistique : interdite pour l'action «\u00a0Information de doublon\u00a0» (INFORMATION_DOUBLON)",
        'Suggestion logistique : interdite, remplacement déjà expédié (SAV-2026-131)',
      ],
      avertissements: [],
    });
    rienEcrit();
  });

  it('avertit sans bloquer quand un refus hors politique devient une prise en charge', async () => {
    const { json } = await poster('/api/cas/cas-11/controler', {
      modifications: { type_action: 'PROCEDURE_RETRACTATION' },
    });
    expect(json).toEqual({ valide: true, erreurs: [], avertissements: [AVERTISSEMENT_EXCEPTION] });
    rienEcrit();
  });

  it.each([
    [{ niveau_mecontentement: 'furieux' }, ['Mécontentement : valeur invalide, attendu : faible, moyen, eleve']],
    [{ suggestion_logistique: 'oui' }, ['Suggestion logistique : true ou false attendu']],
    [{ justification: ' ' }, ['Justification : ne doit pas être vide']],
    [{ justification: 'x'.repeat(501) }, ['Justification : 500 caractères maximum']],
    [{ infos_manquantes: true }, ['champ non autorisé : infos_manquantes']],
    [{ suggestion_logistique: 1, justification: 2 }, ['Suggestion logistique : true ou false attendu', 'Justification : texte attendu']],
  ])('décrit en français une saisie mal formée, comme à l’approbation : %j', async (modifications, erreurs) => {
    expect(await poster('/api/cas/cas-01/controler', { modifications })).toEqual({
      statut: 200,
      json: { valide: false, erreurs, avertissements: [] },
    });
    expect(await poster('/api/cas/cas-01/approuver', { modifications })).toEqual({ statut: 422, json: { erreurs } });
    rienEcrit();
  });

  it.each([
    [null, 'objet JSON attendu'],
    [{ modifications: 'texte' }, 'modifications : objet JSON attendu'],
    [{ modifications: null }, 'modifications : objet JSON attendu'],
    [{ autre: 1 }, 'champ non autorisé : autre'],
  ])('décrit en français un corps non conforme : %j', async (corps, erreur) => {
    for (const action of ['controler', 'approuver']) {
      expect(await poster(`/api/cas/cas-01/${action}`, corps)).toEqual({ statut: 400, json: { erreurs: [erreur] } });
    }
  });
});

describe('POST /api/cas/:id/approuver', () => {
  it('approuve, écrit les fiches et refuse toute seconde décision', async () => {
    const { statut, json } = await poster('/api/cas/cas-01/approuver');
    expect(statut).toBe(200);
    expect(json.validation).toMatchObject({
      statut: 'APPROVED',
      fichiers: ['emails/cas-01.json', 'logistique/cas-01.json'],
    });
    expect(json.validation).not.toHaveProperty('decision_modifiee');
    expect(json.dossier).toMatchObject({ statut: 'approuve', fiches: { email: { statut: 'APPROVED' } } });
    expect(json.dossier).toEqual(await lireDossier('cas-01'));
    for (const fichier of json.validation.fichiers) expect(existsSync(path.join(outputDir, fichier))).toBe(true);

    const journal = readFileSync(journalValidations(), 'utf8');
    const refus = { statut: 409, json: { erreurs: ['cas-01 : déjà approuvé'] } };
    expect(await poster('/api/cas/cas-01/approuver')).toEqual(refus);
    expect(await poster('/api/cas/cas-01/rejeter', { motif: 'Trop tard' })).toEqual(refus);
    expect(readFileSync(journalValidations(), 'utf8')).toBe(journal);
  });

  it('sérialise approbations, rejets et réinitialisations concurrents', async () => {
    const reponses = await Promise.all(
      Array.from({ length: 24 }, (_, i) => {
        if (i % 3 === 0) return poster('/api/cas/cas-01/approuver');
        if (i % 3 === 1) return poster('/api/cas/cas-01/rejeter', { motif: `Refus ${i}` });
        return poster('/api/demo/reinitialiser');
      }),
    );
    for (const { statut } of reponses) expect([200, 409]).toContain(statut);

    // Quel que soit l'ordre d'arrivée : au plus une décision, et des fiches en accord avec elle.
    const { journal } = await lireEtat();
    expect(journal.length).toBeLessThanOrEqual(1);
    const { statut } = await lireDossier('cas-01');
    expect(existsSync(path.join(outputDir, 'emails/cas-01.json'))).toBe(statut === 'approuve');
  });

  it('n’accepte qu’une approbation sur deux simultanées', async () => {
    const reponses = await Promise.all([1, 2].map(() => poster('/api/cas/cas-01/approuver', {})));
    expect(reponses.map((r) => r.statut).sort()).toEqual([200, 409]);
    expect((await lireEtat()).journal).toHaveLength(1);
  });

  it('trace la décision modifiée et garde la proposition initiale', async () => {
    const { statut, json } = await poster('/api/cas/cas-11/approuver', {
      modifications: { type_action: 'PROCEDURE_RETRACTATION' },
    });
    expect(statut).toBe(200);
    expect(json.validation.decision_modifiee.type_action).toBe('PROCEDURE_RETRACTATION');
    expect(json.dossier.proposition.decision.type_action).toBe('REFUS_HORS_POLITIQUE');
    expect(json.dossier.fiches.email.decision.type_action).toBe('PROCEDURE_RETRACTATION');
  });

  it('bloque cas-30 avec le motif du doublon, sans passer par controler', async () => {
    const { statut, json } = await poster('/api/cas/cas-30/approuver', {
      modifications: { type_action: 'PRISE_EN_CHARGE_GARANTIE', suggestion_logistique: true },
    });
    expect(statut).toBe(422);
    expect(json.erreurs).toEqual(['Suggestion logistique : interdite, remplacement déjà expédié (SAV-2026-131)']);
    rienEcrit();
  });

  it('refuse une saisie mal formée', async () => {
    const approuver = async (modifications: unknown) =>
      (await poster('/api/cas/cas-01/approuver', { modifications })).statut;
    expect(await approuver({ categorie: 'INCONNUE' })).toBe(422);
    expect(await approuver({ champs_manquants: [] })).toBe(422);
    expect(await approuver(null)).toBe(400);
    rienEcrit();
  });
});

describe('POST /api/cas/:id/rejeter', () => {
  it('journalise le motif sans créer de fiche, puis refuse toute autre décision', async () => {
    const { statut, json } = await poster('/api/cas/cas-05/rejeter', { motif: '  Ton à revoir  ' });
    expect(statut).toBe(200);
    expect(json).toMatchObject({
      validation: { statut: 'REJECTED', motif: 'Ton à revoir' },
      dossier: { statut: 'refuse', fiches: { email: null, logistique: null } },
    });
    expect((await lireEtat()).journal).toEqual([json.validation]);
    expect((await poster('/api/cas/cas-05/rejeter', { motif: 'Encore' })).statut).toBe(409);
    expect((await poster('/api/cas/cas-05/approuver')).statut).toBe(409);
  });

  it.each([
    ['sans corps', undefined, 'Motif : obligatoire'],
    ['absent', {}, 'Motif : obligatoire'],
    ['vide', { motif: '' }, 'Motif : motif vide'],
    ['blanc', { motif: ' \n ' }, 'Motif : motif vide'],
    ['d’un autre type', { motif: 12 }, 'Motif : texte attendu'],
    ['de 501 caractères', { motif: 'x'.repeat(501) }, 'Motif : 500 caractères maximum'],
  ])('exige un motif valide : %s', async (_nom, corps, erreur) => {
    expect(await poster('/api/cas/cas-05/rejeter', corps)).toEqual({ statut: 422, json: { erreurs: [erreur] } });
    rienEcrit();
  });
});

describe('validateur', () => {
  const [conseiller, superviseur] = VALIDATEURS;

  it('est tracé au journal, à l’approbation comme au rejet, mais pas dans les fiches', async () => {
    const approbation = await poster('/api/cas/cas-01/approuver', { validateur: conseiller });
    expect(approbation.statut).toBe(200);
    expect(approbation.json.validation.validateur).toBe(conseiller);
    expect(approbation.json.dossier.fiches.email).not.toHaveProperty('validateur');
    const rejet = await poster('/api/cas/cas-05/rejeter', { motif: 'Ton à revoir', validateur: superviseur });
    expect(rejet.statut).toBe(200);
    const { journal } = await lireEtat();
    expect(journal.map((v: { validateur: string }) => v.validateur)).toEqual([conseiller, superviseur]);
  });

  it('reste absent du journal s’il n’est pas fourni', async () => {
    const { statut, json } = await poster('/api/cas/cas-01/approuver', {});
    expect(statut).toBe(200);
    expect(json.validation).not.toHaveProperty('validateur');
  });

  it.each(['Inconnu', '', ` ${conseiller}`, conseiller.toLowerCase(), null, 12, [conseiller]])(
    'est refusé en français hors de la liste fermée, sans rien écrire : %j',
    async (validateur) => {
      const refus = {
        statut: 422,
        json: { erreurs: [`validateur : valeur invalide, attendu : ${VALIDATEURS.join(', ')}`] },
      };
      expect(await poster('/api/cas/cas-01/approuver', { validateur })).toEqual(refus);
      expect(await poster('/api/cas/cas-01/rejeter', { motif: 'Non', validateur })).toEqual(refus);
      rienEcrit();
    },
  );

  it('n’est pas attendu par le contrôle préalable', async () => {
    expect(await poster('/api/cas/cas-01/controler', { validateur: conseiller })).toEqual({
      statut: 400,
      json: { erreurs: ['champ non autorisé : validateur'] },
    });
  });
});

describe('POST /api/demo/reinitialiser', () => {
  it('efface les décisions, renvoie le nouvel état et permet de rejouer', async () => {
    await poster('/api/cas/cas-01/approuver');
    await poster('/api/cas/cas-05/rejeter', { motif: 'Non' });
    const { statut, json } = await poster('/api/demo/reinitialiser');
    expect(statut).toBe(200);
    expect(json.journal).toEqual([]);
    expect(json.dossiers.every((d: { statut: string }) => d.statut === 'en_attente')).toBe(true);
    expect(json).toEqual(await lireEtat());
    rienEcrit();
    expect((await poster('/api/cas/cas-01/approuver')).statut).toBe(200);
  });
});
