// L1099, revue du 16-12 (et second avis) — chaque défaut rejoué par son scénario :
// - majeur : une revue mise en attente (run qui tient main et touche le plan) compte à la release comme au hook pre-push ;
// - plan en lecture seule et projet frère : un verdict « non conforme » ne couvre rien, une dernière revue non conforme reprend ce que couvrait la conforme ;
// - un tag local que nulle branche distante ne contient (push d'une release échoué) ne borne pas l'intervalle ;
// - une panne de git (HEAD, ou `git log` après un `rev-list --count` réussi) refuse au lieu de laisser passer ;
// - messages : cadence.yaml ou plan illisible nommé tel quel ; `git tag -d` en échec dit ; l'étape notée dit la cause du refus.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { planFileLoader } from '../src/plan/plan-config.js';
import { releaseMarquee } from '../src/release/release.js';
import { borne, refuserLotsNonRelus } from '../src/release/release-revues.js';
import { HELD_DIR, readPending } from '../src/repo/repo-held.js';
import { publicationEnCours } from '../src/repo/tenue.js';
import { processStart } from '../src/proc.js';
import type { ReviewGuard } from '../src/push/push-review.js';
import { cleanupTempDirs, commit, gitRepo, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const DAY = '2026-11-17';
const AT = `${DAY}T10:00:00`;
const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const head = (dir: string) => git(dir, 'rev-parse', 'HEAD');
const short = (sha: string) => sha.slice(0, 7);

async function cli(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = await run(argv, { cwd: dir, env: { RAF_TODAY: DAY }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date(AT), stdin: () => '' });
  } catch (e) {
    return { code: -1, out: out.join('\n'), err: `${err.join('\n')}\n${(e as Error).message}` };
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}

function write(dir: string, file: string, text: string): void {
  mkdirSync(join(dir, file, '..'), { recursive: true });
  writeFileSync(join(dir, file), text);
}

function change(dir: string, file: string, text: string, message: string, at = AT): string {
  write(dir, file, text);
  git(dir, 'add', file);
  commit(dir, message, at);
  return head(dir);
}

/** Paquet 1.2.3 tagué, plan natif qui exige la revue, L1 et L2 démarrés, un remote nu (rien poussé). */
async function projet(dir = gitRepo()) {
  const remote = tempDir();
  execFileSync('git', ['init', '-q', '--bare', remote]);
  execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: dir });
  write(dir, 'package.json', JSON.stringify({ name: 'acme-tool', version: '1.2.3' }, null, 2) + '\n');
  write(dir, 'CHANGELOG.md', '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- A thing (L1).\n\n## [1.2.3] - 2026-10-01\n\n### Fixed\n\n- Old.\n');
  await cli(dir, 'init', '--no-hook');
  await cli(dir, 'review', 'enable');
  await cli(dir, 'add', 'Lot 1');
  await cli(dir, 'add', 'Lot 2');
  await cli(dir, 'start', 'L1');
  await cli(dir, 'start', 'L2');
  git(dir, 'add', '-A');
  commit(dir, 'chore: initial', AT);
  git(dir, 'tag', 'v1.2.3');
  return dir;
}

const garde = (dir: string, planFile = '.cadence/raf.yaml', settings: Record<string, unknown> = {}, verdictCommand?: string) => (): ReviewGuard => {
  const loadAt = (path: string) => Plan.load(path, settings);
  return { root: dir, planFile, loadAt, plan: loadAt(join(dir, planFile)), verdictCommand };
};

