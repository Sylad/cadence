import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { citedNames, runNamedBy } from '../src/registre/registry.js';
import { slotsLine } from '../src/registre/status.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1204 (issue #83, compte pro) : les ids de lot sont par dépôt. `lead hold revue-L304-mapui` était refusé parce qu'un cadence run de
// canopy-geoserver servait son propre L304. Le lot n'est comparé qu'aux runs du dépôt de la session : --projet <dossier>, sinon le projet
// que l'étiquette nomme ; sans l'un ni l'autre, le dépôt n'est pas connu et le refus reste, en disant comment nommer le dépôt.
// L'id d'un run (unique sur la machine) reste refusé partout.

let home: string, dir: string, before: string | undefined;
const NOW = new Date('2026-12-17T10:00:00Z');
const RUN = '20261217100000-1';

/** Un dossier de lead (priority:) avec deux projets : proj (dépôt git, où tourne le run de L304) et mapui. */
function leadDir(): void {
  writeFileSync(join(dir, 'cadence.yaml'), 'priority: [proj, mapui]\n');
  for (const p of ['proj', 'mapui']) {
    mkdirSync(join(dir, p, '.cadence'), { recursive: true });
    writeFileSync(join(dir, p, '.cadence', 'raf.yaml'), 'lots: []\n');
  }
  execFileSync('git', ['init', '-q'], { cwd: join(dir, 'proj') });
  mkdirSync(join(dir, 'proj', 'src'));
}

