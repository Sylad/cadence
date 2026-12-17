// L1228 (suite Codex de L1112) : un gel posé à la main (`.cadence/gel-<projet>`, `touch`) puis `cadence release` — poserGel laissait le fichier
// manuel tel quel sans rien enregistrer : le hook reference-transaction, qui ne refuse que la branche d'un gel de cadence, laissait l'avance
// rapide d'un cadence run déplacer main pendant la porte de publication (« merge refusé false »), et plus encore une fois le gel manuel retiré.
// Désormais la release enregistre sa branche à côté (`<git-common-dir>/cadence/release-gel.json`) : le fichier manuel reste intact, le hook refuse,
// et si le fichier manuel est retiré pendant la release, le gel de cadence le remplace (l'intégrateur du dossier parent reste gelé).
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gelerLaRelease, degelerApresPush, degelerSansEcrit, teteAvant } from '../src/release/release-gel.js';
import { fichierGel, fichierGelCadence, GEL_TTL_MS, gelActif, leverGel, poserGel, type Gel } from '../src/repo/gel-release.js';
import { refRefusal } from '../src/repo/ref-guard.js';
import { holdRepo } from '../src/repo/repo-held.js';
import { commit, gitRepo, tempDir } from './helpers.js';

const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const lacher: (() => void)[] = [];
afterEach(() => {
  for (const f of lacher.splice(0)) f();
});

/** Ce que lit l'intégrateur du dossier parent (integrer-revu.sh:84). */
const integrateurGele = (parent: string): boolean =>
  spawnSync('sh', ['-c', '[ -e "$R/.cadence/gel-$p" ]'], { env: { ...process.env, R: parent, p: 'depot' } }).status === 0;

/**
 * Le dossier parent (avec `.cadence/`), le dépôt `depot` sur main avec un remote nu, la branche `run` un commit au-delà ; ce processus tient le
 * dépôt en cadence run (il est l'ancêtre de l'intégration jugée).
 */
function scene(): { parent: string; dir: string; manuel: string; next: string; merge: () => boolean } {
  const parent = tempDir();
  mkdirSync(join(parent, '.cadence'));
  const dir = gitRepo(parent);
  const remote = tempDir();
  execFileSync('git', ['init', '-q', '--bare', remote]);
  git(dir, 'remote', 'add', 'origin', remote);
  commit(dir, 'release: 1.2.4');
  git(dir, 'switch', '-q', '-c', 'run');
  commit(dir, 'lot');
  const next = git(dir, 'rev-parse', 'HEAD');
  git(dir, 'switch', '-q', 'main');
  lacher.push(holdRepo(dir, 'run', 'cadence run x'));
  const merge = () => Boolean(refRefusal(dir, `${git(dir, 'rev-parse', 'HEAD')} ${next} refs/heads/main`, {}, () => ({ chain: [process.pid], commands: ['merge'] })));
  return { parent, dir, manuel: join(parent, '.cadence', 'gel-depot'), next, merge };
}