const refus = (dir: string, g: () => ReviewGuard | null = garde(dir), version = '1.2.4'): string | null => {
  try {
    refuserLotsNonRelus(dir, g, version);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};

/** Un cadence run tient main : son worktree touche le plan, une écriture de raf est donc mise en attente (comme le vécu L981). Rend la fonction qui rend main. */
function runTientMain(dir: string): () => void {
  const wt = join(tempDir(), 'wt');
  git(dir, 'worktree', 'add', '-q', '-b', 'cadence/run-1', wt, 'HEAD');
  writeFileSync(join(wt, '.cadence/raf.yaml'), `${readFileSync(join(wt, '.cadence/raf.yaml'), 'utf8')}# touché par le run\n`);
  const held = join(dir, '.git', 'cadence', HELD_DIR);
  mkdirSync(held, { recursive: true });
  const file = join(held, `run-${process.pid}.json`);
  writeFileSync(file, JSON.stringify({ pid: process.pid, start: processStart(process.pid), kind: 'run', label: 'cadence run 1', branch: 'main', since: '2026-11-17T09:30:00Z', worktree: wt }));
  return () => spawnSync('rm', ['-f', file]);
}

describe('L1099 revue, majeur — une revue mise en attente compte à la release comme au push', () => {
  it('raf review L1 conforme mis en attente pendant un run : la commande réelle passe la garde ; avant la revue, elle refuse', async () => {
    const dir = await projet();
    const a = change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    const rendre = runTientMain(dir);
    try {
      const avant = await cli(dir, 'release', 'patch', '--dry-run');
      expect(avant.err).toContain(`L1 (${short(a)})`);
      const r = await cli(dir, 'review', 'L1', 'conforme');
      expect(r.out).toContain('mis en attente');
      expect(readPending(dir)).toHaveLength(1);
      const apres = await cli(dir, 'release', 'patch', '--dry-run');
      expect(apres.err).not.toContain('non publiée');
      expect(apres.out).toContain('1.2.3 → 1.2.4');
    } finally {
      rendre();
    }
  });

  it('une revue « non conforme » mise en attente après une conforme notée : la release refuse et dit « relu non conforme »', async () => {
    const dir = await projet();
    const a = change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    expect((await cli(dir, 'review', 'L1', 'conforme')).code).toBe(0);
    git(dir, 'add', '-A');
    commit(dir, 'plan: L1 relu', AT);
    expect((await cli(dir, 'release', 'patch', '--dry-run')).err).not.toContain('non publiée');
    const rendre = runTientMain(dir);
    try {
      expect((await cli(dir, 'review', 'L1', 'non conforme : cas limite')).out).toContain('mis en attente');
      const r = await cli(dir, 'release', 'patch', '--dry-run');
      expect(r.err).toContain(`L1 (${short(a)} ; relu non conforme)`);
    } finally {
      rendre();
    }
  });

  it('une attente illisible ne compte rien et le dit « à la release » (la garde reste fermée)', async () => {
    const dir = await projet();
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    write(dir, '.cadence/plan-en-attente.yaml', 'pas: une liste\n');
    git(dir, 'add', '-f', '.cadence/plan-en-attente.yaml');
    commit(dir, 'chore: attente', AT);
    const r = await cli(dir, 'release', 'patch', '--dry-run');
    expect(r.err).toContain('aucune revue en attente comptée à la release');
    expect(r.err).toContain('L1 (');
  });
});

/** Un projet au plan en lecture seule (comme maritime-atlas) : notes en liste (`journal`), verdict par `porte.verdict`. */
function lectureSeule() {
  const dir = gitRepo();
  const PLAN = 'suivi/plan.yaml';
  writeFileSync(join(dir, 'cadence.yaml'), `plan:\n  path: ${PLAN}\n  since: 2026-11-01\n  lots: taches\n  idPattern: 'Q-[A-Z]+\\d+'\n  fields: { id: code, title: titre, status: etat, notes: journal }\n  statuses: { todo: prevu, doing: en_cours, done: livre }\nporte:\n  verdict: ${JSON.stringify('python3 scripts/raf.py note {lot} "revue de code : {verdict}"')}\n`);
  const plan = (notes: string[]) => `taches:\n  - { code: Q-LEG10, titre: Légende, etat: en_cours${notes.length ? `, journal: [${notes.map((n) => `{ date: 2026-11-17, text: "${n}" }`).join(', ')}]` : ''} }\n`;
  change(dir, PLAN, plan([]), 'init');
  git(dir, 'add', '-A');
  commit(dir, 'chore: config', AT);
  git(dir, 'tag', 'v1.0.0');
  const g = () => {
    const loadAt = planFileLoader(dir);
    return { root: dir, planFile: PLAN, loadAt, plan: loadAt(join(dir, PLAN)), verdictCommand: 'python3 scripts/raf.py note {lot} "revue de code : {verdict}"' };
  };
  return { dir, PLAN, plan, g };
}

describe('L1099 revue — plan en lecture seule : un verdict « non conforme » ne couvre rien (release et push)', () => {
  it('note « non conforme » après le commit : refus ; note « conforme » : passe ; conforme puis non conforme : refus de nouveau', () => {
    const { dir, PLAN, plan, g } = lectureSeule();
    const a = change(dir, 'src/legende.ts', '1\n', 'feat(Q-LEG10): légende');
    change(dir, PLAN, plan(['revue de code : non conforme, légende tronquée']), 'plan: Q-LEG10 revue');
    expect(refus(dir, g, '1.0.1')).toContain(`Q-LEG10 (${short(a)} ; relu non conforme)`);
    change(dir, PLAN, plan(['revue de code : non conforme, légende tronquée', 'revue de code : conforme']), 'plan: Q-LEG10 seconde revue');
    expect(refus(dir, g, '1.0.1')).toBeNull();
    change(dir, PLAN, plan(['revue de code : non conforme, légende tronquée', 'revue de code : conforme', 'revue de code : non conforme, régression']), 'plan: Q-LEG10 troisième revue');
    expect(refus(dir, g, '1.0.1')).toContain(`Q-LEG10 (${short(a)} ; relu non conforme)`);
  });

  it('au push aussi : le commit couvert seulement par une note « non conforme » est refusé ; une autre note n’efface pas une revue conforme', async () => {
    const { dir, PLAN, plan } = lectureSeule();
    const base = head(dir);
    const a = change(dir, 'src/legende.ts', '1\n', 'feat(Q-LEG10): légende');
    const nc = change(dir, PLAN, plan(['revue de code : non conforme']), 'plan: Q-LEG10 revue');
    const pousse = (sha: string) => cliPush(dir, `refs/heads/main ${sha} refs/heads/main ${base}\n`);
    const r = await pousse(nc);
    expect(r.code).toBe(3);
    expect(r.err).toContain(`Q-LEG10 (${short(a)} ; relu non conforme)`);
    const ok = change(dir, PLAN, plan(['revue de code : non conforme', 'revue de code : conforme', 'déployé']), 'plan: Q-LEG10 seconde revue');
    expect((await pousse(ok)).code).toBe(0);
  });
});

describe('L1099 revue — plan en lecture seule à note unique (maritime) : une note « non conforme » remplacée ne couvre toujours rien', () => {
  it('non conforme remplacée par « déployé » : refus ; conforme remplacée par « déployé » : passe (R14 de L766)', () => {
    const dir = gitRepo();
    const PLAN = 'suivi/plan.yaml';
    writeFileSync(join(dir, 'cadence.yaml'), `plan:\n  path: ${PLAN}\n  since: 2026-11-01\n  lots: taches\n  idPattern: 'Q-[A-Z]+\\d+'\n  fields: { id: code, title: titre, status: etat, notes: note }\n  statuses: { todo: prevu, doing: en_cours, done: livre }\nporte:\n  verdict: ${JSON.stringify('python3 scripts/raf.py note {lot} "revue de code : {verdict}"')}\n`);
    const plan = (note?: string) => `taches:\n  - { code: Q-LEG10, titre: Légende, etat: en_cours${note === undefined ? '' : `, note: "${note}"`} }\n`;
    change(dir, PLAN, plan(), 'init');
    git(dir, 'add', '-A');
    commit(dir, 'chore: config', AT);
    git(dir, 'tag', 'v1.0.0');
    const g = () => {
      const loadAt = planFileLoader(dir);
      return { root: dir, planFile: PLAN, loadAt, plan: loadAt(join(dir, PLAN)), verdictCommand: 'python3 scripts/raf.py note {lot} "revue de code : {verdict}"' };
    };
    const a = change(dir, 'src/legende.ts', '1\n', 'feat(Q-LEG10): légende');
    change(dir, PLAN, plan('revue de code : non conforme'), 'plan: Q-LEG10 revue');
    change(dir, PLAN, plan('déployé en recette'), 'plan: Q-LEG10 déployé');
    expect(refus(dir, g, '1.0.1')).toContain(`Q-LEG10 (${short(a)})`);
    change(dir, PLAN, plan('revue de code : conforme'), 'plan: Q-LEG10 seconde revue');
    change(dir, PLAN, plan('déployé en prod'), 'plan: Q-LEG10 déployé');
    expect(refus(dir, g, '1.0.1')).toBeNull();
  });
});

async function cliPush(dir: string, stdin: string) {
  const err: string[] = [];
  const code = await run(['hook', 'pre-push', 'origin'], { cwd: dir, env: { RAF_TODAY: DAY }, out: () => {}, err: (l) => err.push(l), now: () => new Date(AT), stdin: () => stdin });
  return { code, err: err.join('\n') };
}

describe('L1099 revue — lot d’un projet frère : jugé à la release sur le plan du frère, « non conforme » ne couvre rien', () => {
  it('feat(L1 frere) : sans revue refus nommé frere:L1 ; frère relu non conforme : refus ; relu conforme (plan commité) : passe', async () => {
    const parent = tempDir();
    const mk = (name: string) => {
      const d = join(parent, name);
      mkdirSync(d);
      git(d, 'init', '-q', '-b', 'main');
      git(d, 'config', 'user.email', 'test@example.com');
      git(d, 'config', 'user.name', 'Test');
      git(d, 'config', 'commit.gpgsign', 'false');
      return d;
    };
    const frere = mk('frere');
    await cli(frere, 'init', '--no-hook');
    await cli(frere, 'add', 'Article');
    await cli(frere, 'start', 'L1');
    git(frere, 'add', '-A');
    commit(frere, 'plan: init', '2026-11-16T09:00:00');
    const ici = await projet(mk('ici'));
    const a = change(ici, 'articles/frere.md', 'a\n', 'content(L1 frere): article');
    expect(refus(ici)).toContain(`frere:L1 (${short(a)})`);
    await cli(frere, 'review', 'L1', 'non conforme : sources manquantes');
    git(frere, 'add', '-A');
    commit(frere, 'plan: L1 relu', '2026-11-17T11:00:00');
    expect(refus(ici)).toContain(`frere:L1 (${short(a)} ; relu non conforme)`);
    await cli(frere, 'review', 'L1', 'conforme');
    git(frere, 'add', '-A');
    commit(frere, 'plan: L1 relu conforme', '2026-11-17T12:00:00');
    expect(refus(ici)).toBeNull();
    // une nouvelle revue non conforme reprend ce que couvrait la conforme
    await cli(frere, 'review', 'L1', 'non conforme : régression');
    git(frere, 'add', '-A');
    commit(frere, 'plan: L1 relu de nouveau', '2026-11-17T13:00:00');
    expect(refus(ici)).toContain(`frere:L1 (${short(a)} ; relu non conforme)`);
  });
});

describe('L1099 revue (second avis) — un tag local qu’aucune branche distante ne contient ne borne pas l’intervalle', () => {
  it('push de la 1.2.4 échoué (tag local) puis release 1.2.5 : le lot non relu d’avant v1.2.4 est vu, v1.2.4 écarté et nommé ; publié, il borne', async () => {
    const dir = await projet();
    git(dir, 'push', '-q', 'origin', 'main', 'v1.2.3');
    const l2 = change(dir, 'src/b.ts', '1\n', 'feat(L2): légende');
    git(dir, 'tag', 'v1.2.4');
    expect(borne(dir, 'v1.2.5')).toEqual({ tag: 'v1.2.3', ecartes: ['v1.2.4'] });
    const m = refus(dir, garde(dir), '1.2.5')!;
    expect(m).toContain(`L2 (${short(l2)})`);
    expect(m).toContain('depuis v1.2.3 (v1.2.4 écarté : sur aucune branche distante, pas publié)');
    // publié (poussé avec sa branche) : il borne, L2 d'avant lui n'est plus jugé
    git(dir, 'push', '-q', 'origin', 'main', 'v1.2.4');
    expect(borne(dir, 'v1.2.5')).toEqual({ tag: 'v1.2.4', ecartes: [] });
    expect(refus(dir, garde(dir), '1.2.5')).toBeNull();
  });

  it('aucune branche distante connue (jamais poussé) : chaque tag compte, rien n’est écarté', async () => {
    const dir = await projet();
    change(dir, 'src/b.ts', '1\n', 'feat(L2): légende');
    git(dir, 'tag', 'v1.2.4');
    expect(borne(dir, 'v1.2.5')).toEqual({ tag: 'v1.2.4', ecartes: [] });
  });
});

/** Un faux git en tête du PATH : rend 128 pour l'appel dont les arguments commencent par `panne`, joue le vrai git sinon. */
function avecGitEnPanne<T>(panne: string, f: () => T): T {
  const vrai = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const bin = tempDir();
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in "${panne}"*) echo "panne simulée" >&2; exit 128;; esac\nexec "${vrai}" "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    return f();
  } finally {
    process.env.PATH = path;
  }
}

