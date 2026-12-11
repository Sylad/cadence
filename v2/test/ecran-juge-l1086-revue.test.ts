// Revue de L1086 (ab3ded7e, non conforme) : un scénario par défaut relevé.
//  M1 : un Chrome joint par CDP n'était validé que sur WebGL : s'il ne voyait pas l'app, perdait le lien ou ne dessinait pas, la recette sortait en échec
//       sans reprise en SwiftShader (bras compris, CADENCE_CDP leur passe aussi).
//  M2 : toutes les sorties d'une copie allaient sous le même nom : la capture de S2 écrasait la preuve de S1.
//  M3 : l'avertissement « le body d'une carte plein écran n'est jamais visible » n'était que dans le texte à recopier ; `--attendre body` attendait 60 s en silence.
//  Codex : « dessiné » se lisait sur une seconde capture, pas sur le PNG écrit ; une fiche ou un contrôle par-dessus un canvas vide passait pour un dessin.
//  m5 : le paragraphe des bras disait toujours « Chromium sans tête » ; m6 : juges.ts recalculait le chemin de la recette, l'empreinte ignorait ecran.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as serveurHttp, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ajouterBanc } from '../src/bench/ajouter.js';
import { depotGit } from '../src/bench/bilan.js';
import { empreinte, empreinteArbres } from '../src/bench/cli.js';
import { paragrapheEcran } from '../src/bench/ecran.js';
import { nonCommite } from '../src/bench/refus-complet.js';
import { ARGS_WEBGL, cheminsPlaywright, main, reserverNom } from '../scripts/ecran.mjs';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const FIX = join(import.meta.dirname, 'fixtures', 'ecran');

// Playwright factice : le comportement de chaque capture, navigateur par navigateur et largeur par largeur.
//  'ok:<n>' : capture écrite, n couleurs au canvas ; 'goto' : l'app hors de vue du navigateur ; 'apres' : le lien tombe après l'écriture du PNG ;
//  'attache' / 'absent' : --attendre échoue, l'élément étant dans la page ou non.
type Comp = string;
function factice(cfg: { cdp?: { gl: string | null; pages: Comp[] }; lance: { gl: string | null; pages: Comp[] } }) {
  const d = join(dossierTemp('ecran-revue-pw-'), 'playwright'); mkdirSync(d);
  writeFileSync(join(d, 'package.json'), '{ "name": "playwright", "main": "index.cjs" }');
  writeFileSync(join(d, 'index.cjs'), `const fs = require('fs'); exports.journal = []; exports.sources = []; exports.prises = 0; const cfg = ${JSON.stringify(cfg)};
const nav = (nom, c) => { let w = 0; return {
  close: async () => { exports.journal.push('close ' + nom); },
  newPage: async () => ({ close: async () => {}, evaluate: async () => c.gl }),
  newContext: async ({ viewport }) => { const comp = c.pages[w++] || 'ok:200'; let n = 0; exports.journal.push(nom + ' ' + viewport.width + ' ' + comp); return {
    close: async () => {},
    newPage: async () => (n++ === 0 ? {
      goto: async () => { if (comp === 'goto') throw new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4200/\\nCall log'); },
      waitForSelector: async () => { if (comp === 'attache' || comp === 'absent') throw new Error('page.waitForSelector: Timeout 60000ms exceeded.\\nCall log'); },
      $: async () => (comp === 'attache' ? {} : null),
      waitForTimeout: async () => {},
      evaluate: async () => [{ taille: viewport.width + '×' + viewport.height, pts: [[1, 1]] }],
      screenshot: async (o) => { const b = Buffer.from(nom + ' ' + viewport.width + (exports.prises++ ? ' #' + exports.prises : '')); if (o && o.path) fs.writeFileSync(o.path, b); return b; },
    } : { close: async () => {}, evaluate: async (_f, a) => { exports.sources.push(a.src); if (comp === 'apres') throw new Error('Target page, context or browser has been closed\\nlog');
      return [Number(comp.split(':')[1])]; } }),
  }; } }; };
exports.chromium = { launch: async () => { exports.journal.push('launch'); return nav('lancé', cfg.lance); },
  ${cfg.cdp ? 'connectOverCDP: async (u) => { exports.journal.push(\'cdp \' + u); return nav(\'cdp\', cfg.cdp); },' : ''} };`);
  return { d, pw: createRequire(join(d, 'package.json'))(d) as { journal: string[]; sources: string[] } };
}

