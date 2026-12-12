// L1149, revue du 12-12 (non conforme, deux passes) : chaque défaut de la revue a ici son scénario.
// M1 : la carte, que chaque lot complète, comptait comme un fichier commun : la porte ciblée ne s'ouvrait dans aucun des trois cas vécus le 11-12.
// M3 : la cible avance une deuxième fois entre le rebase disjoint et le tour suivant : le rebase du tour changeait HEAD, porte complète rejouée.
// M4 : un commit de régénération fait après la sélection était jugé par une sélection qui ne le contenait pas.
// M5 : `--root=v2` gardé dans la commande liée avec des chemins comptés depuis la racine du dépôt : aucun test trouvé.
// M6 : aucun verdict après une porte ciblée : avec run.loop.deliver et le hook pre-push, le push de la livraison était refusé.
// m1 : une porte ciblée repliée sur la suite complète restait comptée `ciblee`.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { gateRefusal } from '../../src/push/push-guard.js';
import { pousser, raisonPush, SANS_VERDICT } from '../../scripts/boucle-du-run.mjs';
import { AVANCE, jouer, lirePorteJouee, lirePorteRapide, repliJoue, selectionner, SCRIPT, suiviCible } from '../../scripts/porte-rapide.mjs';
import { noterVerdict } from '../../scripts/verdicts-porte.mjs';
import { commite, depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'], IDS = ID.join(' ');
const PATH0 = process.env.PATH;
afterEach(() => { process.env.PATH = PATH0; });

/**
 * Un dépôt dont la porte est `vitest run`, avec une carte, et un faux vitest en tête du PATH : `run` écrit « complete » dans la trace, `related --run
 * <fichiers>` écrit « liee <fichiers> » puis joue `liee` (shell) ; aux `n` premiers appels, `lead` (shell, `$c` : le rang de l'appel, `$R` : le dépôt)
 * est joué — le lead qui commite sur main pendant la porte. `yaml` : ce qui suit `porte:` dans cadence.yaml ; `base` : fichiers du commit de base.
 */
function depotVitest(n: number, lead: string, o: { liee?: string; yaml?: string; base?: Record<string, string> } = {}): { repo: string; trace: () => string[] } {
  const repo = depot('vitest run'), dir = dirname(repo), bin = join(dir, 'bin'), trace = join(dir, 'trace.txt');
  if (o.yaml) writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: vitest run\n${o.yaml}`);
  for (const [f, t] of Object.entries({ 'commun.txt': 'commun\n', '.cadence/carte.md': '# Carte\n\n- ligne de base\n', ...o.base })) {
    mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), t);
  }
  git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'fichiers de base');
  mkdirSync(bin);
  writeFileSync(join(bin, 'vitest'), `#!/bin/bash
R=${repo}; code=0
if [ "$1" = run ]; then echo complete >> ${trace}; else shift 2; echo "liee $*" >> ${trace}; ${o.liee ?? 'true'}; fi
c=$(cat ${dir}/avances 2>/dev/null || echo 0)
if [ "$c" -lt ${n} ]; then echo $((c + 1)) > ${dir}/avances; ( ${lead} ) >/dev/null 2>&1 || echo "lead en échec" >> ${trace}; fi
exit $code
`);
  chmodSync(join(bin, 'vitest'), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH0}`;
  return { repo, trace: () => (existsSync(trace) ? readFileSync(trace, 'utf8').split('\n').filter(Boolean) : []) };
}
/** Le lead ajoute `src/b<rang>.ts` sur main : un fichier que le run ne touche pas. */
const AJOUTE = `mkdir -p $R/src && echo "// lead" > $R/src/b$c.ts && git -C $R add src && git -C $R ${IDS} commit -qm "lead b$c"`;
const carte = (repo: string) => git(repo, 'show', 'main:.cadence/carte.md').split('\n');
/** La session : une ligne ajoutée à la carte (comme chaque lot), et son fichier. */
const lotAvecCarte = (cwd: string) => { writeFileSync(join(cwd, '.cadence/carte.md'), `${readFileSync(join(cwd, '.cadence/carte.md'), 'utf8')}- ligne du lot\n`); commite('fait.txt')(cwd); };

describe('L1149 revue, M1 : la carte fusionnée par union n\'est pas un recouvrement', () => {
  it('le lot et un autre lot ajoutent chacun une ligne à .cadence/carte.md : rebase par union, porte ciblée, les deux lignes intégrées', () => {
    const lead = `echo "- ligne du lead" >> $R/.cadence/carte.md && ${AJOUTE.replace('add src', 'add -A')}`;
    const { repo, trace } = depotVitest(1, lead), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([lotAvecCarte]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'liee .cadence/carte.md fait.txt src/b0.ts']); // la carte, des deux côtés, est dans la sélection
    expect(carte(repo)).toEqual(['# Carte', '', '- ligne de base', '- ligne du lead', '- ligne du lot']); // chaque ligne une fois
    expect(e.cible_avancee?.[0].fichiers).toEqual(['.cadence/carte.md', 'src/b0.ts']);
    expect(e.portes?.map((p) => [p.ciblee, p.ok])).toEqual([[false, true], [true, true]]);
    expect(l.join('\n')).not.toMatch(/\(2\/3\)|conflit|fusion par union/);
  });

  it('la même ligne de la carte modifiée des deux côtés (union à relire) : chemin de L723, porte complète rejouée et union dite', () => {
    const lead = `sed -i 's/ligne de base/ligne de base (lead)/' $R/.cadence/carte.md && git -C $R ${IDS} commit -qam "lead carte"`;
    const { repo, trace } = depotVitest(1, lead), { l, out } = io();
    const modifie = (cwd: string) => { writeFileSync(join(cwd, '.cadence/carte.md'), '# Carte\n\n- ligne de base (lot)\n'); commite('fait.txt')(cwd); };
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([modifie]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'complete']);
    expect(e.cible_avancee).toBeUndefined();
    expect(l.join('\n')).toMatch(/rebase et porte rejouée \(2\/3\)/);
    expect(l.join('\n')).toMatch(/fusion par union au rebase sur main .* fichiers : \.cadence\/carte\.md — à relire \(L970\)/);
  });

  it('la carte en union ET un fichier commun sans union : recouvrement, porte complète (l\'union de l\'un n\'excuse pas l\'autre)', () => {
    const lead = `echo "- ligne du lead" >> $R/.cadence/carte.md && echo fin >> $R/commun.txt && git -C $R ${IDS} commit -qam "lead"`;
    const { repo, trace } = depotVitest(1, lead), { out } = io();
    const modifie = (cwd: string) => { writeFileSync(join(cwd, 'commun.txt'), 'début\ncommun\n'); lotAvecCarte(cwd); };
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([modifie]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'complete']);
    expect(e.cible_avancee).toBeUndefined();
    expect(git(repo, 'show', 'main:commun.txt')).toBe('début\ncommun\nfin');
  });
});

