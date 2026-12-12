// Seconde revue de L1086 (bd07e2a9, non conforme, et second avis Codex) : un scénario par défaut relevé.
//  M1 : un canvas réellement visible passait pour « couvert » (il fallait 32 px de canvas autour de chaque point) : une petite légende en canvas, un canvas
//       hors de la fenêtre ou en visibility: hidden faisaient écarter la capture d'un Chrome joint qui dessinait la carte, refaite en SwiftShader sans comparaison.
//  M2 : elementFromPoint ne voit pas un calque en pointer-events: none (cartouche de validité d'AetherWX en mobile, voile opaque bicolore) : ses pixels étaient
//       comptés comme ceux du canvas, une carte vide était dite « dessinée ».
//  Codex : une page HTTP 404/503 sans canvas reçue par le Chrome distant passait pour une capture réussie ; la reprise effaçait les PNG du Chrome joint avant de
//       savoir si elle ferait mieux ; l'empreinte du banc était lue avant --attendre.
//  m1 : une erreur du fichier --etapes était imputée au Chrome joint ; m2 : l'image du Chrome joint était perdue quand la reprise ratait cette largeur.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as serveurHttp, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bench } from '../src/bench/cli.js';
import { ARGS_WEBGL, cheminsPlaywright, envSansAffichage, main } from '../scripts/ecran.mjs';
import { ioTest } from './cli.test.js';
import { factice } from './ecran-factice.js';
import { dossierTemp, redirigerTmp } from './temp.js';

// Correctif de publication 3.2.0, revue du 11-12 : Chromium lancé par la recette (profil, artefacts) écrit dans un dossier temporaire de ce fichier
// (redirigerTmp, v2/test/temp.ts : supprimé à sa fin dans la suite racine comme dans celle de v2/, TMPDIR, TEMP et TMP rendus), jamais dans la racine
// temporaire de la suite (la garde de test/global-setup.ts les comptait comme restes).
redirigerTmp('ecran-tmp-');

const FIX = join(import.meta.dirname, 'fixtures', 'ecran');
const CDP = 'http://127.0.0.1:9222', NOM_CDP = `Chrome par CDP ${CDP}`;

// L'app des tests à Playwright factice : 200 partout, 404 sous /absent (la recette, elle, reçoit ce que ce serveur répond).
let app: Server, URL_APP = '';
beforeAll(async () => { app = serveurHttp((q, r) => { r.writeHead(q.url === '/absent' ? 404 : 200).end('ok'); }); await new Promise<void>((ok) => app.listen(0, '127.0.0.1', ok)); URL_APP = `http://127.0.0.1:${(app.address() as { port: number }).port}/`; });
afterAll(() => app.close());

async function jouer(d: string, argv: string[], sortie = dossierTemp('ecran-revue2-sortie-')) {
  const lignes: string[] = [];
  const code = await main(['--url', URL_APP, '--largeurs', '1440,390', '--pause', '0', '--sortie', sortie, ...argv],
    { env: { ...process.env, CADENCE_PORT: '', CADENCE_CDP: '' }, out: (l: string) => lignes.push(l), chemins: [d], ici: dossierTemp('ecran-revue2-ici-') });
  return { code, texte: lignes.join('\n'), lignes, sortie };
}
const lire = (sortie: string, f: string) => readFileSync(join(sortie, f), 'utf8');