let app: Server, URL_APP = '';
beforeAll(async () => { app = serveurHttp((_q, r) => r.end('ok')); await new Promise<void>((ok) => app.listen(0, '127.0.0.1', ok)); URL_APP = `http://127.0.0.1:${(app.address() as { port: number }).port}/`; });
afterAll(() => app.close());
const CDP = 'http://127.0.0.1:9222';

async function jouer(d: string, argv: string[], sortie = dossierTemp('ecran-revue-sortie-')) {
  const lignes: string[] = [];
  const code = await main(['--url', URL_APP, '--largeurs', '1440,390', '--pause', '0', '--sortie', sortie, ...argv],
    { env: { ...process.env, CADENCE_PORT: '', CADENCE_CDP: '' }, out: (l: string) => lignes.push(l), chemins: [d], ici: dossierTemp('ecran-revue-ici-') });
  return { code, texte: lignes.join('\n'), lignes, sortie };
}

describe('M1 — un Chrome joint par CDP qui rate sa capture : reprise en SwiftShader', () => {
  it('l\'app hors de vue du Chrome joint (tunnel, WSL ↔ Windows) : reprise en SwiftShader, code 0, le Chrome écarté nommé avec sa raison', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE (NVIDIA)', pages: ['goto'] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain(`ecran : Chromium sans tête de ${d}, WebGL SwiftShader (avant : Chrome par CDP ${CDP} : écarté après sa capture (1440 px en échec : page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4200/))`);
    expect(pw.journal).toEqual([`cdp ${CDP}`, 'cdp 1440 goto', 'close cdp', 'launch', 'lancé 1440 ok:200', 'lancé 390 ok:200', 'close lancé']);
    expect(r.texte).not.toContain('ecran : Chrome par CDP'); // une seule ligne de navigateur : celle des captures écrites
    expect(readFileSync(join(r.sortie, 'ecran-1440.png'), 'utf8')).toMatch(/^lancé 1440/);
  });

  it('le lien tombe après l\'écriture du PNG (390 px) : reprise ; aucune image du Chrome écarté ne reste, même là où la reprise échoue', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200', 'apres'] }, lance: { gl: 'SwiftShader', pages: ['ok:150', 'goto'] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code).toBe(5);
    expect(r.texte).toContain('écarté après sa capture (390 px en échec : Target page, context or browser has been closed)');
    expect(r.texte).toContain('ecran : 390 px en échec : page.goto: net::ERR_CONNECTION_REFUSED'); // l'échec dit est celui de la reprise, le dernier vrai
    expect(readFileSync(join(r.sortie, 'ecran-1440.png'), 'utf8')).toMatch(/^lancé 1440/);
    expect(existsSync(join(r.sortie, 'ecran-390.png'))).toBe(false); // le PNG du Chrome écarté, écrit avant la chute du lien, retiré
  });

  it('un canvas uniforme par CDP : reprise ; le canvas dessiné en SwiftShader est celui que dit la sortie', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:200', 'ok:1'] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain(`(avant : Chrome par CDP ${CDP} : écarté après sa capture (1 canvas non dessiné))`);
    expect(r.texte).toMatch(/ecran-390\.png · canvas 390×844 dessiné \(200 couleurs\)/);
    expect(r.texte).not.toContain('⚠');
    expect(pw.journal.filter((x) => x === 'launch')).toHaveLength(1);
  });

  it('un Chrome joint qui capture et dessine : gardé, aucun Chromium lancé', async () => {
    const { d, pw } = factice({ cdp: { gl: 'ANGLE', pages: [] }, lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code).toBe(0);
    expect(r.lignes[1]).toBe(`ecran : Chrome par CDP ${CDP}, WebGL ANGLE`);
    expect(pw.journal).not.toContain('launch');
  });

  it('sans CDP, un canvas uniforme ne relance rien : la sortie le dit (le juge relance une fois, puis « incertain »)', async () => {
    const { d, pw } = factice({ lance: { gl: 'SwiftShader', pages: ['ok:1'] } });
    const r = await jouer(d, []);
    expect(r.code).toBe(0);
    expect(r.texte).toContain('⚠ canvas 1440×900 uniforme');
    expect(pw.journal.filter((x) => x === 'launch')).toHaveLength(1);
  });

  it('reprise impossible (aucun Chromium avec WebGL) : la ligne du Chrome joint, ses captures, et pourquoi rien ne les a reprises', async () => {
    const { d } = factice({ cdp: { gl: 'ANGLE', pages: ['ok:1'] }, lance: { gl: null, pages: [] } });
    const r = await jouer(d, ['--cdp', CDP]);
    expect(r.code).toBe(0);
    expect(r.lignes[1]).toBe(`ecran : Chrome par CDP ${CDP}, WebGL ANGLE`);
    expect(r.texte).toContain('⚠ canvas 1440×900 uniforme');
    expect(r.texte).toContain(`ecran : Chrome par CDP ${CDP} : écarté après sa capture (1 canvas non dessiné), et aucun Chromium sans tête avec WebGL pour la reprendre (${d} : Chromium lancé, mais sans WebGL)`);
  });
});