describe('L1149 revue, M3 : la cible avance encore entre le rebase disjoint et le tour suivant', () => {
  it('un deuxième commit disjoint arrive juste après le rebase : la porte reste ciblée, l\'avance de plus est prise à l\'intégration', () => {
    const { repo, trace } = depotVitest(1, AJOUTE), l: string[] = [];
    let fait = false;
    const out = (x: string) => { // le lead commite entre le rebase disjoint (dit ici) et la relecture de la cible au tour suivant
      l.push(x);
      if (fait || !/rebasé, porte rejouée sur le sha rebasé/.test(x)) return;
      fait = true; mkdirSync(join(repo, 'src'), { recursive: true }); writeFileSync(join(repo, 'src/c.ts'), '// lead\n');
      git(repo, 'add', 'src'); git(repo, ...ID, 'commit', '-qm', 'lead c');
    };
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'liee fait.txt src/b0.ts', 'liee fait.txt src/b0.ts src/c.ts']);
    expect(e.portes?.map((p) => [p.ciblee, p.ok])).toEqual([[false, true], [true, true], [true, true]]);
    expect(e.cible_avancee?.map((a) => a.fichiers)).toEqual([['src/b0.ts'], ['src/c.ts']]);
    expect(git(repo, 'log', '--format=%s', '-3')).toBe('ajoute fait.txt\nlead c\nlead b0');
    expect(l.join('\n')).not.toMatch(/\(2\/3\)/);
  });

  it('après le rebase disjoint, la cible change un fichier du lot pendant la porte ciblée : chemin de L723 une fois, porte complète, intégré', () => {
    // la cible épinglée ne sert qu'un tour : le tour d'après relit la branche (sinon le run tournerait sur la même cible jusqu'au refus)
    const lead = `if [ $c = 0 ]; then ${AJOUTE}; else echo fin >> $R/commun.txt && git -C $R ${IDS} commit -qam "lead commun"; fi`;
    const { repo, trace } = depotVitest(2, lead), { l, out } = io();
    const modifie = (cwd: string) => { writeFileSync(join(cwd, 'commun.txt'), 'début\ncommun\n'); commite('fait.txt')(cwd); };
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([modifie]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'liee commun.txt fait.txt src/b0.ts', 'complete']);
    expect(e.portes?.map((p) => p.ciblee)).toEqual([false, true, false]);
    expect(l.join('\n')).toMatch(/rebase et porte rejouée \(2\/3\)/);
    expect(git(repo, 'show', 'main:commun.txt')).toBe('début\ncommun\nfin');
  });

  it('suiviCible.cible : la cible du rebase une seule fois, et seulement tant que HEAD est le sha rebasé', () => {
    const repo = depot(), lire = (x: string) => `lue ${x}`;
    const s = suiviCible();
    expect(s.cible(repo, lire, 'a')).toBe('lue a'); // aucun rebase disjoint : la branche relue
    s.rebase(repo, 'jugee', 'sur');
    expect(s.cible(repo, lire, 'a')).toBe('sur');
    expect(s.cible(repo, lire, 'a')).toBe('lue a'); // consommée
    s.rebase(repo, 'jugee', 'sur');
    commite('autre.txt')(repo); // le lot a changé depuis le rebase : la branche relue
    expect(s.cible(repo, lire, 'b')).toBe('lue b');
  });
});