describe('M1 / Codex — la reprise ne remplace une capture du Chrome joint que par une capture qui dessine plus (revue du 11-12 : à égalité, celle du Chrome joint reste)', () => {
  it('scénario de la revue : le Chrome joint dessine la carte, un petit canvas reste uniforme ; la reprise ne dessine pas la carte : les captures du Chrome joint restent', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200/9000+1/40', 'ok:180/2500+1/40'] }, lance: { gl: 'SwiftShader', pages: ['ok:1/9000+12/40', 'ok:1/2500+12/40'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(pw.journal.filter((x) => x === 'launch')).toHaveLength(1); // la reprise a bien été tentée
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^cdp 1440/);
    expect(lire(r.sortie, 'ecran-390.png')).toMatch(/^cdp 390/);
    expect(r.texte).toContain(`ecran-1440.png · canvas 1440×900 dessiné (200 couleurs) · ⚠ canvas 200×24 uniforme : rien n'y est dessiné · capture du ${NOM_CDP} gardée (la reprise en Chromium sans tête y dessine moins)`);
    expect(r.texte).not.toMatch(/canvas 1440×900 uniforme/); // la ligne de la capture écartée n'est pas dite
    // revue du 11-12 : toutes les captures écrites sont celles du Chrome joint : la ligne du navigateur le nomme, lui, et ne le dit pas « écarté »
    expect(r.lignes[1]).toBe(`ecran : ${NOM_CDP}, WebGL ANGLE (repris en Chromium sans tête de ${d} après sa capture (2 canvas non dessinés) : aucune capture de la reprise retenue)`);
    expect(r.texte).not.toContain('écarté');
    expect(r.lignes.filter((l) => /^ecran : .*WebGL /.test(l))).toHaveLength(1); // une seule ligne de navigateur
    expect(readdirSync(r.sortie).sort()).toEqual(['ecran-1440.png', 'ecran-390.png', 'ecran-app.log']); // rien de côté ne reste
  });

  // Revue du 11-12 : ce test attendait la reprise à 390 px, « 2500 contre 2500 : à égalité, la reprise » ; à surface égale rien ne dit que la reprise montre
  // la même chose (ici elle a perdu le petit canvas) : la capture du Chrome joint reste. La reprise ne remplace que si elle dessine plus, d'un point au moins.
  it('l\'autre côté : la reprise dessine plus (un point suffit) : ses captures remplacent celles du Chrome joint, sans mention, et le Chrome joint est dit écarté', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200/9000+1/40', 'ok:180/2500+1/40'] }, lance: { gl: 'SwiftShader', pages: ['ok:150/9000+12/40', 'ok:150/2501'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^lancé 1440/); // 9040 points dessinés contre 9000
    expect(lire(r.sortie, 'ecran-390.png')).toMatch(/^lancé 390/); // 2501 contre 2500
    expect(r.texte).not.toContain('gardée');
    expect(r.lignes[1]).toBe(`ecran : Chromium sans tête de ${d}, WebGL SwiftShader (avant : ${NOM_CDP} : écarté après sa capture (2 canvas non dessinés))`);
    expect(readdirSync(r.sortie).sort()).toEqual(['ecran-1440.png', 'ecran-390.png', 'ecran-app.log']);
  });

  it('revue du 11-12 : à surface égale, la capture du Chrome joint reste — la reprise a les mêmes points dessinés mais plus le petit canvas', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200/9000+1/40', 'ok:180/2500+1/40'] }, lance: { gl: 'SwiftShader', pages: ['ok:150/9000', 'ok:150/2500'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^cdp 1440/); // 9000 contre 9000
    expect(lire(r.sortie, 'ecran-390.png')).toMatch(/^cdp 390/); // 2500 contre 2500
    expect(r.texte).toContain(`ecran-390.png · canvas 390×844 dessiné (180 couleurs) · ⚠ canvas 200×24 uniforme : rien n'y est dessiné · capture du ${NOM_CDP} gardée (la reprise en Chromium sans tête n'y dessine pas plus)`);
    expect(r.texte).not.toContain('y dessine moins'); // « moins » ne se dit que d'une reprise qui dessine moins
    expect(r.texte).not.toMatch(/dessiné \(150 couleurs\)/); // la ligne de la capture non retenue n'est pas dite
    expect(readdirSync(r.sortie).sort()).toEqual(['ecran-1440.png', 'ecran-390.png', 'ecran-app.log']);
  });

  it('revue du 11-12 : rien de dessiné des deux côtés (0 contre 0) : la capture du Chrome joint reste, avec son ⚠', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:1/9000', 'ok:1/2500'] }, lance: { gl: 'SwiftShader', pages: ['ok:1/9000', 'ok:1/2500'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^cdp 1440/);
    expect(r.lignes.filter((l) => l.includes(`⚠ canvas`) && l.endsWith(`capture du ${NOM_CDP} gardée (la reprise en Chromium sans tête n'y dessine pas plus)`))).toHaveLength(2);
  });

  it('largeur par largeur : 1440 gardée du Chrome joint (la reprise y dessine moins), 390 prise à la reprise (le Chrome joint n\'y dessinait rien)', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200/9000', 'ok:1/2500'] }, lance: { gl: 'SwiftShader', pages: ['ok:1/9000', 'ok:90/2500'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^cdp 1440/);
    expect(lire(r.sortie, 'ecran-390.png')).toMatch(/^lancé 390/);
    expect(r.lignes.filter((l) => l.includes('gardée ('))).toHaveLength(1);
    expect(r.texte).toMatch(/ecran-390\.png · canvas 390×844 dessiné \(90 couleurs\)$/m);
    // revue du 11-12 : une capture du Chrome joint est gardée : il n'est pas « écarté », il est « repris », et la largeur gardée est dite
    expect(r.lignes[1]).toBe(`ecran : Chromium sans tête de ${d}, WebGL SwiftShader (avant : ${NOM_CDP} : repris après sa capture (1 canvas non dessiné), sa capture gardée à 1440 px)`);
    expect(r.texte).not.toContain('écarté');
  });

  it('Codex / m2 : fiche dessinée à 1440 par le Chrome joint, canvas vide à 390 ; la reprise échoue à 1440 : les deux captures du Chrome joint restent, code 0', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200', 'ok:1'] }, lance: { gl: 'SwiftShader', pages: ['goto'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^cdp 1440/);
    expect(lire(r.sortie, 'ecran-390.png')).toMatch(/^cdp 390/);
    expect(r.texte).toContain(`ecran-1440.png · canvas 1440×900 dessiné (200 couleurs) · capture du ${NOM_CDP} gardée (la reprise : 1440 px en échec : page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4200/)`);
    expect(r.texte).toContain(`ecran-390.png · ⚠ canvas 390×844 uniforme : rien n'y est dessiné · capture du ${NOM_CDP} gardée (la reprise : 1440 px en échec`);
    expect(r.texte).not.toMatch(/^ecran : 1440 px en échec/m); // aucune largeur ne manque : pas de ligne d'échec, la raison est sur chaque capture gardée
    expect(readdirSync(r.sortie).sort()).toEqual(['ecran-1440.png', 'ecran-390.png', 'ecran-app.log']);
  });

  it('une largeur que ni le Chrome joint ni la reprise n\'ont : code 5, l\'échec de la reprise ; la capture du Chrome joint de l\'autre largeur reste', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200', 'goto'] }, lance: { gl: 'SwiftShader', pages: ['goto'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code).toBe(5);
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^cdp 1440/);
    expect(existsSync(join(r.sortie, 'ecran-390.png'))).toBe(false);
    expect(r.lignes.at(-1)).toBe('ecran : 1440 px en échec : page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4200/');
  });
});

