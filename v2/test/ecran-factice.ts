// Playwright factice des tests de la recette d'écran (revues de L1086) : le comportement de chaque capture, navigateur par navigateur et largeur par largeur.
//  'ok:<canvas>+<canvas>…' : capture écrite ; un canvas = '<couleurs>' ou '<couleurs>/<points au premier plan>' (100 points par défaut), 'hors' (hors de la
//                            fenêtre) ou 'cache' : listé par la page, jamais jugé ; 'ok:' seul : une page sans canvas ;
//  'goto' : l'app hors de vue du navigateur ; 'http:<statut>' : la page arrive avec ce statut ; 'apres' : le lien tombe après l'écriture du PNG ;
//  'attache' / 'absent' : --attendre échoue, l'élément étant dans la page ou non.
// La page porte `navigateur` ('cdp' ou 'lancé') : un fichier --etapes de test peut échouer dans l'un seulement.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { dossierTemp } from './temp.js';

type Nav = { gl: string | null; pages: string[] };
export function factice(cfg: { cdp?: Nav; lance: Nav }) {
  const d = join(dossierTemp('ecran-revue-pw-'), 'playwright'); mkdirSync(d);
  writeFileSync(join(d, 'package.json'), '{ "name": "playwright", "main": "index.cjs" }');
  writeFileSync(join(d, 'index.cjs'), `const fs = require('fs'); exports.journal = []; exports.sources = []; exports.prises = 0; const cfg = ${JSON.stringify(cfg)};
const HORS = { hors: 'hors de la fenêtre', cache: 'caché (visibility ou opacity)' };
const nav = (nom, c) => { let w = 0; return {
  close: async () => { exports.journal.push('close ' + nom); },
  newPage: async () => ({ close: async () => {}, evaluate: async () => c.gl }),
  newContext: async ({ viewport }) => { const comp = c.pages[w++] || 'ok:200'; let n = 0; exports.journal.push(nom + ' ' + viewport.width + ' ' + comp);
    const canvas = comp.startsWith('ok:') ? comp.slice(3).split('+').filter(Boolean) : ['200'];
    return {
    close: async () => {},
    newPage: async () => (n++ === 0 ? {
      navigateur: nom,
      goto: async () => { if (comp === 'goto') throw new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4200/\\nCall log');
        return comp.startsWith('http:') ? { status: () => Number(comp.slice(5)) } : { status: () => 200 }; },
      waitForSelector: async () => { if (comp === 'attache' || comp === 'absent') throw new Error('page.waitForSelector: Timeout 60000ms exceeded.\\nCall log'); },
      $: async () => (comp === 'attache' ? {} : null),
      waitForTimeout: async () => {},
      evaluate: async (_f, a) => (a ? undefined : canvas.map((x, i) => ({ i, taille: (i ? 200 : viewport.width) + '×' + (i ? 24 : viewport.height), rect: [0, 0, 10, 10], hors: HORS[x] || null }))),
      screenshot: async (o) => { if (!o || !o.path) return Buffer.from('masque'); const b = Buffer.from(nom + ' ' + viewport.width + (exports.prises++ ? ' #' + exports.prises : '')); fs.writeFileSync(o.path, b); return b; },
    } : { close: async () => {}, evaluate: async (_f, a) => { exports.sources.push(a.src); if (comp === 'apres') throw new Error('Target page, context or browser has been closed\\nlog');
      if (a.zones.some((z) => z.noir !== Buffer.from('masque').toString('base64') || z.blanc !== z.noir)) throw new Error('un canvas jugé sans ses deux masques');
      return canvas.filter((x) => !HORS[x]).map((x) => { const [k, p] = x.split('/'); return [Number(k), Number(p || 100)]; }); } }),
  }; } }; };
exports.chromium = { launch: async () => { exports.journal.push('launch'); return nav('lancé', cfg.lance); },
  ${cfg.cdp ? 'connectOverCDP: async (u) => { exports.journal.push(\'cdp \' + u); return nav(\'cdp\', cfg.cdp); },' : ''} };`);
  return { d, pw: createRequire(join(d, 'package.json'))(d) as { journal: string[]; sources: string[] } };
}