describe('L1149 revue, M4 : la sélection est relue après un commit de régénération', () => {
  it('l\'avance disjointe change ce que run.regenerate produit : le commit de régénération est jugé par la porte complète, pas par la sélection d\'avant', () => {
    const yaml = 'run:\n  regenerate:\n    - command: "ls src > gen.txt 2>/dev/null || true"\n';
    const { repo, trace } = depotVitest(1, AJOUTE, { yaml, base: { 'gen.txt': '' } }), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(l.join('\n')).toMatch(/fichiers générés régénérés avant la porte \(run\.regenerate, L781\) : commit \w+ \(gen\.txt\)/);
    expect(trace()).toEqual(['complete', 'complete']); // jamais « liee fait.txt src/b0.ts », qui ne visait pas gen.txt
    expect(e.portes?.map((p) => [p.ciblee, p.ok])).toEqual([[false, true], [false, true]]);
    expect(git(repo, 'show', 'main:gen.txt')).toBe('b0.ts');
    expect(e.detail).not.toMatch(/porte ciblée après avance disjointe de la cible \(L1149\) : tests touchés/); // le détail ne dit pas ciblée une porte complète
  });

  it('passe 4, mineur : le journal ne finit pas sur « porte ciblée » quand la sélection relue joue la suite complète', () => {
    const yaml = 'run:\n  regenerate:\n    - command: "ls src > gen.txt 2>/dev/null || true"\n';
    const { repo } = depotVitest(1, AJOUTE, { yaml, base: { 'gen.txt': '' } }), { l, out } = io();
    executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    const dites = l.filter((x) => x.startsWith(AVANCE));
    expect(dites.at(-1)).toMatch(/^porte ciblée après avance disjointe de la cible \(L1149\) : suite complète jouée — le lot a changé depuis le rebase/);
    expect(dites.filter((x) => x.includes('suite complète jouée'))).toHaveLength(1); // dite une fois
  });

  it('suiviCible.etape : la perte de la porte ciblée est dite une fois ; sans rebase, rien ; avec run.fastGate, la ligne de la porte rapide suffit', () => {
    const repo = depot(), s = suiviCible();
    expect(s.etape(repo, 'HEAD', null, {}, ['x']).ligne).toBeUndefined(); // jamais rebasé : rien à corriger
    s.rebase(repo, git(repo, 'rev-parse', 'HEAD'), 'sur');
    commite('gen.txt')(repo); // HEAD a bougé après le rebase
    expect(s.etape(repo, 'HEAD', null, {}, ['x'])).toMatchObject({ commandes: ['x'], ciblee: false, ligne: expect.stringMatching(/^porte ciblée après avance disjointe de la cible \(L1149\) : suite complète jouée/) });
    expect(s.etape(repo, 'HEAD', null, {}, ['x']).ligne).toBeUndefined(); // une fois
    const r = suiviCible(), cfg = lirePorteRapide({ fastGate: true }, { test: 'vitest run' }, 'cadence.yaml');
    r.rebase(repo, git(repo, 'rev-parse', 'HEAD~1'), 'sur');
    commite('autre.txt')(repo);
    expect(r.etape(repo, 'HEAD~1', cfg, {}, ['x']).ligne).toMatch(/^porte rapide \(run\.fastGate\)/); // la porte du run, dite par sa propre ligne
  });

  it('suiviCible.aJouer : les commandes choisies tant que HEAD est le commit vu par etape ; relues sinon', () => {
    const repo = depot(), s = suiviCible(), relire = () => ['relues'];
    s.etape(repo, 'HEAD', null, {}, ['x']);
    expect(s.aJouer(['choisies'], relire, { worktree: repo }, () => {})).toEqual(['choisies']);
    commite('gen.txt')(repo);
    expect(s.aJouer(['choisies'], relire, { worktree: repo }, () => {})).toEqual(['relues']);
  });
});