describe('Codex — « dessiné » se lit sur le PNG écrit, aux points où le canvas est au premier plan', () => {
  it('les couleurs sont comptées sur les octets mêmes du PNG écrit, jamais sur une seconde prise', async () => {
    const { d, pw } = factice({ lance: { gl: 'SwiftShader', pages: [] } });
    const r = await jouer(d, ['--largeurs', '800']);
    expect(r.code).toBe(0);
    expect(pw.sources).toEqual([`data:image/png;base64,${readFileSync(join(r.sortie, 'ecran-800.png')).toString('base64')}`]);
  });
});

describe('M2 — une capture n\'en écrase jamais une autre', () => {
  it('deux sorties sous le même nom : la seconde prend S1-2, la preuve de la première reste', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: [] } });
    const sortie = dossierTemp('ecran-revue-noms-');
    const a = await jouer(d, ['--nom', 'S1'], sortie), b = await jouer(d, ['--nom', 'S1'], sortie);
    expect(a.texte).toContain(`ecran : ${join(sortie, 'S1-1440.png')} · canvas`);
    expect(b.texte).toContain(`ecran : ${join(sortie, 'S1-2-1440.png')} · canvas`);
    expect(readdirSync(sortie).sort()).toEqual(['S1-1440.png', 'S1-2-1440.png', 'S1-2-390.png', 'S1-2-app.log', 'S1-390.png', 'S1-app.log']);
    expect(readFileSync(join(sortie, 'S1-app.log'), 'utf8')).toContain('aucune commande');
  });

  it('deux recettes lancées ensemble dans le même dossier : deux préfixes, aucune image partagée', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: [] } });
    const sortie = dossierTemp('ecran-revue-ensemble-');
    const [a, b] = await Promise.all([jouer(d, [], sortie), jouer(d, [], sortie)]);
    const fichiers = (t: string) => [...t.matchAll(/ecran : (\S+\.png)/g)].map((m) => m[1]);
    expect(new Set([...fichiers(a.texte), ...fichiers(b.texte)]).size).toBe(4);
  });

  it('reserverNom : journal pris par une recette en cours → suivant ; captures d\'une recette d\'avant sans journal → suivant ; dossier vide → le nom donné', () => {
    const s = dossierTemp('ecran-revue-reserve-');
    expect(reserverNom(s, 'S1', [1440]).prefixe).toBe('S1');
    expect(reserverNom(s, 'S1', [1440]).prefixe).toBe('S1-2'); // S1-app.log existe : une autre recette l'a pris
    writeFileSync(join(s, 'S2-390.png'), 'ancien');
    const r = reserverNom(s, 'S2', [1440, 390]);
    expect(r.prefixe).toBe('S2-2');
    expect(existsSync(join(s, 'S2-app.log'))).toBe(false); // le journal du préfixe écarté ne reste pas
    writeFileSync(join(s, 'S3-800.png'), 'autre largeur');
    expect(reserverNom(s, 'S3', [1440]).prefixe).toBe('S3');
  });
});

