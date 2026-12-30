// L1244 (ticket Sylad/cadence#94 du pro) : la porte rapide (run.fastGate) ne rejoue plus la moitié de la suite parce qu'un lot touche un fichier commun
// que beaucoup de tests citent. Un fichier touché autre que du code que `docs.sync` nomme parmi ses `docs`, ou que plus de `run.fastGate.citeMax` tests
// citent (10 par défaut), n'ajoute plus les tests qui le citent ; ses tests de `bounds` restent ; la ligne du run dit ce que chaque fichier a ajouté.
// Sources des données : le ticket #94 (`gh issue view 94` : run 20261218081252-752004 de canopy-map-ui, 11 fichiers changés, « tests touchés par 102
// fichier(s) du lot », commande `scripts/fast-gate.sh {files}`, fichiers communs README.md, RELEASE_NOTES.md et docs/specs/**/fiche.yaml) et ce dépôt
// lui-même (son cadence.yaml, ses tests, son commit 29bb63faa — L1195 —, qui touche README.md, package.json et docs/moteur.md).
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { CITE_MAX, choisir, detail, etapeApresAvance, etapeTests, lirePorteJouee, lirePorteRapide, repliJoue, selectionner, SCRIPT } from '../scripts/porte-rapide.mjs';
import { lireRegeneration } from '../scripts/regeneration.mjs';
import { cleanupTempDirs, tempDir } from './helpers.js';

