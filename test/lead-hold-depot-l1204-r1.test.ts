import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { runNamedBy } from '../src/registre/registry.js';
import { expiredHoldLines, slotsLine } from '../src/registre/status.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1204, revue r1. Défaut 1 (majeur) : le lot d'un run était comparé au dossier d'où le run est lancé (`repo` de runs/<id>.json) : un clone
// `.bb-cadence-L1206` ou un worktree, jamais le dépôt du run. `revue-L1206-cadence` ou `--projet cadence` passaient alors qu'un run de cadence
// servait L1206 : le run comptait deux fois. Le dépôt d'un run est désormais `depot` de son état (L1140), sinon le dépôt principal de son dossier.
// Défaut 2 (mineur) : la commande proposée pour reprendre une session échue perdait `--projet` ; un --projet qui n'est pas un dossier était accepté.

let home: string, dir: string, before: string | undefined;
const NOW = new Date('2026-12-17T10:00:00Z');
const RUN = '20261217100000-7';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });

/** Un dossier de lead (priority:) avec deux projets : cadence (dépôt git avec un commit) et mapui (dépôt git). */
function leadDir(): void {
  writeFileSync(join(dir, 'cadence.yaml'), 'priority: [cadence, mapui]\n');
  for (const p of ['cadence', 'mapui']) {
    mkdirSync(join(dir, p, '.cadence'), { recursive: true });
    writeFileSync(join(dir, p, '.cadence', 'raf.yaml'), 'lots: []\n');
    git(join(dir, p), 'init', '-q');
    git(join(dir, p), '-c', 'user.email=t@t', '-c', 'user.name=t', 'add', '.');
    git(join(dir, p), '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  }
}

beforeEach(() => {
  dir = tempDir();
  home = join(dir, 'home');
  before = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  leadDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = before;
  reap();
});

async function cad(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-17' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => NOW });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const held = () => (existsSync(join(home, 'holds')) ? slotsLine(3, NOW).line : '');

describe('L1204 r1, défaut 1 : le dépôt d\'un run est son dépôt, pas le clone ni le worktree d\'où il est lancé', () => {
  it('run de cadence:L1206 lancé d\'un clone .bb-cadence-L1206 (état depot: cadence) : les conseils du refus ne contournent plus le refus', async () => {
    const clone = join(dir, '.bb-cadence-L1206');
    mkdirSync(clone);
    writeRun(home, dir, RUN, { lot: 'L1206', repo: clone, depot: join(dir, 'cadence') });
    const nu = await cad('lead', 'hold', 'revue-L1206');
    expect(nu.code).toBe(2);
    // le refus nomme le dépôt du run, pas le dossier du clone
    expect(nu.err).toContain(`nomme le cadence run vivant ${RUN} (lot L1206) de cadence`);
    expect(nu.err).toContain('une session d\'un autre dépôt que cadence :');
    expect(nu.err).not.toContain('.bb-cadence-L1206');
    for (const argv of [['revue-L1206-cadence'], ['run-L1206-cadence'], ['revue-L1206', '--projet', 'cadence']]) {
      const r = await cad('lead', 'hold', ...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.err).toContain('il se compte déjà dans les créneaux');
    }
    expect(held()).toBe('');
    // l'autre sens : une session d'un autre dépôt passe toujours
    expect((await cad('lead', 'hold', 'revue-L1206-mapui')).code).toBe(0);
    expect((await cad('lead', 'hold', 'qa-L1206', '--projet', 'mapui')).code).toBe(0);
    expect(slotsLine(3, NOW).free).toBe(0);
  });

  it('run lancé d\'un worktree de cadence, état sans depot (version d\'avant) : --projet du dépôt principal ou du worktree le désigne', async () => {
    const wt = join(dir, '.bb-cadence-L304');
    git(join(dir, 'cadence'), 'worktree', 'add', '-q', '--detach', wt);
    writeRun(home, dir, RUN, { lot: 'L304', repo: wt });
    for (const p of ['cadence', '.bb-cadence-L304', 'cadence/.cadence']) {
      const r = await cad('lead', 'hold', 'revue-L304', '--projet', p);
      expect(r.code, p).toBe(2);
      expect(r.err).toContain(`(lot L304) de cadence`);
    }
    expect((await cad('lead', 'hold', 'revue-L304-cadence')).code).toBe(2);
    expect((await cad('lead', 'hold', 'revue-L304', '--projet', 'mapui')).code).toBe(0);
  });

  it('run lancé du dépôt principal : --projet d\'un worktree de ce dépôt le désigne aussi ; un worktree de mapui ne le désigne pas', async () => {
    writeRun(home, dir, RUN, { lot: 'L304', repo: join(dir, 'cadence') });
    git(join(dir, 'cadence'), 'worktree', 'add', '-q', '--detach', join(dir, 'wt-cadence'));
    git(join(dir, 'mapui'), 'worktree', 'add', '-q', '--detach', join(dir, 'wt-mapui'));
    expect((await cad('lead', 'hold', 'revue-L304', '--projet', 'wt-cadence')).code).toBe(2);
    expect((await cad('lead', 'hold', 'revue-L304', '--projet', 'wt-mapui')).code).toBe(0);
  });

  it('runNamedBy : le depot de l\'état prime sur le dossier, le dossier sert sans depot', () => {
    const r = { id: 'r1', repo: '/x/.bb-cadence-L1206', depot: '/x/cadence', lot: 'L1206' };
    expect(runNamedBy('revue-L1206-cadence', [r], { projects: ['cadence', 'mapui'] })).toBe(r);
    expect(runNamedBy('revue-L1206', [r], { repo: '/x/cadence' })).toBe(r);
    expect(runNamedBy('revue-L1206', [r], { repo: '/x/.bb-cadence-L1206' })).toBeUndefined();
    expect(runNamedBy('revue-L1206-mapui', [r], { projects: ['cadence', 'mapui'] })).toBeUndefined();
    const ancien = { id: 'r2', repo: '/x/cadence', lot: 'L1206' };
    expect(runNamedBy('revue-L1206', [ancien], { repo: '/x/cadence' })).toBe(ancien);
    expect(runNamedBy('revue-L1206', [ancien], { repo: '/x/mapui' })).toBeUndefined();
  });
});

describe('L1204 r1, défaut 2 : --projet gardé par le hold, proposé à la reprise ; un fichier n\'est pas un dossier', () => {
  beforeEach(() => {
    writeRun(home, dir, RUN, { lot: 'L304', repo: join(dir, 'cadence') });
  });

  it('hold revue-L304 --projet mapui échu : lead tour propose la commande avec --projet, qui rejouée passe', async () => {
    expect((await cad('lead', 'hold', 'revue-L304', '--projet', 'mapui', '--ttl', '30')).code).toBe(0);
    const later = new Date(NOW.getTime() + 45 * 60_000);
    const [line] = expiredHoldLines(later);
    const cmd = /la reprendre \((cadence lead hold .*? --ttl <minutes>)\)/.exec(line!)?.[1];
    expect(cmd).toBe(`cadence lead hold revue-L304 --projet ${join(dir, 'mapui')} --ttl <minutes>`);
    const argv = cmd!.replace('<minutes>', '30').split(' ').slice(1);
    expect((await cad(...argv)).code).toBe(0);
  });

  it('un hold sans --projet propose la commande sans --projet', async () => {
    expect((await cad('lead', 'hold', 'revue-L12', '--ttl', '30')).code).toBe(0);
    const [line] = expiredHoldLines(new Date(NOW.getTime() + 45 * 60_000));
    expect(line).toContain('la reprendre (cadence lead hold revue-L12 --ttl <minutes>)');
  });

  it('un chemin à espace est cité dans la commande proposée', async () => {
    mkdirSync(join(dir, 'mon projet'));
    expect((await cad('lead', 'hold', 'revue-L304', '--projet', 'mon projet', '--ttl', '30')).code).toBe(0);
    const [line] = expiredHoldLines(new Date(NOW.getTime() + 45 * 60_000));
    expect(line).toContain(`cadence lead hold revue-L304 --projet '${join(dir, 'mon projet')}' --ttl <minutes>`);
  });

  it('renouveler sans --projet garde le dépôt inscrit ; un --projet donné le remplace', async () => {
    expect((await cad('lead', 'hold', 'revue-L304', '--projet', 'mapui', '--ttl', '30')).code).toBe(0);
    // renouvelé tel que le lead le tape d'habitude : le dépôt inscrit tient, la session n'est pas prise pour celle du run
    expect((await cad('lead', 'hold', 'revue-L304', '--ttl', '30')).code).toBe(0);
    const file = join(home, 'holds', 'revue-L304.json');
    expect(JSON.parse(readFileSync(file, 'utf8')).repo).toBe(join(dir, 'mapui'));
    // un --projet explicite du dépôt du run : refusé, l'inscription précédente reste intacte
    const r = await cad('lead', 'hold', 'revue-L304', '--projet', 'cadence');
    expect(r.code).toBe(2);
    expect(JSON.parse(readFileSync(file, 'utf8')).repo).toBe(join(dir, 'mapui'));
  });

  it('le dépôt d\'une session échue depuis 24 h ou plus n\'est plus repris : à 23 h 59 il l\'est encore', async () => {
    const { addHold } = await import('../src/registre/registry.js');
    const expiry = (h: number) => new Date(NOW.getTime() - h * 3600_000 - 60 * 60_000); // TTL de 60 min, échu depuis h heures
    addHold(home, 'revue-L304', 60, expiry(24), join(dir, 'mapui'));
    expect((await cad('lead', 'hold', 'revue-L304')).code).toBe(2);
    addHold(home, 'revue-L304', 60, new Date(expiry(24).getTime() + 60_000), join(dir, 'mapui'));
    expect((await cad('lead', 'hold', 'revue-L304')).code).toBe(0);
  });

  it('un hold sans dépôt ne garde pas de dépôt : son renouvellement reste comparé à tous les runs', async () => {
    expect((await cad('lead', 'hold', 'revue-L12')).code).toBe(0);
    expect(JSON.parse(readFileSync(join(home, 'holds', 'revue-L12.json'), 'utf8')).repo).toBeUndefined();
  });

  it('--projet d\'un fichier est refusé sans rien inscrire (second avis, défaut 2)', async () => {
    const r = await cad('lead', 'hold', 'revue-L12', '--projet', 'cadence/.cadence/raf.yaml');
    expect(r.code).toBe(2);
    expect(r.err).toContain(`--projet : pas un dossier : ${join(dir, 'cadence', '.cadence', 'raf.yaml')}`);
    expect(existsSync(join(home, 'holds'))).toBe(false);
  });
});