describe('M3 — --attendre body d\'une carte plein écran', () => {
  it('élément dans la page mais jamais visible : la raison et le remède, pas seulement le délai', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['attache'] } });
    const r = await jouer(d, ['--attendre', 'body']);
    expect(r.code).toBe(5);
    expect(r.texte).toContain('ecran : 1440 px en échec : --attendre « body » est dans la page mais n\'y devient jamais visible (le body d\'une carte plein écran ne l\'est jamais)');
    expect(r.texte).toContain('state: \'attached\'');
  });
  it('élément absent : le délai de Playwright, tel quel', async () => {
    const { d } = factice({ lance: { gl: 'SwiftShader', pages: ['absent'] } });
    const r = await jouer(d, ['--attendre', '#carte']);
    expect(r.texte).toContain('ecran : 1440 px en échec : page.waitForSelector: Timeout 60000ms exceeded.');
    expect(r.texte).not.toContain('jamais visible');
  });
});

describe('Briefs des juges, paragraphe des bras, mesure.md d\'un banc frais', () => {
  const sorties = readFileSync(join(BRIEFS, 'juge-sorties.md'), 'utf8'), ecran = readFileSync(join(BRIEFS, 'juge-ecran.md'), 'utf8');
  it('M2 : une capture par sortie (--nom S<i>), la preuve cite le fichier que la recette a écrit', () => {
    expect(sorties).toContain('Une sortie, sa capture : `--nom S<i>` (S1 → `--nom S1`)');
    expect(sorties).toContain('"preuve":"captures-sorties-X/S1-1440.png,');
    expect(sorties).not.toContain('legende-1440.png');
    for (const t of [sorties, ecran]) expect(t).toContain('la recette n\'écrase jamais une capture');
  });
  it('M3 et M1 : le body d\'une carte, la reprise CDP, et la relance sur un code non nul, dans les deux briefs', () => {
    for (const t of [sorties, ecran]) {
      expect(t).toContain('jamais le `body` d\'une carte plein écran');
      expect(t).toContain('{ state: \'attached\' }');
      expect(t).toContain('une capture ratée ou un canvas vide par CDP est reprise d\'elle-même en SwiftShader');
      expect(t).toContain('« ⚠ canvas … couvert » ou un code de sortie non nul, relance-la une fois');
    }
  });
  it('m5 : le paragraphe des bras nomme le Chrome par CDP et le repli SwiftShader', () => {
    const p = paragrapheEcran();
    expect(p).toContain('le Chrome de la machine par CDP quand CADENCE_CDP est posé');
    expect(p).toContain('sinon Chromium sans tête avec le rendu WebGL logiciel (SwiftShader)');
    expect(p).not.toContain('ouvre Chromium sans tête');
  });
  it('M3 : la section Écran d\'un banc frais visible porte la recette et l\'avertissement du body', () => {
    const projet = dossierTemp('ecran-revue-projet-'), g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: projet, encoding: 'utf8' }).trim();
    g('init', '-q', '-b', 'main'); writeFileSync(join(projet, 'a.txt'), '1'); g('add', '.'); g('commit', '-qm', 'base');
    writeFileSync(join(projet, 'a.txt'), '2'); g('commit', '-qam', 'fix(L7): carte');
    const racine = dossierTemp('ecran-revue-racine-');
    const id = ajouterBanc({ racine, projetDir: projet, commits: [g('rev-parse', 'HEAD')], lot: 'L7', demande: 'd', install: 'true', tests: 'true', visible: true, taille: 'retouche' });
    const m = readFileSync(join(racine, 'secrets', id, 'mesure.md'), 'utf8');
    expect(m).toContain('à travers la recette posée à côté de la copie (`node <passe>/X.captures/ecran.mjs');
    expect(m).toContain('jamais `--attendre body` (le body d\'une carte plein écran n\'est jamais visible)');
  });
});

