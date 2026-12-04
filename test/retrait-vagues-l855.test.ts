import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { PLAN_LEGACY } from '../src/plan/plan-config.js';
import { porteWarnings, readPorteConfig, setConfigNotice } from '../src/porte/porte-config.js';
import { tourRow, tourStaleBranchLines, tourWorktreeLines } from '../src/lead/lead.js';
import { clePorte, cleDuTexte, inconnuesDePorte, migrerPorte, PORTE_KEYS } from '../scripts/cle-porte.mjs';
import { commandesNommees } from '../scripts/commandes-du-brief.mjs';
import { brancheDeLot } from './montage-sans-vague.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L855 (D-51, retrait des vagues R6, docs/etudes/retrait-vagues.md §4) : le vivant sort de src/orchestrate/ et le dossier est supprimé ; la clé
// orchestrate: s'appelle porte: (cadence migrate la renomme), une clé inconnue avertit sans refuser (Q5 du compte pro) ; plus aucun message ne propose
// cadence orchestrate (coupé depuis L850), worktree de vague d'avant le retrait compris.

const RACINE = join(import.meta.dirname, '..');
const lire = (f: string) => readFileSync(join(RACINE, f), 'utf8');

/** Les fichiers .ts, .tsx et .mjs sous `dir` (récursif, sans node_modules ni dist). */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'node_modules' || n === 'dist') return [];
    return statSync(p).isDirectory() ? sources(p) : /\.(ts|tsx|mjs)$/.test(n) ? [p] : [];
  });
}

