// L1126, revue 7b0f5b83 (mineur) : scripts/etapes-du-run.mjs recopiait SUJET_CONFLIT de v2/src/run/run.ts ; un sujet renommé dans run.ts aurait
// renvoyé la résolution de conflit en « Session ». Les sujets que lit etapeDeSujet sont définis une seule fois, dans etapes-du-run.mjs, et run.ts
// les importe de là.
import { execFile } from 'node:child_process';
import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { trouverSalle } from '../src/salle/salle-config.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { etapeDeSujet, SUJET_CONFLIT, SUJET_QA, SUJET_REVUE } from '../scripts/etapes-du-run.mjs';
import { tempDir } from './helpers.js';
import { sansMoteur } from './salle-helpers.js';

const root = join(import.meta.dirname, '..');
const runTs = readFileSync(join(root, 'v2/src/run/run.ts'), 'utf8');
const SUJETS = { SUJET_CONFLIT, SUJET_REVUE, SUJET_QA };

describe('L1126 revue 7b0f5b83 : un seul endroit pour les sujets des sessions de cadence run', () => {
  it('les sujets exportés sont ceux que reconnaît etapeDeSujet', () => {
    const integre = { etapes: [{ nom: 'integration', depuis: '' }] };
    expect(etapeDeSujet(SUJET_CONFLIT, integre)).toBe('integration');
    expect(etapeDeSujet(SUJET_REVUE, integre)).toBe('revue');
    expect(etapeDeSujet(SUJET_QA, integre)).toBe('qa');
    expect(etapeDeSujet(`${SUJET_CONFLIT} `, integre)).toBe('session'); // un sujet différent d'un caractère n'est plus le conflit
  });

  it('run.ts importe chaque sujet de etapes-du-run.mjs et n’en redéfinit aucun', () => {
    const imp = /import \{([^}]*)\} from '\.\.\/\.\.\/\.\.\/scripts\/etapes-du-run\.mjs'/.exec(runTs)?.[1] ?? '';
    for (const nom of Object.keys(SUJETS)) {
      expect(imp.split(',').map((x) => x.trim()), nom).toContain(nom);
      expect(runTs, nom).not.toMatch(new RegExp(`\\b${nom}\\s*=\\s*'`));
    }
    for (const [nom, texte] of Object.entries(SUJETS)) expect(runTs.includes(`'${texte}'`), `${nom} recopié en clair`).toBe(false);
  });
});

// Vu en tournant le GIF du README (revue 7b0f5b83, majeur) : au chargement, le ResizeObserver de la carte part avant la première vue ;
// la page levait « Cannot read properties of null (reading 'machines') » dans la console.
const CHROME = process.env.CADENCE_CHROME ?? globSync(join(process.env.HOME ?? '', '.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell')).sort().at(-1);
/** La console de la page (stderr de Chrome, --enable-logging) une fois rendue. */
const console_ = (url: string, largeur: number): Promise<string> => new Promise((ok, ko) => {
  execFile(CHROME!, ['--headless', '--no-sandbox', '--enable-logging=stderr', '--v=0', '--virtual-time-budget=4000', `--window-size=${largeur},1200`, '--dump-dom', url],
    { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 }, (e, out, err) => (e ? ko(e) : ok(`${err}\n<<DOM>>${out}`)));
});
const fermer: (() => Promise<void>)[] = [];
afterEach(async () => { for (const f of fermer.splice(0)) await f(); });

describe.skipIf(!CHROME || !existsSync(CHROME))('L1126 revue 7b0f5b83 : la page se charge sans erreur dans la console', () => {
  it.each([1440, 390])('à %i px, avec un run bloqué : aucune « Uncaught » ; la carte est rendue, le run bloqué le dit', async (largeur) => {
    const p = realpathSync(tempDir());
    sansMoteur(p, new Date());
    const s = serveurSalle({ config: trouverSalle([p]), dossiers: [p], projets: [], env: process.env });
    const url = await s.ecouter(0);
    fermer.push(s.fermer);
    const sortie = await console_(`${url}?une-fois`, largeur);
    expect(sortie.split('<<DOM>>')[0]).not.toMatch(/Uncaught/);
    expect(sortie.split('<<DOM>>')[1]).toMatch(/site-vitrine:T-3.{0,400}bloqué depuis 38 min/s); // passe « maquette + spec » : plus de ligne d'alerte, l'avion (ou sa ligne) le dit
  }, 90_000);
});

// Revue 7b0f5b83, majeur (note du lot du 10-12, 12 h 47) : un GIF de la salle dans le README, tourné sur de vrais événements, sans nom de nos
// machines, sous 2 Mo, avec une image fixe de repli (prefers-reduced-motion).
const GIF = 'docs/salle-des-machines.gif', PNG = 'docs/salle-des-machines.png';
const NOS_MACHINES = /big-blue|dark-blue|mini-blue|alfred|maritime/i;
describe('L1126 revue 7b0f5b83 : le GIF de la salle dans le README', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const bloc = /<picture>(?:(?!<\/picture>).)*salle-des-machines(?:(?!<\/picture>).)*<\/picture>/s.exec(readme)?.[0] ?? '';

  it('le README montre le GIF, avec l’image fixe pour qui demande moins de mouvement, sous la ligne qui nomme cadence salle', () => {
    expect(bloc).toMatch(new RegExp(`<source media="\\(prefers-reduced-motion: reduce\\)" srcset="${PNG}">`));
    expect(bloc).toMatch(new RegExp(`<img [^>]*src="${GIF}"`));
    expect(readme.indexOf(bloc)).toBeGreaterThan(readme.indexOf('[`cadence salle`](docs/salle.md)'));
    const alt = /alt="([^"]+)"/.exec(bloc)?.[1] ?? '';
    expect(alt.length).toBeGreaterThan(40);
    expect(alt).not.toMatch(NOS_MACHINES);
  });

  it('le GIF est animé et pèse moins de 2 Mo ; l’image de repli est un PNG ; ni l’un ni l’autre n’est vide', () => {
    const gif = readFileSync(join(root, GIF)), png = readFileSync(join(root, PNG));
    expect(gif.subarray(0, 6).toString('latin1')).toBe('GIF89a');
    expect(gif.includes(Buffer.from('NETSCAPE2.0'))).toBe(true); // boucle : plusieurs images
    expect(gif.length).toBeLessThan(2 * 1024 * 1024);
    expect(gif.length).toBeGreaterThan(50 * 1024);
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(png.length).toBeGreaterThan(10 * 1024);
  });

  it('docs/salle.md dit comment le GIF a été tourné (de vrais runs, des machines nommées par la config)', () => {
    const doc = readFileSync(join(root, 'docs/salle.md'), 'utf8');
    expect(doc).toContain(GIF.replace('docs/', ''));
    expect(doc).not.toMatch(NOS_MACHINES);
  });
});