beforeEach(() => {
  dir = tempDir();
  home = join(dir, 'home');
  before = process.env.CADENCE_HOME;
  process.env.CADENCE_HOME = home;
  leadDir();
  writeRun(home, dir, RUN, { lot: 'L304' });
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

describe('lead hold : le lot d\'un run vivant ne bloque que son dépôt (L1204)', () => {
  it('R1 — run L304 dans proj : hold revue-L304-B --projet mapui accepté, revue-L304 --projet proj refusé', async () => {
    const b = await cad('lead', 'hold', 'revue-L304-B', '--projet', 'mapui');
    expect(b.code, b.err).toBe(0);
    const a = await cad('lead', 'hold', 'revue-L304', '--projet', 'proj');
    expect(a.code).toBe(2);
    expect(a.err).toContain(`nomme le cadence run vivant ${RUN} (lot L304) de proj`);
    // le dépôt est connu : pas de conseil de nommer un autre dépôt
    expect(a.err).not.toContain('--projet <dossier>');
    expect(slotsLine(3, NOW).free).toBe(1);
  });

  it('R2 — sans --projet, le projet nommé dans l\'étiquette décide : revue-L304-mapui passe (issue #83), revue-L304-proj est refusé', async () => {
    expect((await cad('lead', 'hold', 'revue-L304-mapui')).code).toBe(0);
    const a = await cad('lead', 'hold', 'revue-L304-proj');
    expect(a.code).toBe(2);
    expect(a.err).toContain('il se compte déjà dans les créneaux');
  });

  it('R3 — aucun dépôt connu : le refus reste et dit comment nommer le dépôt de la session', async () => {
    const r = await cad('lead', 'hold', 'revue-L304');
    expect(r.code).toBe(2);
    expect(r.err).toContain('une session d\'un autre dépôt que proj : --projet <dossier>, ou le nom de son dépôt dans l\'étiquette');
    expect(existsSync(join(home, 'holds'))).toBe(false);
  });

  it('R4 — l\'id du run reste refusé, quel que soit le dépôt nommé', async () => {
    for (const argv of [['revue-' + RUN, '--projet', 'mapui'], [`${RUN}-mapui`]]) {
      const r = await cad('lead', 'hold', ...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.err).not.toContain('--projet <dossier>');
    }
  });

  it('R5 — --projet d\'un sous-dossier ou d\'un lien vers le dépôt du run désigne ce dépôt', async () => {
    symlinkSync(join(dir, 'proj'), join(dir, 'lien'));
    for (const p of ['proj/src', 'lien', join(dir, 'proj')]) expect((await cad('lead', 'hold', 'revue-L304', '--projet', p)).code, p).toBe(2);
  });

  it('R6 — --projet introuvable ou vide refusé sans rien inscrire ; release refuse --projet', async () => {
    for (const p of ['absent', '']) {
      const r = await cad('lead', 'hold', 'revue-L12', '--projet', p);
      expect(r.code, p).toBe(2);
      expect(r.err).toContain('--projet : dossier introuvable');
    }
    expect(existsSync(join(home, 'holds'))).toBe(false);
    const rel = await cad('lead', 'release', 'revue-L12', '--projet', 'mapui');
    expect(rel.code).toBe(2);
    expect(rel.err).toContain('--projet ne va qu\'avec lead hold');
  });
});

describe('runNamedBy et citedNames : deux dépôts que leur nom confondrait (L1204)', () => {
  const geo = { id: 'r1', repo: '/lead/canopy-geoserver', lot: 'L304' };

  it('un nom contenu dans un autre : canopy-geoserver ne cite pas aussi geoserver', () => {
    const projects = ['geoserver', 'canopy-geoserver'];
    expect(citedNames('revue-canopy-geoserver', projects)).toEqual(new Set(['canopy-geoserver']));
    expect(citedNames('geoserver-et-canopy-geoserver', projects)).toEqual(new Set(['geoserver', 'canopy-geoserver']));
    expect(runNamedBy('revue-L304-canopy-geoserver', [geo], { projects })).toBe(geo);
    expect(runNamedBy('revue-L304-geoserver', [geo], { projects })).toBeUndefined();
  });

  it('deux dépôts du même nom : le nom seul reste prudent (refus), --projet les distingue par le chemin', () => {
    const a = { id: 'r1', repo: '/a/mapui', lot: 'L304' };
    expect(runNamedBy('revue-L304-mapui', [a])).toBe(a);
    expect(runNamedBy('revue-L304-mapui', [a], { repo: '/b/mapui' })).toBeUndefined();
    expect(runNamedBy('revue-L304', [a], { repo: '/a/mapui' })).toBe(a);
  });

  it('le même lot vivant dans deux dépôts : c\'est le run du dépôt nommé qui est rendu', () => {
    const a = { id: 'r1', repo: '/lead/a', lot: 'L304' };
    const b = { id: 'r2', repo: '/lead/b', lot: 'L304' };
    expect(runNamedBy('L304-b', [a, b], { projects: ['a', 'b'] })).toBe(b);
    expect(runNamedBy('L304', [a, b], { repo: '/lead/b' })).toBe(b);
    expect(runNamedBy('L304-c', [a, b], { projects: ['a', 'b', 'c'] })).toBeUndefined();
  });

  it('un projet nommé par son chemin de groupe ; un préfixe de nom ne le nomme pas', () => {
    const g = { id: 'r1', repo: '/lead/grp/mapui', lot: 'L304' };
    expect(runNamedBy('L304-grp/mapui', [g], { projects: ['grp/mapui', 'mapui', 'map'] })).toBe(g);
    expect(runNamedBy('L304-map', [g], { projects: ['grp/mapui', 'mapui', 'map'] })).toBeUndefined();
    expect(runNamedBy('L304-mapuix', [g], { projects: ['mapui'] })).toBe(g); // aucun projet cité : dépôt inconnu, refus prudent
  });

  it('un projet qui porte le nom du lot ou de l\'id d\'un run ne passe pas pour le dépôt de la session', () => {
    const a = { id: 'r1', repo: '/lead/a', lot: 'L304' };
    expect(runNamedBy('revue-L304', [a], { projects: ['L304', 'a'] })).toBe(a);
    expect(runNamedBy('revue-r1', [a], { projects: ['r1'] })).toBe(a);
  });
});