describe('m6 — l\'empreinte voit la recette d\'écran', () => {
  const depot = () => {
    const d = dossierTemp('ecran-revue-depot-'), g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, encoding: 'utf8' }).trim();
    const ecrire = (f: string, x: string) => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), x); };
    g('init', '-q'); ecrire('v2/src/a.ts', 'a'); ecrire('v2/briefs/b.md', 'b'); g('add', '.'); g('commit', '-qm', 'sans recette');
    return { d, g, ecrire };
  };
  it('un commit qui ne change que ecran.mjs change l\'empreinte, et le bilan le retrouve ; une empreinte d\'avant (sans la recette) garde son commit', () => {
    const { d, g, ecrire } = depot();
    const [c0, e0] = [g('rev-parse', 'HEAD'), empreinte(d)];
    ecrire('v2/scripts/ecran.mjs', 'r1'); g('add', '.'); g('commit', '-qm', 'recette');
    const [c1, e1] = [g('rev-parse', 'HEAD'), empreinte(d)];
    ecrire('v2/scripts/ecran.mjs', 'r2'); g('commit', '-qam', 'fix(L1086): recette');
    const [c2, e2] = [g('rev-parse', 'HEAD'), empreinte(d)];
    expect(new Set([e0, e1, e2]).size).toBe(3);
    const dep = depotGit(d);
    expect([dep.commitDe(e0), dep.commitDe(e1), dep.commitDe(e2)]).toEqual([c0, c1, c2]);
    // un passage relevé avant ce correctif, sur c2 : son empreinte (sans la recette) retrouve toujours un commit, le plus ancien de mêmes arbres, comme avant
    const ancienne = empreinteArbres([g('rev-parse', `${c2}:v2/src`), g('rev-parse', `${c2}:v2/briefs`)], undefined);
    expect(dep.commitDe(ancienne)).toBe(c0);
    expect(dep.commitsEntre(c1, c2)).toEqual([{ commit: `${c2.slice(0, 7)} fix(L1086): recette`, fichiers: ['v2/scripts/ecran.mjs'] }]);
  });
  it('empreinteArbres : sans recette, le calcul d\'avant ; chaque ligne `ls-tree` porte son chemin, la recette ne se confond pas avec les hooks', () => {
    const a = ['1'.repeat(40), '2'.repeat(40)], sha = '3'.repeat(40), h = `040000 tree ${sha}\tv2/hooks`, r = (x: string) => `100644 blob ${x}\tv2/scripts/ecran.mjs`;
    expect(empreinteArbres(a, h, undefined)).toBe(empreinteArbres(a, h));
    expect(empreinteArbres(a, '', undefined)).toBe(empreinteArbres(a, undefined)); // hooks absents : vide ou rien, comme avant
    expect(empreinteArbres(a, h, r('4'.repeat(40)))).not.toBe(empreinteArbres(a, h));
    expect(empreinteArbres(a, h, r('4'.repeat(40)))).not.toBe(empreinteArbres(a, h, r('5'.repeat(40))));
    expect(empreinteArbres(a, undefined, r(sha))).not.toBe(empreinteArbres(a, h)); // même sha, hooks contre recette : deux empreintes
  });
  it('une recette modifiée non commitée refuse le banc (l\'empreinte ne la voit pas)', () => {
    const { d, g, ecrire } = depot();
    ecrire('v2/scripts/ecran.mjs', 'r1'); g('add', '.'); g('commit', '-qm', 'recette');
    expect(nonCommite(d)).toBeNull();
    ecrire('v2/scripts/ecran.mjs', 'r2');
    expect(nonCommite(d)).toMatch(/v2\/scripts\/ecran\.mjs a des changements non commités[\s\S]*M v2\/scripts\/ecran\.mjs/);
  });
});