afterAll(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' }).trim();
const ecrire = (r: string, f: string, t = 'x\n') => { mkdirSync(join(r, f, '..'), { recursive: true }); writeFileSync(join(r, f), t); };
/** La commande liée du ticket #94 (« `run.fastGate` with a command (`scripts/fast-gate.sh {files}`) »), lue comme cadence.yaml la déclare. */
const cfgDuPro = (plus = '') => lirePorteRapide(parse(`fastGate:\n  command: scripts/fast-gate.sh {files}\n${plus}`), {}, 'cadence.yaml')!;
const SUITE = ' ; la suite complète se joue à la porte de livraison (cadence verify --gate)';

/** `n` tests suivis qui citent `nom`, nommés `prefixe-<i>.spec.ts` (la forme « spec files » du ticket). */
function citants(r: string, prefixe: string, nom: string, n: number): void {
  for (let i = 0; i < n; i++) ecrire(r, `tests/${prefixe}-${i}.spec.ts`, `readFileSync('${nom}')\n`);
}
function depotVide(): string {
  const r = tempDir();
  git(r, 'init', '-q', '-b', 'main');
  return r;
}
const base = (r: string) => { git(r, 'add', '-A'); git(r, 'commit', '-qm', 'base'); return git(r, 'rev-parse', 'HEAD'); };
const lot = (r: string) => { git(r, 'add', '-A'); git(r, 'commit', '-qm', 'lot'); };

/**
 * Le cas mesuré du ticket #94 : un lot de 11 fichiers (dont README.md, RELEASE_NOTES.md et une fiche, que chaque lot du projet met à jour) pour lequel
 * la porte rapide annonçait 102 fichiers, donc 91 tests ajoutés par citation. Le ticket ne donne que ce total : la répartition (40 README.md, 30
 * RELEASE_NOTES.md, 21 fiche.yaml) et les 8 autres fichiers du lot sont posés ici.
 */
function casMesure(): { r: string; depart: string } {
  const r = depotVide();
  ecrire(r, 'README.md'); ecrire(r, 'RELEASE_NOTES.md'); ecrire(r, 'docs/specs/carte/fiche.yaml');
  for (const f of ['a', 'b', 'c', 'd', 'e']) { ecrire(r, `src/${f}.ts`); ecrire(r, `tests/${f}.spec.ts`, `import '../src/${f}';\n`); }
  citants(r, 'readme', 'README.md', 40); citants(r, 'notes', 'RELEASE_NOTES.md', 30); citants(r, 'fiche', 'docs/specs/carte/fiche.yaml', 21);
  const depart = base(r);
  for (const f of ['README.md', 'RELEASE_NOTES.md', 'docs/specs/carte/fiche.yaml', 'src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts', 'tests/a.spec.ts', 'tests/b.spec.ts', 'tests/c.spec.ts'])
    ecrire(r, f, 'lot\n');
  lot(r);
  return { r, depart };
}

describe('L1244 : le cas mesuré du ticket #94 (11 fichiers changés, 102 fichiers à la porte rapide)', () => {
  it('avant (seuil hors d\'atteinte, pas de docs.sync) : les 102 fichiers du ticket ; avec le seuil par défaut : les 11 du lot, et la ligne dit pourquoi', () => {
    const { r, depart } = casMesure();
    expect(git(r, 'diff', '--name-only', `${depart}..HEAD`).split('\n')).toHaveLength(11);
    const avant = selectionner(r, depart, cfgDuPro('  citeMax: 1000\n'));
    expect(avant.fichiers).toHaveLength(102); // « tests touchés par 102 fichier(s) du lot »
    const apres = selectionner(r, depart, cfgDuPro());
    expect(apres.fichiers).toHaveLength(11);
    expect(apres.commande).toBe('scripts/fast-gate.sh README.md RELEASE_NOTES.md docs/specs/carte/fiche.yaml src/a.ts src/b.ts src/c.ts src/d.ts src/e.ts tests/a.spec.ts tests/b.spec.ts tests/c.spec.ts');
    expect(etapeTests(r, depart, cfgDuPro(), {}, ['npm test']).ligne).toBe('porte rapide (run.fastGate) : tests touchés par 11 fichier(s) du lot (11 du diff'
      + ' ; README.md : 40 test(s) qui le citent non joués [plus de 10 : run.fastGate.citeMax]'
      + ' ; RELEASE_NOTES.md : 30 test(s) qui le citent non joués [plus de 10 : run.fastGate.citeMax]'
      + ` ; docs/specs/carte/fiche.yaml : 21 test(s) qui le citent non joués [plus de 10 : run.fastGate.citeMax])${SUITE}`);
  });

  it('le run dit combien de tests chaque fichier a ajoutés : la somme des « + » et du diff est le nombre annoncé', () => {
    const { r, depart } = casMesure();
    const e = etapeTests(r, depart, cfgDuPro('  citeMax: 1000\n'), {}, ['npm test']);
    expect(e.ligne).toBe('porte rapide (run.fastGate) : tests touchés par 102 fichier(s) du lot (11 du diff ; README.md : +40 par citation'
      + ` ; RELEASE_NOTES.md : +30 par citation ; docs/specs/carte/fiche.yaml : +21 par citation)${SUITE}`);
    const s = selectionner(r, depart, cfgDuPro('  citeMax: 1000\n'));
    expect(s.touches! + s.ajouts!.reduce((n, a) => n + a.bornes + a.cite, 0)).toBe(s.fichiers!.length);
  });

  it('docs.sync : les pages que chaque lot met à jour ne sélectionnent plus par citation, quel que soit le seuil ; la fiche, pas listée, garde ses lecteurs', () => {
    const { r, depart } = casMesure();
    const yaml = { docs: { sync: [{ paths: ['src/**'], docs: ['README.md', 'RELEASE_NOTES.md'] }] } };
    const s = selectionner(r, depart, cfgDuPro('  citeMax: 1000\n'), yaml);
    expect(s.fichiers).toHaveLength(11 + 21);
    expect(s.ajouts).toEqual([
      { fichier: 'README.md', bornes: 0, cite: 0, sans: 'docs.sync', citants: 40 },
      { fichier: 'RELEASE_NOTES.md', bornes: 0, cite: 0, sans: 'docs.sync', citants: 30 },
      { fichier: 'docs/specs/carte/fiche.yaml', bornes: 0, cite: 21 },
    ]);
  });

  it('les tests que bounds déclare pour un fichier écarté restent joués, et comptés à son nom', () => {
    const { r, depart } = casMesure();
    const yaml = { bounds: [{ paths: ['README.md'], tests: ['tests/readme-0.spec.ts', 'tests/absent.spec.ts'] }] };
    const s = selectionner(r, depart, cfgDuPro(), yaml);
    expect(s.fichiers).toHaveLength(12);
    expect(s.fichiers).toContain('tests/readme-0.spec.ts');
    expect(s.ajouts![0]).toEqual({ fichier: 'README.md', bornes: 1, cite: 0, sans: 'plus de 10 : run.fastGate.citeMax', citants: 39, sur: 40 });
    expect(detail(s.touches!, s.ajouts)).toContain('README.md : +1 par bounds, 39 des 40 test(s) qui le citent non joués [plus de 10 : run.fastGate.citeMax]');
  });

  it('après une avance disjointe (L1149), la porte ciblée suit la même règle et le dit sur sa ligne', () => {
    const { r, depart } = casMesure();
    const e = etapeApresAvance(r, depart, cfgDuPro(), {}, ['npm test']);
    expect(e.ciblee).toBe(true);
    expect(e.ligne).toMatch(/^porte ciblée après avance disjointe de la cible \(L1149\) : tests touchés par 11 fichier\(s\), ceux du lot et ceux arrivés sur la cible \(11 du diff ; README\.md : 40 test\(s\) qui le citent non joués \[plus de 10 : run\.fastGate\.citeMax\] ; .* ; la porte avait jugé le lot avant le rebase$/);
  });
});

describe('L1244 : le seuil run.fastGate.citeMax', () => {
  /** Une page citée par `n` tests, touchée par le lot. */
  function page(n: number): { r: string; depart: string } {
    const r = depotVide();
    ecrire(r, 'docs/guide.md'); citants(r, 'guide', 'docs/guide.md', n);
    const depart = base(r);
    ecrire(r, 'docs/guide.md', 'lot\n'); ecrire(r, 'src/c.ts'); lot(r);
    return { r, depart };
  }

  it(`défaut ${CITE_MAX} : une page citée par ${CITE_MAX} tests les joue, par ${CITE_MAX + 1} ne les joue plus (« plus de N »)`, () => {
    const juste = page(CITE_MAX), trop = page(CITE_MAX + 1);
    expect(lirePorteRapide({ fastGate: true }, { test: 'npx vitest run' }, 'c.yaml')!.citeMax).toBe(CITE_MAX);
    expect(selectionner(juste.r, juste.depart, cfgDuPro()).fichiers).toHaveLength(2 + CITE_MAX); // la page, le code, ses lecteurs
    expect(selectionner(trop.r, trop.depart, cfgDuPro()).fichiers).toEqual(['docs/guide.md', 'src/c.ts']);
    // une configuration construite à la main, sans la clé (tests et appelants d'avant L1244) : le même défaut
    expect(selectionner(trop.r, trop.depart, { command: 'x {files}', dir: '.', full: [] }).fichiers).toEqual(['docs/guide.md', 'src/c.ts']);
  });

  it('le remède que la ligne nomme marche tel quel : run.fastGate.citeMax relevé dans cadence.yaml rejoue les lecteurs ; 0 n\'en joue aucun', () => {
    const { r, depart } = page(CITE_MAX + 1);
    const ligne = etapeTests(r, depart, cfgDuPro(), {}, ['npm test']).ligne!;
    expect(ligne).toContain(`docs/guide.md : ${CITE_MAX + 1} test(s) qui le citent non joués [plus de ${CITE_MAX} : run.fastGate.citeMax]`);
    const cle = /\[plus de \d+ : (run)\.(fastGate)\.(citeMax)\]/.exec(ligne)!;
    const run = parse(`${cle[2]}:\n  command: scripts/fast-gate.sh {files}\n  ${cle[3]}: ${CITE_MAX + 1}\n`);
    expect(lireRegeneration(run, 'cadence.yaml')).toEqual([]); // la validation de la clé run: l'accepte
    const releve = lirePorteRapide(run, {}, 'cadence.yaml')!;
    expect(selectionner(r, depart, releve).fichiers).toHaveLength(2 + CITE_MAX + 1);
    expect(etapeTests(r, depart, releve, {}, ['npm test']).ligne).toBe(`porte rapide (run.fastGate) : tests touchés par ${CITE_MAX + 3} fichier(s) du lot (2 du diff ; docs/guide.md : +${CITE_MAX + 1} par citation)${SUITE}`);
    const un = page(1);
    expect(selectionner(un.r, un.depart, cfgDuPro('  citeMax: 0\n')).ajouts).toEqual([{ fichier: 'docs/guide.md', bornes: 0, cite: 0, sans: 'plus de 0 : run.fastGate.citeMax', citants: 1 }]);
  });

  it('refus nommés : citeMax négatif, décimal, texte ; le message dit la clé, la forme attendue et le défaut', () => {
    for (const v of [-1, 1.5, '10', true, [3]])
      expect(() => lirePorteRapide({ fastGate: { command: 'x {files}', citeMax: v } }, {}, 'c.yaml'))
        .toThrow(`c.yaml : run.fastGate.citeMax : entier positif ou nul attendu (le nombre de tests citant un fichier au-delà duquel ils ne sont plus joués ; défaut ${CITE_MAX})`);
    expect(lirePorteRapide({ fastGate: { command: 'x {files}', citeMax: 0 } }, {}, 'c.yaml')!.citeMax).toBe(0);
    expect(() => lirePorteRapide({ fastGate: { command: 'x {files}', citemax: 3 } }, {}, 'c.yaml')).toThrow('run.fastGate.citemax inconnu (attendu : command, dir, full, citeMax)');
  });

  it('la sélection relit ce qu\'on lui donne : docs.sync ajouté à cadence.yaml entre deux portes écarte la page à la porte suivante, un lecteur ajouté entre-temps est compté', () => {
    const { r, depart } = page(3);
    expect(selectionner(r, depart, cfgDuPro(), {}).fichiers).toHaveLength(5);
    expect(selectionner(r, depart, cfgDuPro(), { docs: { sync: [{ paths: ['src/**'], docs: ['docs/*.md'] }] } }).fichiers).toEqual(['docs/guide.md', 'src/c.ts']);
    citants(r, 'nouveau', 'docs/guide.md', 8); lot(r); // 11 lecteurs à présent : au-delà du seuil
    const s = selectionner(r, depart, cfgDuPro(), {});
    expect(s.ajouts).toEqual([{ fichier: 'docs/guide.md', bornes: 0, cite: 0, sans: `plus de ${CITE_MAX} : run.fastGate.citeMax`, citants: 3, sur: 11 }]); // les 8 ajoutés par le lot sont joués
    expect(s.fichiers).toHaveLength(2 + 8); // la page, le code et les 8 tests que le lot ajoute lui-même
  });
});

describe('L1244 : noms voisins et formes de docs.sync', () => {
  it('« ma-fiche.yaml » et « autre-fiche.yaml » ne comptent pas pour « fiche.yaml » ; une citation en code en ligne ou entre guillemets compte', () => {
    const r = depotVide();
    ecrire(r, 'docs/specs/carte/fiche.yaml');
    ecrire(r, 'tests/a.spec.ts', "lire('docs/specs/carte/ma-fiche.yaml')\n");
    ecrire(r, 'tests/b.spec.ts', '// la page `fiche.yaml` du lot\n');
    ecrire(r, 'tests/c.spec.ts', 'lire("fiche.yaml")\n');
    ecrire(r, 'tests/d.spec.ts', "lire('autre-fiche.yaml')\n");
    const depart = base(r);
    ecrire(r, 'docs/specs/carte/fiche.yaml', 'lot\n'); lot(r);
    const s = selectionner(r, depart, cfgDuPro('  citeMax: 2\n'));
    expect(new Set(s.fichiers)).toEqual(new Set(['docs/specs/carte/fiche.yaml', 'tests/b.spec.ts', 'tests/c.spec.ts']));
    expect(s.ajouts).toEqual([{ fichier: 'docs/specs/carte/fiche.yaml', bornes: 0, cite: 2 }]);
  });

  it('deux fiches de même nom : celle que docs.sync nomme est écartée, l\'autre garde ses lecteurs ; README.md listé n\'écarte pas sous/README.md', () => {
    const r = depotVide();
    for (const f of ['docs/specs/a/fiche.yaml', 'docs/specs/b/fiche.yaml', 'README.md', 'sous/README.md']) ecrire(r, f);
    ecrire(r, 'tests/fiche.spec.ts', "lire('fiche.yaml')\n"); ecrire(r, 'tests/readme.spec.ts', "lire('README.md')\n");
    const depart = base(r);
    const yaml = { docs: { sync: [{ paths: ['src/**'], docs: ['README.md', 'docs/specs/a/*.yaml'] }] } };
    ecrire(r, 'docs/specs/a/fiche.yaml', 'lot\n'); ecrire(r, 'README.md', 'lot\n'); ecrire(r, 'src/c.ts'); lot(r);
    expect(selectionner(r, depart, cfgDuPro(), yaml).fichiers).toEqual(['README.md', 'docs/specs/a/fiche.yaml', 'src/c.ts']);
    ecrire(r, 'docs/specs/b/fiche.yaml', 'lot\n'); ecrire(r, 'sous/README.md', 'lot\n'); lot(r);
    const s = selectionner(r, depart, cfgDuPro(), yaml);
    expect(new Set(s.fichiers)).toEqual(new Set(['src/c.ts', 'README.md', 'sous/README.md', 'docs/specs/a/fiche.yaml', 'docs/specs/b/fiche.yaml', 'tests/fiche.spec.ts', 'tests/readme.spec.ts']));
    expect(s.ajouts).toEqual([
      // le lecteur de README.md est joué par sous/README.md, celui de la fiche a/ par la fiche b/ : rien de « non joué » à leur nom
      { fichier: 'docs/specs/b/fiche.yaml', bornes: 0, cite: 1 },
      { fichier: 'sous/README.md', bornes: 0, cite: 1 },
    ]);
  });

  it('motifs de docs.sync : « docs/*.md » ne prend pas docs/v2/x.md, « docs/**/*.md » le prend, « !… » retire ; `paths` (le code) n\'écarte rien ; forme illisible : rien d\'écarté', () => {
    const r = depotVide();
    ecrire(r, 'docs/v2/x.md'); ecrire(r, 'tests/x.spec.ts', "lire('x.md')\n");
    const depart = base(r);
    ecrire(r, 'docs/v2/x.md', 'lot\n'); ecrire(r, 'src/c.ts'); lot(r);
    const avec = (sync: unknown) => selectionner(r, depart, cfgDuPro(), { docs: { sync } }).fichiers;
    expect(avec([{ paths: ['src/**'], docs: ['docs/*.md'] }])).toEqual(['docs/v2/x.md', 'src/c.ts', 'tests/x.spec.ts']);
    expect(avec([{ paths: ['src/**'], docs: ['docs/**/*.md'] }])).toEqual(['docs/v2/x.md', 'src/c.ts']);
    expect(avec([{ paths: ['src/**'], docs: ['docs/**/*.md', '!docs/v2/**'] }])).toEqual(['docs/v2/x.md', 'src/c.ts', 'tests/x.spec.ts']);
    expect(avec([{ paths: ['docs/**'], docs: ['README.md'] }])).toEqual(['docs/v2/x.md', 'src/c.ts', 'tests/x.spec.ts']);
    for (const illisible of ['docs/**', [{ docs: 3 }], [null, 3], { docs: ['docs/**'] }]) expect(avec(illisible)).toEqual(['docs/v2/x.md', 'src/c.ts', 'tests/x.spec.ts']);
  });

  it('du code cité par son nom dans beaucoup de tests n\'est ni écarté ni annoncé : ses tests viennent du lien d\'import', () => {
    const r = depotVide();
    ecrire(r, 'src/a.ts'); citants(r, 'a', 'src/a.ts', 12);
    const depart = base(r);
    ecrire(r, 'src/a.ts', 'lot\n'); lot(r);
    const s = selectionner(r, depart, cfgDuPro());
    expect(s).toEqual({ fichiers: ['src/a.ts'], commande: 'scripts/fast-gate.sh src/a.ts' });
    expect(etapeTests(r, depart, cfgDuPro(), {}, ['npm test']).ligne).toBe(`porte rapide (run.fastGate) : tests touchés par 1 fichier(s) du lot${SUITE}`);
  });

  it('detail : au-delà de 12 fichiers nommés, les autres sont comptés ensemble', () => {
    const ajouts = Array.from({ length: 15 }, (_, i) => ({ fichier: `d/${i}.md`, bornes: 1, cite: 2 }));
    const d = detail(20, ajouts);
    expect(d).toMatch(/^ \(20 du diff ; d\/0\.md : \+1 par bounds, \+2 par citation ; /);
    expect(d).toMatch(/ ; d\/11\.md : \+1 par bounds, \+2 par citation ; 3 autre\(s\) fichier\(s\) : \+9\)$/);
    expect(detail(3, [])).toBe('');
    expect(detail(3)).toBe('');
  });
});

describe('L1244 : sur ce dépôt (son cadence.yaml, ses tests, les fichiers de son commit 29bb63faa)', () => {
  const racine = join(import.meta.dirname, '..');
  const yaml = parse(readFileSync(join(racine, 'cadence.yaml'), 'utf8'));
  const cfg = lirePorteRapide({ fastGate: true }, yaml.porte, 'cadence.yaml')!;
  // `git diff --name-only 29bb63faa~1 29bb63faa`, les pages et données seulement (le code ne change rien à la citation)
  const pages = ['README.md', 'package.json', 'docs/moteur.md', 'docs/echanges-ia.md', 'agents/code-reviewer.md'];

  it('README.md (docs.sync) et package.json (plus de 10 tests le citent) n\'ajoutent plus leurs lecteurs ; le test de bounds du README reste', () => {
    const avant = choisir(racine, pages, [], { ...cfg, citeMax: 100000 }, { bounds: yaml.bounds });
    const apres = choisir(racine, pages, [], cfg, yaml);
    const de = (f: string) => apres.ajouts!.find((a) => a.fichier === f)!;
    expect(de('README.md')).toMatchObject({ cite: 0, sans: 'docs.sync' });
    expect(de('README.md').citants).toBeGreaterThan(CITE_MAX); // 70 le 29-12
    expect(de('package.json')).toMatchObject({ cite: 0, sans: `plus de ${CITE_MAX} : run.fastGate.citeMax` }); // 122 le 29-12
    expect(apres.fichiers).toContain('test/readme-accueil.test.ts'); // bounds de cadence.yaml
    expect(apres.fichiers).not.toContain('test/porte-rapide-l838.test.ts'); // cite README.md, sans le lire comme une page à contrôler
    expect(avant.fichiers).toContain('test/porte-rapide-l838.test.ts');
    expect(avant.fichiers!.length - apres.fichiers!.length).toBeGreaterThan(100); // 199 → 32 pour les 21 fichiers du commit, le 29-12
    expect(apres.touches! + apres.ajouts!.reduce((n, a) => n + a.bornes + a.cite, 0)).toBe(apres.fichiers!.length);
  });
});

/** Un dépôt où `docs/guide.md` (nommé par docs.sync) est lu par `n` tests, avec un code qu'aucun test n'importe (src/c.ts) et une commande liée qui,
 * comme `vitest related`, ne trouve un test que si un fichier de test lui est passé. */
function depotPage(n: number, touches: string[]): { r: string; depart: string } {
  const r = depotVide();
  ecrire(r, 'docs/guide.md'); ecrire(r, 'src/c.ts'); citants(r, 'guide', 'docs/guide.md', n);
  ecrire(r, 'scripts/fast-gate.sh', '#!/bin/sh\ncase "$*" in *.spec.ts*) echo "JOUES $*";; *) echo "No test files found, exiting with code 0";; esac\n');
  chmodSync(join(r, 'scripts/fast-gate.sh'), 0o755);
  const depart = base(r);
  for (const f of touches) ecrire(r, f, 'lot\n');
  lot(r);
  return { r, depart };
}
const SYNC = { docs: { sync: [{ paths: ['src/**'], docs: ['docs/guide.md'] }] } };
const porte = (r: string, commandes: string[]) => spawnSync('bash', ['-c', commandes[0]!], { cwd: r, encoding: 'utf8' }).stdout;

describe('L1244, relecture, défaut 1 : écarter des lecteurs ne fait jamais rejouer la suite complète là où main ne la jouait pas', () => {
  it.each([['docs.sync', SYNC, ''], ['plus de citeMax tests', {}, '  citeMax: 1\n'], ['citeMax: 0', {}, '  citeMax: 0\n']])(
    'un lot d\'une page seule (%s) joue les tests qui la lisent, et la ligne le dit', (_, yaml, plus) => {
      const { r, depart } = depotPage(2, ['docs/guide.md']);
      const e = etapeTests(r, depart, cfgDuPro(plus), yaml, ['echo SUITE']);
      expect(e.ligne).toContain('tests touchés par 3 fichier(s) du lot (1 du diff ; docs/guide.md : +2 par citation (écartés pour « ');
      expect(e.ligne).toContain('», repris : aucun autre test choisi ni code touché)');
      const sortie = porte(r, e.commandes);
      expect(sortie).toContain('JOUES docs/guide.md tests/guide-0.spec.ts tests/guide-1.spec.ts');
      expect(sortie).not.toContain('SUITE');
      expect(repliJoue(r)).toBe(false);
    });

  it('une page seule après une avance disjointe (L1149) : mêmes tests repris', () => {
    const { r, depart } = depotPage(2, ['docs/guide.md']);
    expect(porte(r, etapeApresAvance(r, depart, cfgDuPro(), SYNC, ['echo SUITE']).commandes)).toContain('JOUES docs/guide.md tests/guide-0.spec.ts');
  });

  it('la page et un code qu\'aucun test n\'importe : la commande liée ne trouve rien, les lecteurs écartés sont joués, pas la suite', () => {
    const { r, depart } = depotPage(2, ['docs/guide.md', 'src/c.ts']);
    const e = etapeTests(r, depart, cfgDuPro(), SYNC, ['echo SUITE']);
    expect(e.ligne).toContain('docs/guide.md : 2 test(s) qui le citent non joués [docs.sync]');
    expect(e.ligne).toContain('si la commande liée ne trouve aucun test, les 2 écarté(s) sont repris');
    const sortie = porte(r, e.commandes);
    expect(sortie).toContain('porte rapide : aucun test touché trouvé par la commande liée — tests écartés par citation repris');
    expect(sortie).toContain('JOUES docs/guide.md src/c.ts tests/guide-0.spec.ts tests/guide-1.spec.ts');
    expect(sortie).not.toContain('SUITE');
    expect(repliJoue(r)).toBe(false);
    expect(lirePorteJouee(e.commandes[0]!)).toEqual({ liee: 'scripts/fast-gate.sh docs/guide.md src/c.ts', complete: 'echo SUITE' });
  });

  it('les lecteurs repris ne trouvent rien non plus : la suite complète, marquée comme repli', () => {
    const { r, depart } = depotPage(2, ['docs/guide.md', 'src/c.ts']);
    ecrire(r, 'scripts/fast-gate.sh', '#!/bin/sh\necho "No test files found, exiting with code 0"\n');
    const e = etapeTests(r, depart, cfgDuPro(), SYNC, ['echo SUITE']);
    expect(porte(r, e.commandes)).toContain('SUITE');
    expect(repliJoue(r)).toBe(true);
    expect(lirePorteJouee(`${process.execPath} ${SCRIPT} --jouer a --sinon b --reprise c --autre d`)).toBeNull();
  });
});

describe('L1244, relecture, défaut 2 : le compte « non joués » ne compte que les lecteurs que la commande ne reçoit pas', () => {
  function depot(): { r: string; depart: string } {
    const r = depotVide();
    ecrire(r, 'docs/guide.md'); ecrire(r, 'docs/donnees.json'); citants(r, 'guide', 'docs/guide.md', 4);
    ecrire(r, 'tests/guide-3.spec.ts', "lire('docs/guide.md'); lire('donnees.json')\n");
    const depart = base(r);
    for (const f of ['docs/guide.md', 'docs/donnees.json', 'tests/guide-0.spec.ts']) ecrire(r, f, "guide.md lot\n");
    lot(r);
    return { r, depart };
  }

  it('un lecteur touché par le lot, un autre joué par bounds, un autre par la citation d\'un fichier suivant : 1 non joué sur 4', () => {
    const { r, depart } = depot();
    const s = selectionner(r, depart, cfgDuPro(), { ...SYNC, bounds: [{ paths: ['docs/guide.md'], tests: ['tests/guide-1.spec.ts'] }] });
    expect(s.ajouts).toEqual([
      { fichier: 'docs/donnees.json', bornes: 0, cite: 1 },
      { fichier: 'docs/guide.md', bornes: 1, cite: 0, sans: 'docs.sync', citants: 1, sur: 4 },
    ]);
    expect(detail(s.touches!, s.ajouts)).toContain('docs/guide.md : +1 par bounds, 1 des 4 test(s) qui le citent non joués [docs.sync]');
  });

  it('tous les lecteurs déjà joués par une autre voie : rien n\'est dit « non joué »', () => {
    const { r, depart } = depot();
    const s = selectionner(r, depart, cfgDuPro(), { ...SYNC, bounds: [{ paths: ['docs/guide.md'], tests: ['tests/*'] , }, { paths: ['docs/guide.md'], tests: [1, 2, 3].map((i) => `tests/guide-${i}.spec.ts`) }] });
    expect(detail(s.touches!, s.ajouts)).not.toContain('non joués');
  });

  it('les seuls lecteurs sont touchés par le lot, sans rien d\'autre à dire : le fichier ne figure pas à la ligne', () => {
    const r = depotVide();
    ecrire(r, 'docs/guide.md'); citants(r, 'guide', 'docs/guide.md', 1);
    const depart = base(r);
    ecrire(r, 'docs/guide.md', 'lot\n'); ecrire(r, 'tests/guide-0.spec.ts', 'guide.md lot\n'); lot(r);
    const s = selectionner(r, depart, cfgDuPro(), SYNC);
    expect(s).toEqual({ fichiers: ['docs/guide.md', 'tests/guide-0.spec.ts'], commande: 'scripts/fast-gate.sh docs/guide.md tests/guide-0.spec.ts' });
  });

  it('sur ce dépôt (commande de la relecture) : README.md touché avec un test qui le cite, les lecteurs joués sortent du compte', () => {
    const racine = join(import.meta.dirname, '..');
    const yaml = parse(readFileSync(join(racine, 'cadence.yaml'), 'utf8'));
    const cfg = lirePorteRapide({ fastGate: true }, yaml.porte, 'cadence.yaml')!;
    const s = choisir(racine, ['README.md', 'test/porte-rapide-l838.test.ts'], [], cfg, yaml);
    const joues = s.fichiers!.filter((f) => f.endsWith('.test.ts') && readFileSync(join(racine, f), 'utf8').includes('README.md'));
    const readme = s.ajouts!.find((a) => a.fichier === 'README.md')!;
    expect(joues.length).toBeGreaterThan(0);
    expect(readme.sur! - readme.citants!).toBe(joues.length);
  });
});

describe('L1244, relecture, défaut 3 : docs.sync écrit `docs` en chaîne seule', () => {
  it('même lecture qu\'en liste, comme le validateur de docs.sync', () => {
    const { r, depart } = depotPage(2, ['docs/guide.md', 'src/c.ts']);
    for (const docs of [['docs/guide.md'], 'docs/guide.md'])
      expect(selectionner(r, depart, cfgDuPro(), { docs: { sync: [{ paths: ['src/**'], docs }] } }).ajouts)
        .toEqual([{ fichier: 'docs/guide.md', bornes: 0, cite: 0, sans: 'docs.sync', citants: 2 }]);
  });
});