/** Le texte sans ses commentaires (`//` en fin de ligne hors chaîne simple, blocs `/* … *\/`) : ce qui reste, ce sont le code et les chaînes affichées. */
const sansCommentaires = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** Les 25 fichiers sortis de src/orchestrate/ (R6 : rien d'autre ne change, seuls les fichiers bougent), à leur nouvelle place. */
const DEPLACES: Record<string, string> = {
  workers: 'porte/workers', 'gate-parts': 'porte/gate-parts', baseline: 'porte/baseline', 'ci-parity': 'porte/ci-parity', worktree: 'porte/worktree', lock: 'porte/lock', git: 'porte/git', 'no-test': 'porte/no-test',
  accept: 'acceptation/accept', 'accept-regles': 'acceptation/accept-regles', 'fiche-amendee': 'acceptation/fiche-amendee', 'maquette-ecran': 'acceptation/maquette-ecran',
  registry: 'registre/registry', status: 'registre/status', 'plafond-lead': 'registre/plafond-lead', 'command-args': 'registre/command-args',
  launch: 'session-claude/launch', result: 'session-claude/result', sandbox: 'session-claude/sandbox', snapshot: 'session-claude/snapshot',
  continue: 'lead/tirage', decisions: 'plan/notes-programme', geste: 'hook/geste', guard: 'duree', state: 'perf/decision-constat',
};

describe('R6 — src/orchestrate/ n\'existe plus (mesure de fin de docs/etudes/retrait-vagues.md §4)', () => {
  it('le dossier est supprimé et ses 25 fichiers vivants sont à leur nouvelle place', () => {
    expect(existsSync(join(RACINE, 'src/orchestrate'))).toBe(false);
    expect(Object.keys(DEPLACES)).toHaveLength(25);
    for (const [avant, apres] of Object.entries(DEPLACES)) expect(existsSync(join(RACINE, 'src', `${apres}.ts`)), `${avant} → ${apres}`).toBe(true);
  });

  it('aucun import, aucun chemin de module ne vise plus src/orchestrate/ (src, v2/src, scripts, test, plugins)', () => {
    const fichiers = ['src', 'v2/src', 'v2/test', 'scripts', 'test', 'plugins/cadence-hud/hooks', 'plugins/cadence-hud/tests'].flatMap((d) => sources(join(RACINE, d)));
    const fautifs = fichiers.filter((f) => /(?:from\s+|import\(\s*|new URL\(\s*)['"`][^'"`]*\/orchestrate\/[^'"`]*\.(?:js|ts)['"`]/.test(readFileSync(f, 'utf8')));
    expect(fautifs.map((f) => relative(RACINE, f))).toEqual([]);
  });

  it('PACKAGE_ROOT, deux niveaux au-dessus de src/session-claude/, reste la racine du paquet', async () => {
    const { PACKAGE_ROOT } = await import('../src/session-claude/snapshot.js');
    expect(existsSync(join(PACKAGE_ROOT, 'package.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).name).toBe('@sylad/cadence');
  });
});

describe('aucun message ne propose plus cadence orchestrate (coupé depuis L850)', () => {
  /** Ce qui propose la commande coupée : son nom suivi d'un argument, ou une de ses options de vague. */
  const PROPOSE = /cadence orchestrate (?!est retiré|  )\S|orchestrate --(?:status|resume|remove-worktree|continue|integrate|replay|answer|drop)/;
  /** Les seuls endroits permis : la réponse de la commande coupée et sa ligne d'aide (cli.ts), la marque qui reconnaît le hook pre-push d'une vague d'avant (hook.ts). */
  const PERMIS = new Set(['src/cli.ts:cadence orchestrate est retiré', 'src/cli.ts:cadence orchestrate   retiré', 'src/hook/hook.ts:# cadence orchestrate — hook pre-push temporaire']);

  it('src, v2/src, scripts et les hooks du greffon cadence-hud : aucune chaîne qui propose cadence orchestrate', () => {
    const fichiers = ['src', 'v2/src', 'scripts', 'plugins/cadence-hud/hooks'].flatMap((d) => sources(join(RACINE, d)));
    const fautifs = fichiers.flatMap((f) => sansCommentaires(readFileSync(f, 'utf8')).split('\n').filter((l) => PROPOSE.test(l) || /cadence orchestrate/.test(l)).map((l) => `${relative(RACINE, f)}: ${l.trim().slice(0, 140)}`))
      .filter((l) => ![...PERMIS].some((p) => l.startsWith(p.split(':')[0]!) && l.includes(p.slice(p.indexOf(':') + 1))));
    expect(fautifs).toEqual([]);
  });

  it('l\'aide : seule la ligne « cadence orchestrate   retiré » nomme la commande, aucune autre ligne ne cite orchestrate --status ni --continue', async () => {
    const out: string[] = [];
    expect(await run(['help'], { cwd: tempDir(), env: {}, out: (l) => out.push(l), err: () => {}, now: () => new Date() })).toBe(0);
    const lignes = out.join('\n').split('\n');
    expect(lignes.filter((l) => /orchestrate --/.test(l))).toEqual([]);
    expect(lignes.filter((l) => /cadence orchestrate\b/.test(l))).toHaveLength(1);
    expect(lignes.find((l) => l.includes('cadence migrate'))).toContain('renomme la clé orchestrate: de cadence.yaml en porte:');
  });

  it('cas du compte pro : un worktree de vague d\'avant le retrait, lot clos à la main — raf done passe sans rien proposer de coupé, le tour donne des gestes git et cadence run qui marchent', async () => {
    const repo = gitRepo();
    const io = () => { const out: string[] = [], err: string[] = []; return { out, err, io: { cwd: repo, env: { RAF_TODAY: '2026-11-30' }, out: (l: string) => out.push(l), err: (l: string) => err.push(l), now: () => new Date('2026-11-30T10:00:00Z') } }; };
    const raf = async (...argv: string[]) => { const r = io(); const code = await run(argv, r.io); return { code, out: r.out.join('\n'), err: r.err.join('\n') }; };
    expect((await raf('init', '--project', 'demo', '--no-hook')).code).toBe(0);
    expect((await raf('add', 'Écran de connexion')).code).toBe(0);
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "true"\n');
    execFileSync('git', ['add', '-A'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'chore: plan'], { cwd: repo });
    expect((await raf('start', 'L1')).code).toBe(0);
    execFileSync('git', ['commit', '-qam', 'plan: L1 démarré'], { cwd: repo });
    // la vague d'avant le retrait : branche cadence/<vague>/<projet>--<lot>, son worktree, sa config git, deux commits non intégrés, créée il y a 4 jours
    const branche = 'cadence/2026-11-20-0900/demo--L1', dir = join(tempDir(), 'wt-L1');
    brancheDeLot({ repo, dir, branch: branche, base: 'main', lot: 'demo:L1', created: Date.parse('2026-11-26T10:00:00Z') });
    for (const f of ['a.txt', 'b.txt']) {
      writeFileSync(join(dir, f), f);
      execFileSync('git', ['add', f], { cwd: dir });
      execFileSync('git', ['commit', '-qm', `feat(L1): ${f}`], { cwd: dir });
    }
    const done = await raf('done', 'L1');
    expect(done.code).toBe(0);
    expect(`${done.out}\n${done.err}`).not.toMatch(/orchestrate|vague/);
    const row = tourRow(repo, '2026-11-30');
    const tour = [...tourWorktreeLines([row], Date.parse('2026-11-30T10:00:00Z')), ...tourStaleBranchLines([row], Date.parse('2026-11-30T10:00:00Z'))];
    expect(tour.join('\n')).not.toContain('orchestrate');
    expect(tour[0]).toBe('worktrees de lot conservés, d\'avant le retrait des vagues (git worktree remove <chemin> puis git branch -D <branche> pour les retirer) :');
    const alerte = tour.find((l) => l.startsWith('⚠'))!;
    expect(alerte).toContain(`reprendre ses commits : git cherry-pick main..${branche}`);
    expect(alerte).toContain('ou relancer le lot : cadence run "<demande>" --lot L1');
    // les gestes proposés marchent tels quels : retirer le worktree puis la branche
    const retirer = alerte.slice(alerte.indexOf('puis la retirer : ') + 'puis la retirer : '.length);
    expect(retirer).toBe(`git worktree remove ${dir} && git branch -D ${branche}`);
    execFileSync('sh', ['-c', retirer], { cwd: repo, stdio: 'pipe' });
    expect(existsSync(dir)).toBe(false);
    expect(tourWorktreeLines([tourRow(repo, '2026-11-30')])).toEqual([]);
  });
});

/** Un cadence.yaml de `texte` dans un dossier neuf ; rend son chemin. */
function yaml(texte: string): string {
  const f = join(tempDir(), 'cadence.yaml');
  writeFileSync(f, texte);
  return f;
}

describe('clé porte: (L855, Q5) : l\'ancien nom se lit, une clé inconnue avertit sans refuser', () => {
  const BLOC = '  test: npm test\n  build: npm run build\n  testReplay: npm test -- {files}\n  accept: npx vitest run -c a.config.ts\n  prodAccess: true\n  verdict: echo {lot} {verdict}\n  spec: { dir: docs/ecrans }\n  continue: { maxEstimate: 1 }\n  worktreeDeps: [node_modules]\n  gate: { readsPlan: true }\n';

  it('porte: et orchestrate: (ancien nom) donnent la même configuration, clé par clé', () => {
    const neuve = readPorteConfig(yaml(`porte:\n${BLOC}`));
    expect(neuve).toEqual({ test: 'npm test', build: 'npm run build', testReplay: 'npm test -- {files}', accept: 'npx vitest run -c a.config.ts', prodAccess: true, verdict: 'echo {lot} {verdict}', spec: { dir: 'docs/ecrans' }, continue: { maxEstimate: 1 }, worktreeDeps: ['node_modules'], gate: { readsPlan: true } });
    expect(readPorteConfig(yaml(`orchestrate:\n${BLOC}`))).toEqual(neuve);
  });

  it('les deux clés : refusées à la lecture (revue r1, M1 : porte: l\'emportait et orchestrate.build se perdait en silence)', () => {
    const f = yaml('porte:\n  test: neuve\norchestrate:\n  test: ancienne\n  build: ancien\n');
    expect(() => readPorteConfig(f)).toThrow(`${f} : porte: et orchestrate: (son ancien nom) sont là toutes deux : la porte est refusée`);
    expect(() => porteWarnings(f)).toThrow('sont là toutes deux');
  });

  it('une clé inconnue (de vague ou inventée) et spec.render : ignorées, jamais refusées ; l\'avertissement les nomme toutes', () => {
    const f = yaml('porte:\n  test: npm test\n  precheck: false\n  review: { light: haiku }\n  inventee: 3\n  spec: { dir: docs/x, render: npx playwright test }\n');
    expect(readPorteConfig(f)).toEqual({ test: 'npm test', prodAccess: false, spec: { dir: 'docs/x' } });
    expect(porteWarnings(f)).toEqual([`⚠ ${f} : clé(s) inconnue(s), ignorée(s) : porte.precheck, porte.review, porte.inventee, porte.spec.render (connues : ${PORTE_KEYS.join(', ')}) — les retirer de porte:`]);
  });

  it('l\'ancien nom avertit même sans clé inconnue ; avec, une seule ligne dit les deux et ce que fait cadence migrate', () => {
    const seul = yaml('orchestrate:\n  test: npm test\n');
    expect(porteWarnings(seul)).toEqual([`⚠ ${seul} : orchestrate: est l'ancien nom de porte: (L855) — cadence migrate la renomme`]);
    const avec = yaml('orchestrate:\n  test: npm test\n  probe: true\n');
    expect(porteWarnings(avec)).toEqual([`⚠ ${avec} : orchestrate: est l'ancien nom de porte: (L855) ; clé(s) inconnue(s), ignorée(s) : orchestrate.probe (connues : ${PORTE_KEYS.join(', ')}) — cadence migrate la renomme et retire ces clés`]);
  });

  it('rien à dire : porte: aux clés connues, pas de clé du tout, fichier absent', () => {
    expect(porteWarnings(yaml('porte:\n  test: npm test\n  spec: { dir: docs/x }\n'))).toEqual([]);
    expect(porteWarnings(yaml('plan:\n  path: .cadence/raf.yaml\n'))).toEqual([]);
    expect(porteWarnings(join(tempDir(), 'absent.yaml'))).toEqual([]);
  });

  it('une clé connue à la valeur fausse reste refusée, nommée sous le nom lu (porte. ou orchestrate.)', () => {
    expect(() => readPorteConfig(yaml('porte:\n  prodAccess: oui\n'))).toThrow(/porte\.prodAccess : true ou false attendu/);
    expect(() => readPorteConfig(yaml('orchestrate:\n  prodAccess: oui\n'))).toThrow(/orchestrate\.prodAccess : true ou false attendu/);
    expect(() => readPorteConfig(yaml('porte:\n  continue: { jamais: 1 }\n'))).toThrow(/porte\.continue\.jamais inconnu/);
    expect(() => readPorteConfig(yaml('porte: [test]\n'))).toThrow(/porte doit être un objet/);
  });

  it('la CLI dit l\'avertissement sur stderr, une fois par commande même lu plusieurs fois, et à chaque commande ; rien pour porte: propre', async () => {
    const repo = gitRepo();
    const cmd = async (...argv: string[]) => { const err: string[] = []; const code = await run(argv, { cwd: repo, env: { RAF_TODAY: '2026-11-30' }, out: () => {}, err: (l) => err.push(l), now: () => new Date('2026-11-30T10:00:00Z') }); return { code, err }; };
    await cmd('init', '--project', 'demo', '--no-hook');
    await cmd('add', 'Un lot');
    await cmd('add', 'Un autre');
    writeFileSync(join(repo, 'cadence.yaml'), 'orchestrate:\n  test: "true"\n  probe: true\n');
    const ancien = (e: string[]) => e.filter((l) => l.includes('orchestrate: est l\'ancien nom de porte:'));
    for (const lot of ['L1', 'L2']) {
      await cmd('start', lot);
      const r = await cmd('done', lot);
      expect(r.code, r.err.join('\n')).toBe(0);
      expect(ancien(r.err)).toHaveLength(1);
      expect(ancien(r.err)[0]).toContain('orchestrate.probe');
    }
    writeFileSync(join(repo, 'cadence.yaml'), 'porte:\n  test: "true"\n');
    await cmd('add', 'Un troisième');
    await cmd('start', 'L3');
    const propre = await cmd('done', 'L3');
    expect(propre.code).toBe(0);
    expect(propre.err.filter((l) => l.startsWith('⚠'))).toEqual([]);
  });

  it('l\'avertissement est dit une fois par fichier tant que la commande dure, même lu plusieurs fois ; un autre fichier a le sien ; rien hors du CLI', () => {
    const dit: string[] = [];
    const a = yaml('orchestrate:\n  test: a\n'), b = yaml('orchestrate:\n  test: b\n');
    readPorteConfig(a);
    expect(dit).toEqual([]);
    setConfigNotice((l) => dit.push(l));
    try {
      readPorteConfig(a);
      readPorteConfig(a);
      readPorteConfig(b);
      readPorteConfig(b);
      expect(dit).toEqual(porteWarnings(a).concat(porteWarnings(b)));
    } finally {
      setConfigNotice(null);
    }
    readPorteConfig(a);
    expect(dit).toHaveLength(2);
  });

  it('le brief de cadence run nomme la porte sous le nom lu : porte.build et porte.test, orchestrate.* pour l\'ancien nom', () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'docs/specs/accueil'), { recursive: true });
    writeFileSync(join(dir, 'docs/specs/accueil/fiche.yaml'), 'ecran: {}\n');
    const brief = (doc: object) => commandesNommees(dir, clePorte(doc), 'Corrige le bouton').texte;
    const neuf = brief({ porte: { build: 'npx tsc', test: 'npx vitest run', accept: 'npx vitest run -c a.ts' } });
    expect(neuf).toContain('- Build (porte.build) : `npx tsc`.');
    expect(neuf).toContain('- Tests (porte.test) : `npx vitest run`.');
    expect(neuf).toContain('- Tests d\'acceptation (porte.accept) : `npx vitest run -c a.ts`');
    expect(neuf).not.toContain('orchestrate');
    expect(brief({ orchestrate: { build: 'npx tsc' } })).toContain('- Build (orchestrate.build) : `npx tsc`.');
  });

  it('clePorte et cleDuTexte (la lecture de cadence run, v2) : même choix que src/porte/porte-config.ts', () => {
    expect(clePorte({ porte: { test: 'a' }, orchestrate: { test: 'b' } })).toEqual({ cle: 'porte', valeur: { test: 'a' }, deux: true });
    expect(clePorte({ orchestrate: { test: 'b' } })).toEqual({ cle: 'orchestrate', valeur: { test: 'b' }, deux: false });
    expect(clePorte({ plan: {} })).toEqual({ cle: 'porte', valeur: undefined, deux: false });
    expect(clePorte(null)).toEqual({ cle: 'porte', valeur: undefined, deux: false });
    expect(clePorte(['orchestrate'])).toEqual({ cle: 'porte', valeur: undefined, deux: false });
    expect(cleDuTexte('orchestrate:\n  test: x\n')).toEqual({ cle: 'orchestrate', valeur: { test: 'x' }, deux: false });
    expect(inconnuesDePorte({ test: 'x', probe: true, spec: { dir: 'd', render: 'r' } })).toEqual(['probe', 'spec.render']);
    expect(inconnuesDePorte({ test: 'x', spec: 'docs' })).toEqual([]);
    expect(inconnuesDePorte(null)).toEqual([]);
  });
});

describe('cadence migrate : orchestrate: renommée porte:, clés de vague retirées, commentaires gardés (L855)', () => {
  it('le cadence.yaml de cadence : renommé, ses 5 clés de vague retirées avec leurs commentaires, la porte relue identique, le reste du texte intact', () => {
    const avant = lire('test/fixtures/cadence-yaml-avant-migration-3.0.0.yaml'); // copie figée du cadence.yaml de cadence avant sa migration (L1012)
    const m = migrerPorte(avant);
    expect(m.refus).toBeUndefined();
    expect(m.renommee).toBe(true);
    expect(m.retirees).toEqual(['escalation', 'probe', 'worktrees', 'precheck', 'testGate']);
    const apres = m.texte!;
    expect(apres).toMatch(/^porte:$/m);
    expect(apres).not.toMatch(/^orchestrate:/m);
    for (const parti of ['Escalade (L340', 'escalation: { model: fable }', 'Sonde de cas limites (L497', 'Mode worktree (L279', 'Précheck sur Sonnet (L328', 'testGate:']) expect(apres, parti).not.toContain(parti);
    for (const garde of ['# Porte de tests (L324', 'test: npx vitest run', '# Rejeu seul d\'un rouge', '# Garde-fous de qualité (L462)', '# Porte sur la machine libre (L639', 'overflow: mini-blue-wsl', '# Porte rapide de cadence run (L838']) expect(apres, garde).toContain(garde);
    // hors de la porte, pas un caractère ne bouge
    const hors = (t: string) => t.slice(t.indexOf('\n# Porte rapide de cadence run'));
    expect(hors(apres)).toBe(hors(avant));
    expect(readPorteConfig(yaml(apres))).toEqual(readPorteConfig(yaml(avant)));
    expect(porteWarnings(yaml(apres))).toEqual([]);
  });

  /** Un dépôt git avec son plan à .cadence/raf.yaml et `texte` pour cadence.yaml. */
  function depot(texte: string, plan = true): string {
    const repo = gitRepo();
    if (plan) {
      mkdirSync(join(repo, '.cadence'));
      writeFileSync(join(repo, '.cadence/raf.yaml'), 'version: 1\nproject: demo\nprefix: L\nlots: []\n');
    }
    writeFileSync(join(repo, 'cadence.yaml'), texte);
    return repo;
  }
  const migrate = async (repo: string, ...args: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await run(['migrate', ...args], { cwd: repo, env: {}, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date() });
    return { code, out, err: err.join('\n') };
  };
  const TEXTE = '# réglages\norchestrate:\n  # la suite\n  test: npm test\n  # contrôle préalable des vagues\n  precheck: false\n  spec:\n    dir: docs/ecrans\n    render: npx playwright test\n\nplan:\n  path: .cadence/raf.yaml\n';

  it('dépôt au plan déjà déplacé : la clé est renommée, les clés de vague retirées, la sortie le dit ; rejoué : rien à migrer', async () => {
    const repo = depot(TEXTE);
    const r = await migrate(repo);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['plan : déjà à .cadence/raf.yaml', 'lecteurs : rien à mettre à jour', 'cadence.yaml : orchestrate: renommée porte:', '  clés retirées (ne servaient qu\'aux vagues) : precheck, spec.render']);
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe('# réglages\nporte:\n  # la suite\n  test: npm test\n  spec:\n    dir: docs/ecrans\n\nplan:\n  path: .cadence/raf.yaml\n');
    const encore = await migrate(repo);
    expect(encore.out).toEqual([`rien à migrer : le plan est déjà à .cadence/raf.yaml et aucun lecteur ne cite ${PLAN_LEGACY}`, 'plan : déjà à .cadence/raf.yaml', 'lecteurs : rien à mettre à jour']);
  });

  it('--dry-run dit ce qui serait fait et ne touche à rien', async () => {
    const repo = depot(TEXTE);
    const r = await migrate(repo, '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe('raf migrate --dry-run : rien n\'est modifié');
    expect(r.out).toContain('cadence.yaml : orchestrate: renommée porte:');
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe(TEXTE);
  });

  it('dépôt sans plan : seule la clé migre ; sans plan ni clé à migrer, le refus d\'avant (« aucun plan à migrer »)', async () => {
    const repo = depot('orchestrate:\n  test: npm test\n', false);
    const r = await migrate(repo);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(['cadence.yaml : orchestrate: renommée porte:']);
    expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe('porte:\n  test: npm test\n');
    const deja = await migrate(repo);
    expect(deja.code).toBe(2);
    expect(deja.err).toContain('aucun plan à migrer');
  });

  it('spec qui ne gardait que render : spec part entière ; une spec avec dir garde dir', () => {
    expect(migrerPorte('orchestrate:\n  test: x\n  spec:\n    render: y\n')).toEqual({ texte: 'porte:\n  test: x\n', renommee: true, retirees: ['spec.render'] });
    expect(migrerPorte('orchestrate:\n  spec:\n    dir: d\n    render: y\n  test: x\n').texte).toBe('porte:\n  spec:\n    dir: d\n  test: x\n');
  });

  it('refus, rien n\'est écrit : les deux clés, orchestrate: sur une ligne, illisible ; porte: seule ou aucune clé : rien à faire', async () => {
    for (const [texte, motif] of [
      ['porte:\n  test: a\norchestrate:\n  test: b\n', /porte: et orchestrate: \(son ancien nom\) sont là toutes deux/],
      ['orchestrate: { test: npm test, precheck: false }\n', /pas écrite en bloc/],
      ['orchestrate:\n  test: [\n', /illisible/],
    ] as const) {
      const repo = depot(texte);
      const r = await migrate(repo);
      expect(r.code, texte).toBe(2);
      expect(r.err, texte).toMatch(motif);
      expect(readFileSync(join(repo, 'cadence.yaml'), 'utf8')).toBe(texte);
    }
    expect(migrerPorte('porte:\n  test: a\n')).toEqual({ texte: 'porte:\n  test: a\n', renommee: false, retirees: [] });
    // la relecture garde : une clé retirée portait une ancre qu'une clé gardée cite, la réécriture ne relirait pas la même porte
    expect(migrerPorte('orchestrate:\n  precheck: &non false\n  prodAccess: *non\n').refus).toMatch(/ne relit pas la même porte/);
    expect(migrerPorte('')).toEqual({ texte: '', renommee: false, retirees: [] });
  });

  it('le binaire publié route cadence migrate (outil de bin/cadence.js)', () => {
    const repo = depot('orchestrate:\n  test: npm test\n  probe: true\n');
    const r = spawnSync(process.execPath, [join(testPackage(), 'bin/cadence.js'), 'migrate', '--dry-run'], { cwd: repo, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('cadence.yaml : orchestrate: renommée porte:');
    expect(r.stdout).toContain('clés retirées (ne servaient qu\'aux vagues) : probe');
  });
});