describe('L1149 revue, M5 : une commande liée qui porte --root reçoit des chemins que vitest retrouve', () => {
  const projet = () => {
    const r = dossierTemp('racine-');
    git(r, 'init', '-q', '-b', 'main');
    for (const [f, t] of Object.entries({ 'sous/lib.mjs': 'export const un = 1;\n',
      'sous/test/a.test.mjs': `import { it, expect } from 'vitest';\nimport { un } from '../lib.mjs';\nit('vert', () => expect(un).toBe(1));\n` })) {
      mkdirSync(dirname(join(r, f)), { recursive: true }); writeFileSync(join(r, f), t);
    }
    git(r, 'add', '-A'); git(r, ...ID, 'commit', '-qm', 'base');
    const depart = git(r, 'rev-parse', 'HEAD');
    writeFileSync(join(r, 'sous/lib.mjs'), 'export const un = 1; // touché\n'); git(r, ...ID, 'commit', '-qam', 'lot');
    return { r, depart };
  };

  it('--root=<dossier> (dérivée de porte.test) et -r <dossier> (déclarée) : chemins absolus ; sans racine, relatifs comme avant', () => {
    const { r, depart } = projet();
    const derivee = lirePorteRapide({ fastGate: true }, { test: 'npx vitest run --root=sous' }, 'c')!;
    expect(derivee.command).toBe('npx vitest related --run --root=sous {files}');
    expect(selectionner(r, depart, derivee).commande).toBe(`npx vitest related --run --root=sous ${join(r, 'sous/lib.mjs')}`);
    const declaree = { command: 'npx vitest related --run -r sous {files}', dir: '.', full: ['cadence.yaml'] };
    expect(selectionner(r, depart, declaree).commande).toBe(`npx vitest related --run -r sous ${join(r, 'sous/lib.mjs')}`);
    // ni --reporter ni --run ne sont une racine
    const sans = { command: 'npx vitest related --run --reporter=dot {files}', dir: '.', full: ['cadence.yaml'] };
    expect(selectionner(r, depart, sans).commande).toBe('npx vitest related --run --reporter=dot sous/lib.mjs');
  });

  it('vrai vitest, porte « vitest run --root=sous » : la commande liée joue le test du fichier touché (avant : « No test files found », suite complète)', () => {
    const { r, depart } = projet();
    symlinkSync(join(process.cwd(), 'node_modules'), join(r, 'node_modules'), 'dir');
    const cfg = lirePorteRapide({ fastGate: true }, { test: 'npx vitest run --root=sous' }, 'c')!;
    const liee = selectionner(r, depart, cfg).commande!.replace(/^npx vitest/, `${process.execPath} ${join(process.cwd(), 'node_modules/vitest/vitest.mjs')}`);
    const env = { ...process.env, CI: '1', AI_AGENT: '', CLAUDECODE: '', NO_COLOR: '1', FORCE_COLOR: '0' };
    const jouee = spawnSync('bash', ['-c', `${liee} --reporter=default`], { cwd: r, encoding: 'utf8', timeout: 120_000, env });
    const sortie = `${jouee.stdout}${jouee.stderr}`;
    expect(sortie).not.toMatch(/No test files found/);
    expect(sortie).toMatch(/Test Files\s+1 passed/);
    expect(jouee.status).toBe(0);
    // le chemin d'avant la correction, compté depuis la racine du dépôt, ne trouve rien sous --root : ce que la revue a vu
    const avant = spawnSync('bash', ['-c', `${liee.replace(join(r, 'sous/lib.mjs'), 'sous/lib.mjs')} --reporter=default`], { cwd: r, encoding: 'utf8', timeout: 120_000, env });
    expect(`${avant.stdout}${avant.stderr}`).toMatch(/No test files found/);
  }, 240_000);
});