// Navigateur réel : la recette sur des pages de carte (contrôles, fiche à ombre portée, voile), et un Chrome joint dont le lien tombe pendant la capture.
const npx = join(process.env.HOME ?? '/', '.npm', '_npx');
const ps = (() => { try { return execFileSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).split('\n'); } catch { return []; } })();
const chemins = cheminsPlaywright(process.cwd(), process.env, ps, existsSync(npx) ? readdirSync(npx).map((x) => join(npx, x, 'node_modules', 'playwright')) : []).filter((c) => existsSync(c));
const portLibre = () => new Promise<number>((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)); }); });
type Nav = { close: () => Promise<void> };
const lancer = async (args: string[]): Promise<Nav | null> => {
  for (const c of chemins) { try { return await createRequire(join(c, 'package.json'))(c).chromium.launch({ headless: true, args }); } catch { /* paquet suivant */ } }
  return null;
};
const sonde = await lancer(ARGS_WEBGL);
await sonde?.close();

describe.skipIf(!sonde)('revue L1086 — navigateur réel', () => {
  const recette = async (argv: string[]) => {
    const lignes: string[] = [];
    const code = await main(['--commande', `node ${join(FIX, 'serveur.mjs')} {{PORT}}`, '--url', 'http://127.0.0.1:{{PORT}}/', '--largeurs', '800', '--pause', '300',
      '--sortie', dossierTemp('ecran-revue-reel-'), ...argv], { env: { ...process.env, CADENCE_PORT: '', CADENCE_CDP: '' }, out: (l: string) => lignes.push(l), chemins, ici: dossierTemp('ecran-revue-ici-') });
    return { code, texte: lignes.join('\n') };
  };
  it('carte vide sous ses contrôles et une fiche à ombre portée : « uniforme », jamais « dessiné » ; la même carte dessinée : « dessiné »', async () => {
    const vide = await recette(['--chemin', '/masque.html']);
    expect(vide.code, vide.texte).toBe(0);
    expect(vide.texte).toContain('⚠ canvas 800×900 uniforme : rien n\'y est dessiné');
    const globe = await recette(['--chemin', '/masque.html#globe']);
    expect(globe.texte).toMatch(/canvas 800×900 dessiné/);
  }, 120_000);
  it('canvas sous un voile opaque : « couvert », jamais « dessiné »', async () => {
    const r = await recette(['--chemin', '/couvert.html']);
    expect(r.code, r.texte).toBe(0);
    expect(r.texte).toContain('⚠ canvas 800×900 couvert : rien de lui n\'est visible sur la capture');
  }, 120_000);
  it('Chrome joint par CDP fermé pendant la capture : reprise en SwiftShader, globe dessiné, la chute du lien nommée', async () => {
    const port = await portLibre(), chrome = await lancer([...ARGS_WEBGL, `--remote-debugging-port=${port}`]);
    const g = globalThis as { __fermerChrome?: () => Promise<void> };
    g.__fermerChrome = () => chrome!.close();
    try {
      const r = await recette(['--chemin', '/globe.html', '--cdp', `http://127.0.0.1:${port}`, '--etapes', join(FIX, 'fermer.mjs')]);
      expect(r.code, r.texte).toBe(0);
      expect(g.__fermerChrome).toBeUndefined(); // le lien est bien tombé pendant la capture, après la sonde WebGL réussie
      expect(r.texte).toMatch(new RegExp(`Chromium sans tête de .*\\(avant : Chrome par CDP http://127\\.0\\.0\\.1:${port} : écarté après sa capture \\(800 px en échec : `));
      expect(r.texte).toMatch(/ecran-800\.png · canvas 800×900 dessiné/);
    } finally { g.__fermerChrome = undefined; await chrome?.close().catch(() => {}); }
  }, 120_000);
});