describe('L1228 — gel manuel gardé, puis cadence release', () => {
  it('preuve du lead : avec le gel manuel, la release enregistre sa branche et l\'avance rapide du run sur main est refusée', () => {
    const s = scene();
    writeFileSync(s.manuel, '');
    gelerLaRelease(s.dir, '1.2.4', { avant: teteAvant(s.dir), now: new Date() });
    expect(s.merge()).toBe(true);
    expect(readFileSync(s.manuel, 'utf8')).toBe(''); // le geste manuel n'est ni écrasé ni retiré
    expect(gelActif(s.dir, new Date())?.gel).toMatchObject({ version: '1.2.4', branche: 'main', pid: process.pid });
    // sans gel manuel, rien ne change : le gel de cadence est le fichier du dossier parent
    rmSync(s.manuel);
    rmSync(fichierGelCadence(s.dir), { force: true });
    gelerLaRelease(s.dir, '1.2.4', { avant: teteAvant(s.dir), now: new Date() });
    expect(s.merge()).toBe(true);
    expect(existsSync(fichierGelCadence(s.dir))).toBe(false);
  });

  it('le gel manuel retiré pendant la release : le gel de cadence prend sa place (hook, moteur et intégrateur toujours gelés)', () => {
    const s = scene();
    writeFileSync(s.manuel, '');
    gelerLaRelease(s.dir, '1.2.4', { avant: teteAvant(s.dir), now: new Date() });
    rmSync(s.manuel); // le lead lève son gel à la main, la porte de publication joue encore
    expect(s.merge()).toBe(true);
    expect(integrateurGele(s.parent)).toBe(true); // le lecteur (le hook) a reposé le gel de cadence à la place du fichier manuel
    expect((JSON.parse(readFileSync(s.manuel, 'utf8')) as Gel).version).toBe('1.2.4');
    expect(existsSync(fichierGelCadence(s.dir))).toBe(false); // un seul gel, celui du dossier parent
    // le tag poussé : levé, l'avance passe
    git(s.dir, 'tag', 'v1.2.4');
    git(s.dir, 'push', '-q', 'origin', 'main', 'v1.2.4');
    expect(s.merge()).toBe(false);
    expect(integrateurGele(s.parent)).toBe(false);
  });

  it('le tag poussé, le gel manuel encore là : le gel de cadence est retiré, le manuel tient (le hook ne s\'en mêle plus)', () => {
    const s = scene();
    writeFileSync(s.manuel, 'à la main\n');
    gelerLaRelease(s.dir, '1.2.4', { avant: teteAvant(s.dir), now: new Date() });
    git(s.dir, 'tag', 'v1.2.4');
    git(s.dir, 'push', '-q', 'origin', 'main', 'v1.2.4');
    expect(gelActif(s.dir, new Date())).toEqual({ fichier: s.manuel, gel: null });
    expect(existsSync(fichierGelCadence(s.dir))).toBe(false);
    expect(readFileSync(s.manuel, 'utf8')).toBe('à la main\n');
    expect(s.merge()).toBe(false);
    expect(integrateurGele(s.parent)).toBe(true);
  });

  it('échu (6 h sans écriture) : le gel de cadence d\'à côté ne tient plus, le manuel reste', () => {
    const s = scene();
    writeFileSync(s.manuel, '');
    const t = new Date();
    poserGel(s.dir, '1.2.4', 'main', t);
    expect(gelActif(s.dir, new Date(t.getTime() + GEL_TTL_MS))?.gel?.version).toBe('1.2.4');
    expect(gelActif(s.dir, new Date(t.getTime() + GEL_TTL_MS + 1))).toEqual({ fichier: s.manuel, gel: null });
    expect(existsSync(fichierGelCadence(s.dir))).toBe(false);
  });

  it('levé à la publication (--suite, code 0) ou au refus de ce processus ; pas par un autre processus ni pour une autre version', () => {
    const s = scene();
    writeFileSync(s.manuel, '');
    poserGel(s.dir, '1.2.4', 'main', new Date());
    leverGel(s.dir, '1.2.5', true);
    expect(existsSync(fichierGelCadence(s.dir))).toBe(true);
    const autre = fichierGelCadence(s.dir);
    const g = JSON.parse(readFileSync(autre, 'utf8')) as Gel;
    writeFileSync(autre, JSON.stringify({ ...g, pid: g.pid + 1 }));
    degelerSansEcrit(s.dir, '1.2.4');
    expect(existsSync(autre)).toBe(true);
    degelerApresPush(s.dir, '1.2.4');
    expect(existsSync(autre)).toBe(false);
    poserGel(s.dir, '1.2.4', 'main', new Date());
    degelerSansEcrit(s.dir, '1.2.4');
    expect(existsSync(autre)).toBe(false);
    expect(readFileSync(s.manuel, 'utf8')).toBe('');
  });

  it('donnée périmée : un gel d\'à côté d\'une release précédente n\'est pas repris par la suivante (le fichier du parent porte la nouvelle)', () => {
    const s = scene();
    writeFileSync(s.manuel, '');
    poserGel(s.dir, '1.2.4', 'main', new Date());
    rmSync(s.manuel);
    poserGel(s.dir, '1.3.0', 'main', new Date());
    expect(existsSync(fichierGelCadence(s.dir))).toBe(false);
    expect((JSON.parse(readFileSync(s.manuel, 'utf8')) as Gel).version).toBe('1.3.0');
    expect(gelActif(s.dir, new Date())?.gel?.version).toBe('1.3.0');
  });

  it('donnée périmée : un gel d\'à côté resté d\'une autre release est retiré quand le gel de cadence est réécrit au dossier parent', () => {
    const s = scene();
    poserGel(s.dir, '1.3.0', 'main', new Date());
    mkdirSync(join(fichierGelCadence(s.dir), '..'), { recursive: true });
    const vieux = { version: '1.2.4', branche: 'main', pid: process.pid, label: 'cadence release 1.2.4', since: new Date().toISOString(), maj: new Date().toISOString() };
    writeFileSync(fichierGelCadence(s.dir), JSON.stringify(vieux));
    poserGel(s.dir, '1.3.0', 'main', new Date()); // rafraîchi
    expect(existsSync(fichierGelCadence(s.dir))).toBe(false);
    leverGel(s.dir, '1.3.0');
    expect(gelActif(s.dir, new Date())).toBeNull(); // la 1.2.4 d'à côté n'est pas reposée après la 1.3.0
    expect(s.merge()).toBe(false);
  });

  it('course : un gel manuel reposé juste avant la reprise n\'est jamais écrasé ; le gel de cadence reste à côté', () => {
    const s = scene();
    writeFileSync(s.manuel, '');
    poserGel(s.dir, '1.2.4', 'main', new Date());
    // le fichier manuel retiré puis reposé par le lead avant qu'un lecteur passe : rien ne l'écrase
    rmSync(s.manuel);
    writeFileSync(s.manuel, 'reposé\n');
    expect(gelActif(s.dir, new Date())?.gel?.version).toBe('1.2.4');
    expect(readFileSync(s.manuel, 'utf8')).toBe('reposé\n');
    expect(existsSync(fichierGelCadence(s.dir))).toBe(true);
  });

  it('le dossier parent en lecture seule : le gel d\'à côté ne peut être reposé, il tient quand même (hook refusé, aucune boucle)', () => {
    const s = scene();
    writeFileSync(s.manuel, '');
    poserGel(s.dir, '1.2.4', 'main', new Date());
    rmSync(s.manuel);
    const d = join(s.parent, '.cadence');
    chmodSync(d, 0o555);
    try {
      expect(gelActif(s.dir, new Date())).toMatchObject({ fichier: fichierGelCadence(s.dir), gel: { version: '1.2.4' } });
      expect(s.merge()).toBe(true);
    } finally {
      chmodSync(d, 0o755);
    }
    expect(existsSync(fichierGelCadence(s.dir))).toBe(true);
  });

  it('le nom du gel d\'à côté ne se confond avec le gel d\'aucun projet (dépôt seul, projet au nom quelconque)', () => {
    for (const nom of ['release-gel.json', 'gel-release.json', 'release.json']) {
      const seul = tempDir();
      const dir = join(seul, nom);
      mkdirSync(dir);
      execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
      expect(fichierGelCadence(dir)).not.toBe(fichierGel(dir));
    }
  });
});