describe('L1149 revue, m1 : une porte ciblée repliée sur la suite complète n\'est pas comptée ciblée', () => {
  it('la commande liée ne trouve aucun test : la suite complète est rejouée, portes[].ciblee est faux', () => {
    const { repo, trace } = depotVitest(1, AJOUTE, { liee: 'echo "No test files found, exiting with code 0"' }), { out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'liee fait.txt src/b0.ts', 'complete']); // la commande liée, puis la suite complète à sa place
    expect(e.portes?.map((p) => [p.ciblee, p.ok])).toEqual([[false, true], [false, true]]);
  });

  it('une marque de repli laissée par une porte coupée ne déclasse pas la porte ciblée suivante', () => {
    // posée pendant la porte complète (dossier git du worktree), elle est retirée avant la porte ciblée, qui a bien joué ses tests
    const lead = `touch "$(git rev-parse --absolute-git-dir)/cadence-porte-repli" && ${AJOUTE}`;
    const { repo, trace } = depotVitest(1, lead), { out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out });
    expect(e.etat).toBe('integre');
    expect(trace()).toEqual(['complete', 'liee fait.txt src/b0.ts']);
    expect(e.portes?.map((p) => p.ciblee)).toEqual([false, true]);
  });

  it('jouer pose la marque seulement au repli ; repliJoue la lit une fois ; lirePorteJouee relit la commande avec --repli', () => {
    const repo = depot(), marque = join(git(repo, 'rev-parse', '--absolute-git-dir'), 'cadence-porte-repli'), muet = { out: () => {}, err: () => {} };
    expect(jouer('echo vert', 'exit 9', muet, marque)).toBe(0);
    expect(repliJoue(repo)).toBe(false);
    expect(jouer('echo "No test files found, exiting with code 0"', 'exit 0', muet, marque)).toBe(0);
    expect(repliJoue(repo)).toBe(true);
    expect(repliJoue(repo)).toBe(false);
    const cmd = `${process.execPath} ${SCRIPT} --jouer 'a b' --sinon 'c d'`;
    expect(lirePorteJouee(`${cmd} --repli /x/y`)).toEqual({ liee: 'a b', complete: 'c d' });
    expect(lirePorteJouee(`${cmd} --autre /x/y`)).toBeNull();
  });
});