describe('M1 — un canvas que la capture ne peut pas montrer n\'est pas jugé', () => {
  it('canvas hors de la fenêtre ou caché, par CDP : ni « couvert », ni ⚠, ni reprise', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200+hors+cache', 'ok:200+hors'] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('ecran-1440.png · canvas 1440×900 dessiné (200 couleurs) · canvas 200×24 hors de la fenêtre : non jugé · canvas 200×24 caché (visibility ou opacity) : non jugé');
    expect(r.texte).not.toMatch(/⚠|couvert|écarté/);
    expect(pw.journal).not.toContain('launch');
  });
  it('l\'autre côté : un canvas jugé et uniforme, lui, déclenche toujours la reprise', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200+1'] }, lance: { gl: 'SwiftShader', pages: [] } });
    await jouer(d, ['--cdp', CDP]);
    expect(pw.journal).toContain('launch');
  });
  it('une page sans canvas : une capture sans mention, aucune reprise', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:', 'ok:'] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code).toBe(0);
    expect(r.texte).toMatch(/ecran-1440\.png$/m);
    expect(pw.journal).not.toContain('launch');
  });
});

describe('Codex — une page en erreur HTTP dans le navigateur alors que la recette reçoit l\'app', () => {
  it('le Chrome distant reçoit un 503 sans canvas : écarté avec les deux statuts, reprise en SwiftShader', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['http:503'] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain(`(avant : ${NOM_CDP} : écarté après sa capture (1440 px en échec : HTTP 503 dans ce navigateur, 200 depuis la recette au même moment : il ne reçoit pas la page de l'app))`);
    expect(lire(r.sortie, 'ecran-1440.png')).toMatch(/^lancé 1440/);
  });
  it('sans CDP, un 404 que la recette ne reçoit pas : code 5, aucune capture', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['http:404'] } });
    const r = await jouer(d, []);
    expect(r.code).toBe(5);
    expect(r.lignes.at(-1)).toBe('ecran : 1440 px en échec : HTTP 404 dans ce navigateur, 200 depuis la recette au même moment : il ne reçoit pas la page de l\'app');
    expect(readdirSync(r.sortie)).toEqual(['ecran-app.log']);
  });
  it('donnée périmée : l\'app répondait au départ puis tombe avant la capture : le message ne prétend pas que la recette la reçoit encore', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['http:502'] } });
    const tombe = serveurHttp((_q, r) => r.end('ok')); await new Promise<void>((ok) => tombe.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${(tombe.address() as { port: number }).port}/`, lignes: string[] = [];
    // l'app s'arrête dès que la recette l'a vue répondre : --etapes n'est pas joué (échec avant), c'est `out` qui la ferme à la ligne « répond »
    const code = await main(['--url', url, '--largeurs', '1440', '--pause', '0', '--sortie', dossierTemp('ecran-revue2-sortie-')],
      { env: { ...process.env, CADENCE_PORT: '', CADENCE_CDP: '' }, out: (l: string) => { lignes.push(l); if (l.includes('répond (')) { tombe.close(); tombe.closeAllConnections(); } }, chemins: [d], ici: dossierTemp('ecran-revue2-ici-') });
    expect(code).toBe(5);
    expect(lignes.at(-1)).toBe('ecran : 1440 px en échec : HTTP 502 dans ce navigateur, et l\'app ne répond plus à la recette');
  });
  it('l\'autre côté : la recette reçoit elle aussi un 404 (la page d\'erreur EST la page demandée) : capturée ; et un 399 du navigateur n\'est pas une erreur', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['http:404', 'http:404'] } });
    const r = await jouer(d, ['--chemin', '/absent']);
    expect(r.code, r.texte).toBe(0);
    const s = factice({ lance: { gl: 'SwiftShader', pages: ['http:399', 'http:400'] } });
    const t = await jouer(s.d, []);
    expect(t.texte).toMatch(/ecran-1440\.png · canvas/);
    expect(t.lignes.at(-1)).toMatch(/^ecran : 390 px en échec : HTTP 400 dans ce navigateur/);
  });
});

describe('m1 — un échec du fichier --etapes est nommé comme tel', () => {
  const etapes = (corps: string) => { const f = join(dossierTemp('ecran-revue2-etapes-'), 'etapes.mjs'); writeFileSync(f, corps); return f; };
  const DELAI = 'throw new Error(\'page.waitForSelector: Timeout 60000ms exceeded.\\nCall log\')';
  it('sélecteur faux : même échec par CDP puis en SwiftShader : code 5, et la ligne renvoie d\'abord au fichier --etapes, pas au navigateur', async () => {
    const f = etapes(`export default async () => { ${DELAI}; };`);
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: [] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP, '--etapes', f]);
    expect(r.code).toBe(5);
    expect(r.texte).toContain(`écarté après sa capture (1440 px en échec : --etapes ${f} : page.waitForSelector: Timeout 60000ms exceeded.)`);
    expect(r.lignes.at(-1)).toBe(`ecran : 1440 px en échec : --etapes ${f} : page.waitForSelector: Timeout 60000ms exceeded. — même échec dans le ${NOM_CDP} et en Chromium sans tête : regarde d'abord le fichier --etapes (sélecteur, attente), le navigateur n'explique pas l'écart`);
  });
  it('l\'autre côté : les étapes n\'échouent que dans le Chrome joint (la carte n\'y est pas) : reprise réussie, code 0, rien n\'accuse le fichier', async () => {
    const f = etapes(`export default async (page) => { if (page.navigateur === 'cdp') ${DELAI}; };`);
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: [] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP, '--etapes', f]);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain(`écarté après sa capture (1440 px en échec : --etapes ${f} : page.waitForSelector`);
    expect(r.texte).not.toContain('regarde d\'abord');
  });
  it('un échec hors des étapes (page.goto) ne porte pas « --etapes », même avec un fichier d\'étapes', async () => {
    const f = etapes('export default async () => {};');
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['goto'] } });
    const r = await jouer(d, ['--etapes', f]);
    expect(r.lignes.at(-1)).toBe('ecran : 1440 px en échec : page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4200/');
  });
  it('fichier d\'étapes absent, ou sans fonction exportée par défaut : code 2 avant tout navigateur, rien d\'écrit', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE', pages: [] }, lance: { gl: 'SwiftShader', pages: [] } });
    const absent = join(dossierTemp('ecran-revue2-etapes-'), 'absent.mjs');
    const a = await jouer(d, ['--cdp', CDP, '--etapes', absent]);
    expect(a.code).toBe(2);
    expect(a.texte).toMatch(new RegExp(`^ecran : --etapes ${absent} illisible : `));
    const b = await jouer(d, ['--cdp', CDP, '--etapes', etapes('export const etapes = 1;')]);
    expect(b.code).toBe(2);
    expect(b.texte).toContain('illisible : aucune fonction exportée par défaut');
    expect(pw.journal).toEqual([]);
    expect(readdirSync(a.sortie)).toEqual([]);
  });
});

