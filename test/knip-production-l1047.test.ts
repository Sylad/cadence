import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { describe, expect, it } from 'vitest';

// L1047 (suite de L1045 et L1046) : les entrées et le projet de production de knip.json portent le suffixe `!` de knip.
// `bin/*.js` charge le CLI par `../dist/…`, que knip ne relie pas à `src/` : un module chargé ainsi et absent des entrées de
// production fait sortir tout son sous-arbre « inutilisé » sous `knip --production` (vécu : les 9 fichiers de src/salle/).
const REPO = join(import.meta.dirname, '..');
const knip = JSON.parse(readFileSync(join(REPO, 'knip.json'), 'utf8')) as { entry: string[]; project: string[] };
const production = (motifs: string[]) => motifs.filter((m) => m.endsWith('!')).map((m) => m.slice(0, -1));

/** Toute mention de `dist/` dans une source de bin/, `v2/dist/` exclu (paquet à part, ses propres entrées). */
const DIST = /(?<!v2\/)(?<![\w.-])dist\//g;
/** Une chaîne littérale `'../dist/<module>.js'` (simple, double ou gabarit sans `${}`). */
const LITTERAL = /(['"`])\.\.\/dist\/([^'"`$]+)\.js\1/g;

/**
 * Les modules de src/ que bin/*.js charge par dist/, quelle que soit la forme du chargement : `from`, `import(…)` (espaces
 * compris), `import '…'` sans liaison, `require(…)`, `export … from`. Toute chaîne `../dist/` qui n'est pas un littéral
 * `.js` résoluble (gabarit avec `${}`, extension autre) lève une erreur : le test rougit plutôt que d'ignorer un chargement.
 */
export function chargesParDist(sources: string[]): string[] {
  const vus = new Set<string>();
  for (const s of sources) {
    const lus = [...s.matchAll(LITTERAL)];
    const cites = [...s.matchAll(DIST)].length;
    if (cites !== lus.length) throw new Error(`chargement de ../dist/ non résoluble : ${cites} citations, ${lus.length} littéraux .js lus`);
    for (const [, , p] of lus) vus.add(`src/${p}.ts`);
  }
  return [...vus].sort();
}

const declare = (fichier: string, motifs: string[]) => motifs.some((m) => m === fichier || matchesGlob(fichier, m));

/** Fichiers de production relevés sur le disque : src/**\/*.ts, scripts/*.mjs et bin/*.js ; entrées : src/cli.ts, scripts et lanceurs. */
function fichiersDeProduction(racine: string): { projet: string[]; entrees: string[] } {
  const src = (readdirSync(join(racine, 'src'), { recursive: true }) as string[])
    .map((f) => `src/${f.split('\\').join('/')}`).filter((f) => f.endsWith('.ts'));
  const dossier = (d: string, ext: string) => readdirSync(join(racine, d)).filter((f) => f.endsWith(ext)).map((f) => `${d}/${f}`);
  const lanceurs = [...dossier('scripts', '.mjs'), ...dossier('bin', '.js')];
  return { projet: [...src, ...lanceurs].sort(), entrees: ['src/cli.ts', ...lanceurs].sort() };
}
const manquants = (fichiers: string[], motifs: string[]) => fichiers.filter((f) => !declare(f, production(motifs)));

describe('L1047 — knip.json : entrées de production', () => {
  it('src/, scripts/ et bin/ sont de production (suffixe !) à l\'entrée comme au projet ; test/ ne l\'est pas', () => {
    for (const motifs of [knip.entry, knip.project]) {
      expect(motifs.filter((m) => /^(src|scripts|bin)\//.test(m) && !m.endsWith('!'))).toEqual([]);
      expect(motifs.filter((m) => m.startsWith('test/') && m.endsWith('!'))).toEqual([]);
    }
  });

  it('chaque fichier de production est couvert par un motif ! du projet ; chaque script et lanceur est une entrée !', () => {
    // relevé sur le disque, indépendant des motifs : retirer `scripts/*.mjs!` du projet laisse ces fichiers sans motif et rougit
    const { projet, entrees } = fichiersDeProduction(REPO);
    expect(projet.length).toBeGreaterThan(200);
    expect(manquants(projet, knip.project)).toEqual([]);
    expect(manquants(entrees, knip.entry)).toEqual([]);
  });

  it('la couverture rougit quand un motif de production manque ou perd son !', () => {
    const { projet, entrees } = fichiersDeProduction(REPO);
    const sans = (motifs: string[], m: string) => motifs.filter((x) => x !== m);
    expect(manquants(projet, sans(knip.project, 'scripts/*.mjs!')).length).toBeGreaterThan(50);
    expect(manquants(projet, sans(knip.project, 'bin/*.js!'))).toEqual(['bin/cadence.js', 'bin/raf.js']);
    expect(manquants(projet, knip.project.map((m) => (m === 'src/**/*.ts!' ? 'src/**/*.ts' : m))).length).toBeGreaterThan(200);
    expect(manquants(entrees, sans(knip.entry, 'src/cli.ts!'))).toEqual(['src/cli.ts']);
    expect(manquants(entrees, sans(knip.entry, 'scripts/*.mjs!')).length).toBeGreaterThan(50);
  });

  it('chaque module que bin/*.js charge par dist/ est une entrée de production', () => {
    const bins = readdirSync(join(REPO, 'bin')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(REPO, 'bin', f), 'utf8'));
    const charges = chargesParDist(bins);
    expect(charges).toContain('src/salle/salle-commande.ts');
    expect(charges.filter((f) => !declare(f, production(knip.entry)))).toEqual([]);
  });

  it('le relevé des chargements et la déclaration ne confondent pas deux cas voisins', () => {
    expect(chargesParDist([
      "import { run } from '../dist/cli.js';",
      "const a = await import('../dist/salle/salle-commande.js');",
      "const b = await import('../v2/dist/cli.js');",
    ])).toEqual(['src/cli.ts', 'src/salle/salle-commande.ts']);
    // revue L1047 : formes que l'ancienne expression ratait
    expect(chargesParDist(["const e = await import ('../dist/extra.js');"])).toEqual(['src/extra.ts']);
    expect(chargesParDist(["import '../dist/effet.js';"])).toEqual(['src/effet.ts']);
    expect(chargesParDist(["const r = require('../dist/requis.js');"])).toEqual(['src/requis.ts']);
    expect(chargesParDist(['export { x } from "../dist/reexport.js";'])).toEqual(['src/reexport.ts']);
    expect(chargesParDist(['const g = await import(`../dist/gabarit.js`);'])).toEqual(['src/gabarit.ts']);
    // un chargement non résoluble rougit au lieu d'être ignoré
    expect(() => chargesParDist(['const m = await import(`../dist/${nom}.js`);'])).toThrow(/non résoluble/);
    expect(() => chargesParDist(["const m = await import('../dist/module.cjs');"])).toThrow(/non résoluble/);
    // deux chemins voisins ne donnent pas le même module : v2/dist reste exclu, sous-dossier gardé
    expect(chargesParDist(["import('../v2/dist/salle/salle-commande.js');"])).toEqual([]);
    expect(chargesParDist(["import('../dist/salle.js'); import('../dist/salle/index.js');"])).toEqual(['src/salle.ts', 'src/salle/index.ts']);
    // une entrée sans `!` n'est pas de production ; un motif qui couvre le fichier l'est
    expect(declare('src/salle/salle-commande.ts', production(['src/salle/salle-commande.ts']))).toBe(false);
    expect(declare('src/salle/salle-commande.ts', production(['src/salle/*.ts!']))).toBe(true);
    expect(declare('src/salle/salle-commande.ts', production(['src/salle/salle-config.ts!']))).toBe(false);
  });
});