describe('L1149 revue, M6 : la livraison de run.loop après une porte sans verdict', () => {
  /** Un faux raf (`list` : aucun lot revu) et, à côté, un faux cadence.js : `verify --gate --sha X` note un verdict (`code`) pour X, comme la vraie. */
  function faux(code = 0): { raf: string; cadence: string; livraisons: () => string[] } {
    const d = dossierTemp('raf-'), raf = join(d, 'raf.mjs'), cadence = join(d, 'cadence.js'), livre = join(d, 'livre');
    writeFileSync(raf, `if (process.argv[2] === 'list') console.log('[]');\n`);
    writeFileSync(cadence, `const { execFileSync } = require('node:child_process'), a = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(livre)}, a.join(' ').replace(/[0-9a-f]{7,}/, 'SHA') + '\\n');
if (a[0] === 'verify') import(${JSON.stringify(join(process.cwd(), 'scripts/verdicts-porte.mjs'))}).then((m) => {
  m.noterVerdict(process.cwd(), execFileSync('git', ['rev-parse', a[3]], { encoding: 'utf8' }).trim(), ${code}, new Date());
  if (${code}) { console.log('FAIL test/x.test.ts'); process.exit(1); }
});\n`);
    return { raf, cadence, livraisons: () => (existsSync(livre) ? readFileSync(livre, 'utf8').trim().split('\n') : []) };
  }
  /**
   * t1 (revue 3 du 12-12) : le VRAI hook pre-push, posé par `raf hook install` (paquet jetable construit depuis src/, test/global-setup.ts) avec un `raf`
   * réel en tête du PATH. Ses refus sont préfixés « raf: » (src/cli/gates.ts, overridable) ; l'ancien faux hook ne l'était pas et cachait le défaut.
   */
  function hook(repo: string): void {
    const pkg = process.env.CADENCE_TEST_PACKAGE;
    expect(pkg, 'paquet jetable de test/global-setup.ts').toBeTruthy();
    const bin = dossierTemp('raf-bin-'), raf = join(bin, 'raf');
    writeFileSync(raf, `#!/bin/sh\nexec ${process.execPath} ${join(pkg!, 'bin/raf.js')} "$@"\n`); chmodSync(raf, 0o755);
    process.env.PATH = `${bin}${delimiter}${process.env.PATH}`; // le hook appelle `raf` ; rendu par afterEach
    const r = spawnSync(raf, ['hook', 'install'], { cwd: repo, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(repo, '.git/hooks/pre-push'), 'utf8')).toContain('raf hook pre-push "$@"');
  }
  /** Un dépôt à boucle (run.loop, deliver:), un lot L1 au plan, un remote nu et le hook pre-push. */
  function livrable(n: number, lead: string): { repo: string; nu: string; trace: () => string[] } {
    const p = depotVitest(n, lead, { yaml: 'run:\n  loop: true\ndeliver:\n  ci: none\n  deploy: [echo ok]\n  verify: []\n',
      base: { '.cadence/raf.yaml': 'version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Bouton\n    status: doing\n' } });
    const nu = join(dossierTemp('nu-'), 'o.git');
    git(p.repo, 'init', '-q', '--bare', nu); git(p.repo, 'remote', 'add', 'origin', nu); git(p.repo, 'push', '-q', 'origin', 'main');
    hook(p.repo);
    return { ...p, nu };
  }
  const revue = (cwd: string) => writeFileSync(`${cwd}.revue.json`, JSON.stringify({ revue: 'conforme' }));
  const lancer = (repo: string, raf: string) => {
    const o = io(), e = executerRun({ repo, demande: 'x', lot: 'L1', raf, exec: fauxClaude([commite('fait.txt'), revue]), out: o.out, attendre: null });
    return { e, journal: o.l.join('\n'), boucle: (JSON.parse(readFileSync(e.fichier, 'utf8')) as typeof e).boucle };
  };

  it('avance disjointe, porte ciblée (aucun verdict au sha rebasé) : la porte de livraison est jouée pour ce sha, puis le push et deliver passent', () => {
    const l = livrable(1, AJOUTE), f = faux();
    const x = lancer(l.repo, f.raf);
    expect(x.e.etat).toBe('integre');
    expect(l.trace()).toEqual(['complete', 'liee fait.txt src/b0.ts']);
    expect(f.livraisons()).toEqual(['verify --gate --sha SHA', 'deliver']);
    expect(git(l.repo, '--git-dir', l.nu, 'rev-parse', 'main')).toBe(git(l.repo, 'rev-parse', 'main')); // poussé
    expect(x.boucle?.livraison).toMatchObject({ ok: true, detail: 'cadence deliver vert' });
    const sha = git(l.repo, 'rev-parse', '--short=7', 'main');
    expect(x.journal).toContain(`livraison (L1149) : ${sha} intégré sans verdict de porte, refusé par le hook pre-push : porte de livraison jouée (cadence verify --gate --sha ${sha})`);
  });

  it('sans avance (porte complète, verdict noté) : aucune porte de livraison de plus, le push passe au premier coup', () => {
    const l = livrable(0, 'true'), f = faux();
    const x = lancer(l.repo, f.raf);
    expect(x.e.etat).toBe('integre');
    expect(l.trace()).toEqual(['complete']);
    expect(f.livraisons()).toEqual(['deliver']);
    expect(x.journal).not.toContain('livraison (L1149)');
  });

  it('porte de livraison rouge : rien n\'est poussé ni livré, le détail le dit', () => {
    const l = livrable(1, AJOUTE), f = faux(1);
    const x = lancer(l.repo, f.raf);
    expect(x.e.etat).toBe('integre'); // l'intégration reste faite
    expect(f.livraisons()).toEqual(['verify --gate --sha SHA']);
    expect(git(l.repo, '--git-dir', l.nu, 'rev-parse', 'main')).not.toBe(git(l.repo, 'rev-parse', 'main'));
    const sha = git(l.repo, 'rev-parse', '--short=7', 'main');
    expect(x.boucle?.livraison).toMatchObject({ ok: false, detail: `push non fait : porte de livraison rouge pour ${sha} (cadence verify --gate --sha ${sha}) : FAIL test/x.test.ts` });
  });

  it('vrai git, vrai hook : après le refus, git écrit encore ses lignes ; raisonPush rend la ligne du hook, pas « failed to push some refs »', () => {
    const l = livrable(0, 'true');
    commite('autre.txt')(l.repo); // un sha sans verdict
    const r = spawnSync('git', ['push', 'origin', 'main'], { cwd: l.repo, encoding: 'utf8' }), sortie = `${r.stdout}${r.stderr}`.trim(); // comme jouer (boucle.ts)
    expect(r.status).not.toBe(0);
    expect(sortie.split('\n').at(-1)).toMatch(/^error: failed to push some refs/); // ce que gardait derniere()
    const sha = git(l.repo, 'rev-parse', '--short=7', 'HEAD'), refus = `push refusé — ${sha} : aucun verdict de la porte pour ce sha ; la rejouer : cadence verify --gate --sha ${sha} (vert, le push passe) ; CADENCE_PUSH_UNGATED=1 git push … pour passer outre`;
    expect(sortie.split('\n')).toContain(`raf: ${refus}`); // la ligne du vrai hook, préfixée
    expect(SANS_VERDICT.exec(sortie)?.[1]).toBe(sha);
    expect(raisonPush(sortie)).toBe(refus);
  });

  describe('pousser, cas par cas', () => {
    const REFUS = 'push refusé — abc1234 : aucun verdict de la porte pour ce sha ; la rejouer : cadence verify --gate --sha abc1234';
    /** Un `jouer` qui rend ces résultats dans l'ordre et note ses appels. */
    const scene = (...rendus: { ok: boolean; sortie: string }[]) => {
      const appels: string[] = [], dits: string[] = [];
      const r = pousser((cmd, args) => { appels.push(args.join(' ')); return rendus.shift()!; }, '/x/cadence.js', '/depot', 'main', (t) => dits.push(t));
      return { r, appels, dits };
    };

    it('le motif lit le vrai refus du hook (gateRefusal) pour un sha sans verdict, pas celui d\'un verdict rouge', () => {
      const repo = depot(), sha = git(repo, 'rev-parse', 'HEAD'), entree = `refs/heads/main ${sha} refs/heads/main ${'0'.repeat(40)}\n`;
      const sans = gateRefusal(repo, true, entree, '.cadence/raf.yaml')!;
      expect(SANS_VERDICT.exec(sans)?.[1]).toBe(sha.slice(0, 7));
      noterVerdict(repo, sha, 1, new Date());
      const rouge = gateRefusal(repo, true, entree, '.cadence/raf.yaml')!;
      expect(rouge).toContain('sa porte est rouge');
      expect(SANS_VERDICT.test(rouge)).toBe(false);
    });

    it('push vert : un seul appel ; refus d\'une autre nature (verdict rouge, réseau) : rendu tel quel, la porte n\'est pas jouée', () => {
      expect(scene({ ok: true, sortie: '' }).appels).toEqual(['push origin main']);
      for (const sortie of ['push refusé — abc1234 : sa porte est rouge (verdict du 2026-12-12)', 'fatal: unable to access \'https://x/\': Could not resolve host']) {
        const s = scene({ ok: false, sortie });
        expect(s.appels).toEqual(['push origin main']);
        expect(s.r).toEqual({ ok: false, sortie });
        expect(s.dits).toEqual([]);
      }
    });

    it('sans verdict : la porte est jouée pour le sha que le hook a refusé, puis le push retenté une seule fois', () => {
      const s = scene({ ok: false, sortie: REFUS }, { ok: true, sortie: 'vert' }, { ok: true, sortie: '' });
      expect(s.appels).toEqual(['push origin main', '/x/cadence.js verify --gate --sha abc1234', 'push origin main']);
      expect(s.r.ok).toBe(true);
      expect(s.r.detail).toBeUndefined();
    });

    it('le réseau tombe après la porte de livraison verte : le détail dit que le verdict est noté et que le push a échoué, avec la raison de git', () => {
      const s = scene({ ok: false, sortie: REFUS }, { ok: true, sortie: 'vert' }, { ok: false, sortie: 'x\nfatal: unable to access \'https://x/\': Could not resolve host' });
      expect(s.r.ok).toBe(false);
      expect(s.r.detail).toBe('push en échec après la porte de livraison verte de abc1234 (verdict noté) : fatal: unable to access \'https://x/\': Could not resolve host');
    });

    it('la cible a encore avancé pendant la porte de livraison : le second refus nomme le nouveau sha, la porte n\'est pas rejouée en boucle', () => {
      const autre = REFUS.replace(/abc1234/g, 'def5678');
      const s = scene({ ok: false, sortie: REFUS }, { ok: true, sortie: 'vert' }, { ok: false, sortie: autre });
      expect(s.appels).toHaveLength(3);
      expect(s.r.detail).toBe(`push en échec après la porte de livraison verte de abc1234 (verdict noté) : ${autre}`);
    });

    it('second refus avec la vraie fin de git (« error: failed to push some refs ») : le détail nomme le refus du hook et son sha, pas la ligne de git', () => {
      const autre = REFUS.replace(/abc1234/g, 'def5678'), sortie = `${autre}\nTo /srv/nu.git\nerror: failed to push some refs to '/srv/nu.git'\n`;
      const s = scene({ ok: false, sortie: REFUS }, { ok: true, sortie: 'vert' }, { ok: false, sortie });
      expect(s.r.detail).toBe(`push en échec après la porte de livraison verte de abc1234 (verdict noté) : ${autre}`);
    });

    it('raisonPush : la ligne du refus du hook où qu\'elle soit ; sinon la dernière ligne non vide', () => {
      expect(raisonPush(`push refusé — abc1234 : sa porte est rouge\nerror: failed to push some refs to 'x'`)).toBe('push refusé — abc1234 : sa porte est rouge');
      expect(raisonPush('x\nfatal: unable to access \'https://x/\': Could not resolve host\n\n')).toBe('fatal: unable to access \'https://x/\': Could not resolve host');
      expect(raisonPush('')).toBe('');
    });

    it('t1 : le préfixe « raf: » du vrai hook est reconnu et retiré ; « push passé outre » n\'est pas un refus ; un autre préfixe ne compte pas', () => {
      const git = `To /srv/nu.git\n ! [remote rejected] main -> main (pre-push hook declined)\nerror: failed to push some refs to '/srv/nu.git'`;
      expect(raisonPush(`raf: push refusé — abc1234 : sa porte est rouge\n${git}`)).toBe('push refusé — abc1234 : sa porte est rouge');
      // porte passée outre, puis refus de la revue : la raison est le refus, pas la ligne qui passe outre
      const outre = 'raf: push passé outre — abc1234 : aucun verdict de la porte pour ce sha — CADENCE_PUSH_UNGATED=1 est posée';
      expect(raisonPush(`${outre}\nraf: push refusé — abc1234 emporte des commits de lots sans verdict de revue postérieur : L1\n${git}`))
        .toBe('push refusé — abc1234 emporte des commits de lots sans verdict de revue postérieur : L1');
      expect(raisonPush(`${outre}\n${git}`)).toBe('error: failed to push some refs to \'/srv/nu.git\'');
      // une ligne qui ne commence ni par le refus ni par « raf: » n'est pas celle du hook local
      expect(raisonPush(`remote: raf: push refusé — abc1234 : x\n${git}`)).toBe('error: failed to push some refs to \'/srv/nu.git\'');
      expect(raisonPush(`rafx: push refusé — abc1234 : x\n${git}`)).toBe('error: failed to push some refs to \'/srv/nu.git\'');
    });

    it('t1 : second refus du vrai hook (préfixé « raf: ») suivi de la fin de git : le détail nomme le refus et son nouveau sha', () => {
      const autre = REFUS.replace(/abc1234/g, 'def5678'), sortie = `raf: ${autre}\nTo /srv/nu.git\nerror: failed to push some refs to '/srv/nu.git'\n`;
      const s = scene({ ok: false, sortie: `raf: ${REFUS}` }, { ok: true, sortie: 'vert' }, { ok: false, sortie });
      expect(s.appels).toEqual(['push origin main', '/x/cadence.js verify --gate --sha abc1234', 'push origin main']);
      expect(s.r.detail).toBe(`push en échec après la porte de livraison verte de abc1234 (verdict noté) : ${autre}`);
    });
  });
});