describe('le message d\'échec dit vrai quand le lien tombe après l\'écriture de la capture', () => {
  it('sans CDP : le PNG écrit dont les canvas n\'ont pas pu être examinés est retiré, et la ligne le dit', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['ok:200', 'apres'] } });
    const r = await jouer(d, []);
    expect(r.code).toBe(5);
    expect(r.lignes.at(-1)).toBe('ecran : 390 px en échec : Target page, context or browser has been closed — capture écrite puis retirée : ses canvas n\'ont pas pu être examinés');
    expect(readdirSync(r.sortie).sort()).toEqual(['ecran-1440.png', 'ecran-app.log']);
  });
  it('l\'autre côté : un échec avant l\'écriture ne parle pas de capture retirée', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['goto'] } });
    expect((await jouer(d, [])).texte).not.toContain('retirée');
  });
});

describe('Codex — l\'empreinte du banc est relue après --attendre', () => {
  const g = (d: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, encoding: 'utf8' }).trim();
  const depot = (git: boolean) => {
    const d = dossierTemp('ecran-revue2-depot-');
    for (const [f, x] of [['v2/src/a.ts', 'a'], ['v2/briefs/b.md', 'b'], ['v2/scripts/ecran.mjs', 'r1']]) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), x); }
    if (git) { g(d, 'init', '-q'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'base'); }
    return d;
  };
  const lancer = async (repo: string, pendant: () => void) => {
    const racine = dossierTemp('ecran-revue2-banc-');
    writeFileSync(join(racine, 'bras.yaml'), 'A: { modele: opus, brief: a.md }\ncadence-run: { modele: opus, brief: b.md }\n');
    const x = ioTest({ BENCH_ROOT: racine, CADENCE_HOME: join(dossierTemp('ecran-revue2-vide-'), 'absent') });
    x.now = () => new Date('2026-11-27T07:01:00Z');
    const charges = [[30], [5]];
    const code = await bench(['mecanique', '--attendre', '5'], x, repo, { coeurs: 32, charge: () => charges.shift() ?? [5], dormir: async () => { pendant(); } });
    return { code, erreurs: x.erreurs.join('\n'), sortie: x.sortie.join('\n') };
  };
  it('le dépôt gagne ses commits pendant l\'attente : le banc est jugé sur l\'empreinte d\'après (plus « empreinte inconnue », lue avant)', async () => {
    const d = depot(false);
    const r = await lancer(d, () => { g(d, 'init', '-q'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'recette commitée pendant l\'attente'); });
    expect(r.sortie).toContain('banc mécanique : la machine est libre, départ');
    expect(r.code).toBe(2);
    expect(r.erreurs).toBe('bench refusé : v2/dist/cli.js absent : lancer « npm run build » dans v2'); // le refus suivant : l'empreinte d'après l'attente est connue
  });
  it('l\'autre côté : le dépôt lisible avant l\'attente ne l\'est plus après : « empreinte inconnue », jamais celle d\'avant', async () => {
    const d = depot(true);
    const r = await lancer(d, () => rmSync(join(d, '.git'), { recursive: true, force: true }));
    expect(r.erreurs).toBe('bench refusé : empreinte inconnue (pas de dépôt git)');
  });
});