describe('L1099 revue (second avis) — une panne de git ferme la garde', () => {
  it('git log en panne après un rev-list --count réussi : refus, jamais « tout est relu » ; sans panne, le lot non relu est nommé', async () => {
    const dir = await projet();
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    expect(refus(dir)).toContain('L1 (');
    const m = avecGitEnPanne('log --format=', () => refus(dir));
    expect(m).toContain('1.2.4 non publiée');
    expect(m).toContain('ne se lit pas dans git');
    expect(m).toContain('0 commit(s) lus sur 1');
  });

  it('HEAD illisible : refus ; un dépôt relu passe sans panne', async () => {
    const dir = await projet();
    expect(refus(dir)).toBeNull();
    const m = avecGitEnPanne('rev-parse --verify -q HEAD', () => refus(dir));
    expect(m).toContain('HEAD ne se lit pas dans git');
  });
});

describe('L1099 revue, mineurs — les messages disent la vraie cause', () => {
  it('cadence.yaml illisible : le refus nomme cadence.yaml, pas le plan', async () => {
    const dir = await projet();
    change(dir, 'cadence.yaml', 'plan: [ouvert\n', 'chore: config cassée');
    const r = await cli(dir, 'release', 'patch', '--dry-run');
    expect(r.err).toContain('1.2.4 non publiée');
    expect(r.err).toContain('cadence.yaml) ne se lit pas');
    expect(r.err).toContain('corriger cadence.yaml');
    expect(r.err).not.toContain('corriger le plan');
  });

  it('plan illisible : le refus nomme le plan', async () => {
    const dir = await projet();
    change(dir, '.cadence/raf.yaml', 'lots: [ouvert\n', 'plan: cassé');
    const r = await cli(dir, 'release', 'patch', '--dry-run');
    expect(r.err).toContain('1.2.4 non publiée');
    expect(r.err).toContain('le plan .cadence/raf.yaml ne se lit pas');
    expect(r.err).not.toContain('cadence.yaml) ne se lit pas');
  });

  const nom = (argv: string[]) => (argv[0] === process.execPath && basename(argv[1] ?? '') === 'cadence.js' ? argv.slice(2).join(' ') : argv.join(' '));

  /** git joué pour de vrai sauf `git tag -d` quand `tagDEchoue` ; la porte joue `pendant`. */
  function executant(dir: string, pendant: () => void, tagDEchoue: boolean) {
    const appels: string[] = [];
    return {
      appels,
      attendre: () => undefined,
      lancer(argv: string[]) {
        const n = nom(argv);
        appels.push(n);
        if (argv[0] === 'git') {
          if (tagDEchoue && n.startsWith('git tag -d')) return { code: 1, sortie: '' };
          const r = spawnSync('git', argv.slice(1), { cwd: dir, encoding: 'utf8' });
          return { code: r.status ?? 1, sortie: r.stdout };
        }
        if (n.startsWith('verify --gate')) pendant();
        if (n.startsWith('gh run list')) return { code: 0, sortie: '4242\n' };
        return { code: 0, sortie: '' };
      },
    };
  }

  async function suiteRefusee(tagDEchoue: boolean, pendant: (dir: string) => void) {
    const dir = await projet();
    change(dir, 'src/a.ts', '1\n', 'feat(L1): cache');
    expect((await cli(dir, 'review', 'L1', 'conforme')).code).toBe(0);
    git(dir, 'add', '-A');
    commit(dir, 'plan: L1 relu', AT);
    const home = tempDir();
    const out: string[] = [];
    let fait = false;
    const x = executant(dir, () => { if (!fait) { fait = true; pendant(dir); } }, tagDEchoue);
    const code = releaseMarquee({ rest: ['patch'], dryRun: false, suite: true, root: dir, today: DAY as never, out: (l) => out.push(l), executant: x,
      revues: garde(dir), marque: { home, now: () => new Date(AT) } });
    return { dir, code, out: out.join('\n'), etape: publicationEnCours(home, dir, new Date(AT))?.etape ?? '', appels: x.appels };
  }

  it('git tag -d en échec avant le push : le message ne dit pas « tag retiré » et donne le geste ; réussi, il le dit', async () => {
    const lot = (dir: string) => change(dir, 'src/b.ts', '1\n', 'feat(L2): légende');
    const ko = await suiteRefusee(true, lot);
    expect(ko.code).toBe(1);
    expect(ko.out).not.toContain('tag v1.2.4 retiré');
    expect(ko.out).toContain("le tag v1.2.4 n'a pas pu être retiré (git tag -d v1.2.4 en échec)");
    expect(ko.appels.some((a) => a.startsWith('git push'))).toBe(false);
    const ok = await suiteRefusee(false, lot);
    expect(ok.out).toContain("tag v1.2.4 retiré, rien n'est poussé");
    expect(git(ok.dir, 'tag', '--list')).toBe('v1.2.3');
  });

  it('l’étape notée dit la cause : lots non relus, ou plan illisible — jamais « lots sans revue » pour un plan cassé', async () => {
    const lots = await suiteRefusee(false, (dir) => change(dir, 'src/b.ts', '1\n', 'feat(L2): légende'));
    expect(lots.etape).toContain('suite arrêtée avant le push');
    expect(lots.etape).toContain('sans revue conforme');
    const casse = await suiteRefusee(false, (dir) => writeFileSync(join(dir, '.cadence/raf.yaml'), 'lots: [ouvert\n'));
    expect(casse.code).toBe(1);
    expect(casse.etape).toContain('suite arrêtée avant le push');
    expect(casse.etape).toContain('revues des lots de l\'intervalle non vérifiées');
    expect(casse.etape).not.toContain('sans revue conforme');
  });
});
