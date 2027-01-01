import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RACINE_PROJET } from '../src/config.ts';
import { CHEMINS_DEMO, initialiserDemo } from '../src/demo/etat.ts';
import { LIBELLES_CODES } from '../src/demo/presenter.ts';
import { demarrerServeur } from '../src/demo/serveur.ts';
import type { ServeurDemo } from '../src/demo/serveur.ts';
import { CategorieSchema, NiveauMecontentementSchema, TypeActionSchema } from '../src/schemas/referentiel.ts';
import { VALIDATEURS } from '../src/schemas/journal.ts';
import { ModificationsSchema } from '../src/validation/dispatchSimule.ts';

const PUBLIC = path.join(RACINE_PROJET, 'src/demo/public');
const FICHIERS = ['app.css', 'app.js', 'index.html'] as const;
const lire = (nom: (typeof FICHIERS)[number]) => readFileSync(path.join(PUBLIC, nom), 'utf8');
const html = lire('index.html');
const js = lire('app.js');

/** Chaque interdit est accompagné d'exemples fautifs, qui prouvent que le motif les détecte. */
const INTERDITS: readonly { nom: string; motif: RegExp; fautifs: readonly string[] }[] = [
  {
    nom: 'insertion de HTML',
    motif: /innerHTML|outerHTML|insertAdjacentHTML|setHTML|srcdoc|createContextualFragment|DOMParser/i,
    fautifs: ['a.innerHTML = b', 'a["outerHTML"] = b', 'a.insertAdjacentHTML("beforeend", b)', 'a.setHTMLUnsafe(b)'],
  },
  {
    nom: 'document.write',
    motif: /document\s*(\.|\[\s*['"])\s*write/i,
    fautifs: ['document.write(a)', 'document.writeln(a)', 'document["write"](a)'],
  },
  {
    nom: 'exécution de texte',
    motif: /\beval\b|\bFunction\b|set(Timeout|Interval)\(\s*['"`]/,
    fautifs: ['eval(a)', 'new Function("a")', 'Function("a")()', 'setTimeout("a()", 1)'],
  },
  {
    nom: 'script inline',
    motif: /<script(?![^>]*\ssrc=)[^>]*>|<script[^>]*>\s*[^<\s]/i,
    fautifs: ['<script>a()</script>', '<script type="module">a()</script>', '<script src="/app.js">a()</script>'],
  },
  {
    nom: 'style inline',
    motif: /<style|\sstyle\s*=|\.style\b|['"]style['"]/i,
    fautifs: ['<style>a{}</style>', '<p style="color:red">', 'a.style.color = b', 'a.setAttribute("style", b)'],
  },
  {
    nom: 'gestionnaire inline',
    motif: /[\s"'/.]on[a-z]+\s*=(?!=)|['"]on[a-z]+['"]/,
    fautifs: ['<p onclick="a()">', '<img src="a"onerror=b>', 'a.onclick = b', 'a.setAttribute("onclick", b)'],
  },
  {
    nom: 'ressource externe',
    motif: /https?:|javascript:|['"(=]\s*\/\/|@import|url\(/i,
    fautifs: ['https://exemple.test/a.js', 'HTTP://a', 'src="//exemple.test"', '@import "a"', 'url(a.woff)', 'javascript:a()'],
  },
];

describe('fichiers de l’interface', () => {
  it('se limitent aux trois fichiers servis', () => {
    expect(readdirSync(PUBLIC).sort()).toEqual([...FICHIERS]);
  });

  it.each(INTERDITS)('sont sans $nom', ({ motif, fautifs }) => {
    for (const exemple of fautifs) expect(exemple).toMatch(motif);
    for (const nom of FICHIERS) expect(lire(nom)).not.toMatch(motif);
  });

  it('ne chargent que /app.css et /app.js', () => {
    const cibles = [...html.matchAll(/\s(?:src|href|action)\s*=\s*"([^"]*)"/g)].map(([, cible]) => cible);
    expect(cibles).toEqual(['/app.css', '/app.js']);
  });

  it('ont un JavaScript syntaxiquement valide', { timeout: 30_000 }, () => {
    const { status, stderr } = spawnSync(process.execPath, ['--check', path.join(PUBLIC, 'app.js')], { encoding: 'utf8' });
    expect(stderr).toBe('');
    expect(status).toBe(0);
  });
});

describe('cohérence de l’interface', () => {
  it('définit une seule fois chaque identifiant utilisé par app.js', () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
    const utilises = [...js.matchAll(/(?:parId|remplirListe)\('([^']+)'/g)].map(([, id]) => id);
    expect(utilises.length).toBeGreaterThan(20);
    expect(utilises.filter((id) => !ids.includes(id))).toEqual([]);
  });

  it.each([
    ['categorie', CategorieSchema.options],
    ['niveau_mecontentement', NiveauMecontentementSchema.options],
    ['type_action', TypeActionSchema.options],
  ] as const)('propose exactement les valeurs du schéma pour %s', (champ, valeurs) => {
    const liste = new RegExp(`<select[^>]*name="${champ}"[^>]*>(.*?)</select>`, 's').exec(html)?.[1] ?? '';
    expect([...liste.matchAll(/<option value="([^"]+)"/g)].map(([, valeur]) => valeur)).toEqual([...valeurs]);
  });

  it('nomme chaque code comme les motifs de blocage du serveur', () => {
    const options = [...html.matchAll(/<option value="([A-Z_]+)">([^<]+)</g)].map(([, code, nom]) => [code, nom]);
    expect(Object.fromEntries(options)).toEqual(LIBELLES_CODES);
  });

  it('prévoit sous chaque champ modifiable un rappel de la proposition, relié au champ', () => {
    for (const champ of Object.keys(ModificationsSchema.shape)) {
      expect(html).toContain(`<p id="propose-${champ}" class="propose" hidden>`);
      expect(html).toMatch(new RegExp(`name="${champ}"[^>]*aria-describedby="[^"]*\\bpropose-${champ}"`));
    }
  });

  it('propose exactement les validateurs acceptés par le serveur', () => {
    const liste = /<select id="validateur">(.*?)<\/select>/s.exec(html)?.[1] ?? '';
    expect([...liste.matchAll(/<option>([^<]+)<\/option>/g)].map(([, nom]) => nom)).toEqual([...VALIDATEURS]);
  });

  it('donne un badge à chaque valeur possible des champs classés', () => {
    const classes = [
      ...CategorieSchema.options.map((valeur) => `categorie-${valeur}`),
      ...NiveauMecontentementSchema.options.map((valeur) => `niveau_mecontentement-${valeur}`),
      ...[true, false].map((valeur) => `suggestion_logistique-${valeur}`),
    ];
    const css = lire('app.css');
    expect(classes.filter((classe) => !css.includes(`.${classe} {`))).toEqual([]);
  });

  it('édite les 5 champs autorisés, et eux seuls', () => {
    const formulaire = /<form id="form-modification".*?<\/form>/s.exec(html)?.[0] ?? '';
    const noms = [...formulaire.matchAll(/\sname="([^"]+)"/g)].map(([, nom]) => nom);
    expect(noms).toEqual(Object.keys(ModificationsSchema.shape));
  });

  it('présente le ruban, le client, le code, l’agent puis le journal, dans cet ordre', () => {
    const positions = ['file', 'colonne-client', 'colonne-code', 'colonne-proposition', 'journal'].map((id) =>
      html.indexOf(` id="${id}"`),
    );
    expect(positions).not.toContain(-1);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
  });

  it('limite le motif et la justification à 500 caractères, comme le serveur', () => {
    const limites = [...html.matchAll(/<textarea[^>]*maxlength="(\d+)"/g)].map(([, limite]) => limite);
    expect(limites).toEqual(['500', '500']);
    expect(js).toContain('LONGUEUR_MAX = 500');
  });
});

describe('interface servie par le vrai serveur', () => {
  let racine: string;
  let serveur: ServeurDemo;
  beforeAll(async () => {
    racine = mkdtempSync(path.join(tmpdir(), 'sav-public-'));
    initialiserDemo({ ...CHEMINS_DEMO, sortieDir: racine });
    // Sans publicDir : c'est le dossier par défaut, donc celui de `npm run demo`, qui est testé.
    serveur = await demarrerServeur({ port: 0, outputDir: racine });
  });
  afterAll(async () => {
    await serveur.fermer();
    rmSync(racine, { recursive: true, force: true });
  });

  it.each([
    ['/', 'index.html', 'text/html; charset=utf-8'],
    ['/app.css', 'app.css', 'text/css; charset=utf-8'],
    ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ] as const)('GET %s répond 200 avec son type et les en-têtes de sécurité', async (chemin, nom, type) => {
    const reponse = await fetch(`${serveur.url}${chemin}`);
    expect(reponse.status).toBe(200);
    expect(await reponse.text()).toBe(lire(nom));
    expect(reponse.headers.get('content-type')).toBe(type);
    expect(reponse.headers.get('x-content-type-options')).toBe('nosniff');
    expect(reponse.headers.get('content-security-policy')).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; " +
        "base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
  });
});