// Navigateur réel : la recette sur les pages de la revue (petite légende en canvas, calques en pointer-events: none), en SwiftShader puis par CDP.
const npx = join(process.env.HOME ?? '/', '.npm', '_npx');
const ps = (() => { try { return execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n'); } catch { return []; } })();
const chemins = cheminsPlaywright(process.cwd(), process.env, ps, existsSync(npx) ? readdirSync(npx).map((x) => join(npx, x, 'node_modules', 'playwright')) : []).filter((c) => existsSync(c));
const portLibre = () => new Promise<number>((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });
type Nav = { close: () => Promise<void> };
const lancerChromium = async (args: string[]): Promise<{ nav: Nav; chemin: string } | null> => {
  for (const c of chemins) { try { return { nav: await createRequire(join(c, 'package.json'))(c).chromium.launch({ headless: true, args, env: envSansAffichage() }), chemin: c }; } catch { /* paquet suivant */ } }
  return null;
};
const sonde = await (async () => { // sous un TMPDIR à elle : un lancement raté laisse ses dossiers playwright-* dans os.tmpdir() (porte du 11-12)
  const tmp = process.env.TMPDIR; process.env.TMPDIR = dossierTemp('ecran-revue2-sonde-');
  try { const s = await lancerChromium(ARGS_WEBGL); await s?.nav.close(); return s?.chemin; } finally { if (tmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmp; }
})();

describe.skipIf(!sonde)('seconde revue L1086 — navigateur réel', () => {
  const recette = async (argv: string[]) => {
    const lignes: string[] = [], sortie = dossierTemp('ecran-revue2-reel-');
    const code = await main(['--commande', `node ${join(FIX, 'serveur.mjs')} {{PORT}}`, '--url', 'http://127.0.0.1:{{PORT}}/', '--largeurs', '800', '--pause', '300',
      '--sortie', sortie, ...argv], { env: { ...process.env, CADENCE_PORT: '', CADENCE_CDP: '' }, out: (l: string) => lignes.push(l), chemins: [sonde!], ici: dossierTemp('ecran-revue2-ici-') });
    return { code, texte: lignes.join('\n'), sortie };
  };

  it('M1 : carte dessinée et petite légende en canvas (200×24) : les deux « dessiné », aucun « couvert » ; canvas hors de la fenêtre et caché : non jugés', async () => {
    const r = await recette(['--chemin', '/legende.html#globe']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toMatch(/canvas 800×900 dessiné \(\d+\+? couleurs\) · canvas 200×24 dessiné \(\d+\+? couleurs\) · canvas 60×40 hors de la fenêtre : non jugé · canvas 50×50 caché \(visibility ou opacity\) : non jugé$/m);
    expect(r.texte).not.toMatch(/⚠|couvert/);
  }, 120_000);

  it('M1, l\'autre côté : un petit canvas opaque que rien ne dessine est « uniforme » (plus « couvert »), une carte vide aussi, la légende reste « dessinée »', async () => {
    const r = await recette(['--chemin', '/legende.html#vide']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('⚠ canvas 800×900 uniforme : rien n\'y est dessiné · canvas 200×24 dessiné');
    expect(r.texte).toContain('⚠ canvas 120×30 uniforme : rien n\'y est dessiné');
    expect(r.texte).not.toContain('couvert');
  }, 120_000);

  it('M2 : carte vide sous un cartouche et un bloc en pointer-events: none (dont un positionné avant le canvas) : « uniforme », jamais « dessiné » ; la même carte dessinée : « dessiné »', async () => {
    const vide = await recette(['--chemin', '/calque.html', '--largeurs', '390']);
    expect(vide.code, vide.texte).toBe(0);
    expect(vide.texte).toContain('⚠ canvas 390×844 uniforme : rien n\'y est dessiné');
    const globe = await recette(['--chemin', '/calque.html#globe', '--largeurs', '390']);
    expect(globe.texte).toMatch(/canvas 390×844 dessiné/);
    expect(globe.texte).not.toContain('⚠');
  }, 120_000);

  it('M2 (Codex) : voile opaque bicolore en pointer-events: none, par-dessus la carte même dessinée : « couvert », jamais « dessiné »', async () => {
    const r = await recette(['--chemin', '/calque.html#globe-voile']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('⚠ canvas 800×900 couvert : rien de lui n\'est visible sur la capture');
    expect(r.texte).not.toMatch(/canvas 800×900 dessiné/);
  }, 120_000);

  it('la mesure ne laisse aucune trace sur la capture écrite ni sur la page : même image avant et après, et le PNG montre la carte, pas le masque', async () => {
    const r = await recette(['--chemin', '/legende.html#globe', '--largeurs', '800,801']); // deux captures de la même page : la seconde vient d'une page neuve
    const octets = (l: number) => readFileSync(join(r.sortie, `ecran-${l}.png`));
    expect(r.texte).toMatch(/ecran-800\.png · canvas 800×900 dessiné/);
    expect(octets(800).length).toBeGreaterThan(5000); // un triangle en dégradé : un PNG d'aplat noir ou blanc (le masque) pèse quelques centaines d'octets
    expect(octets(801).length).toBeGreaterThan(5000);
  }, 120_000);

  it('scénario de la revue, par CDP : le Chrome joint dessine la carte et sa petite légende : gardé, aucune reprise en SwiftShader', async () => {
    const port = await portLibre(), chrome = await lancerChromium([...ARGS_WEBGL, `--remote-debugging-port=${port}`]);
    try {
      const r = await recette(['--chemin', '/legende.html#globe', '--cdp', `http://127.0.0.1:${port}`]);
      expect(r.code, r.texte).toBe(0);
      expect(r.texte).toMatch(new RegExp(`^ecran : Chrome par CDP http://127\\.0\\.0\\.1:${port}, WebGL `, 'm'));
      expect(r.texte).not.toMatch(/écarté|Chromium sans tête|⚠/);
      expect(r.texte).toMatch(/canvas 800×900 dessiné .* canvas 200×24 dessiné/);
    } finally { await chrome?.nav.close().catch(() => {}); }
  }, 120_000);
});
