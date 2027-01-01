// L1347 (critère de coût) : le compteur du jour lance un processus qui relit le plan et Git de chaque projet ; il n'est relancé que si l'un d'eux a
// changé. Les dépôts sont de vrais dépôts Git, un commit et un push locaux changent leurs références comme ceux d'un projet.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { suiviDuJour, tracesDuJour } from '../src/salle/salle-jour.js';
import { serveurSalle } from '../src/salle/salle-serveur.js';
import { lecteurDePlans } from '../src/salle/salle-tranche.js';
import { tempDir } from './helpers.js';

process.env.TZ = 'Europe/Paris';
const T0 = new Date('2027-01-01T10:00:00').getTime();

describe('suiviDuJour : quand relire', () => {
  /** Un suivi dont les traces et l'issue de la lecture se changent ; `a(s)` : l'horloge à T0 + s secondes, une composition, la lecture finie. */
  function suivi(traces?: () => readonly unknown[], casse = false) {
    let t = T0, n = 0;
    const s = suiviDuJour({ dossier: '/lead', env: {}, maintenant: () => new Date(t), recomposer: () => {}, estFerme: () => false, ...(traces ? { traces } : {}),
      lire: async () => { n++; if (casse) throw new Error('git'); return "aujourd'hui"; } });
    return { a: async (sec: number) => { t = T0 + sec * 1000; await s.attendre(); return n; }, casser: (v: boolean) => { casse = v; } };
  }
  it('rien de changé : pas relancé à 30 s, mais à 10 min', async () => {
    const { a } = suivi(() => ['plan', 'ref']);
    expect(await a(0)).toBe(1);
    expect([await a(31), await a(62), await a(569), await a(600)]).toEqual([1, 1, 1, 2]);
  });
  it('une trace changée : relu, au plus toutes les 30 s ; une trace de moins aussi', async () => {
    let traces: unknown[] = ['plan', 'ref'];
    const { a } = suivi(() => traces);
    await a(0);
    traces = ['plan', 'autre'];
    expect([await a(10), await a(29), await a(31), await a(62)]).toEqual([1, 1, 2, 2]);
    traces = ['plan'];
    expect(await a(93)).toBe(3);
  });
  it('un changement pendant la lecture est vu à la suivante : les traces sont prises avant de lire', async () => {
    let traces = ['avant'];
    let t = T0, n = 0;
    const s = suiviDuJour({ dossier: '/lead', env: {}, maintenant: () => new Date(t), recomposer: () => {}, estFerme: () => false, traces: () => traces,
      lire: async () => { n++; traces = ['pendant']; return "aujourd'hui"; } });
    await s.attendre();
    t += 31_000;
    await s.attendre();
    expect(n).toBe(2);
  });
  it('une lecture en échec est retentée à 30 s, même sans changement ; sans traces, relu toutes les 30 s', async () => {
    const e = suivi(() => [], true);
    await e.a(0);
    expect(await e.a(31)).toBe(2);
    e.casser(false);
    expect([await e.a(62), await e.a(93)]).toEqual([3, 3]);
    const sans = suivi();
    await sans.a(0);
    expect(await sans.a(31)).toBe(2);
  });
  it('le jour change, l’horloge recule : relu tout de suite', async () => {
    const { a } = suivi(() => []);
    await a(0);
    expect(await a(14 * 3600)).toBe(2);
    expect(await a(13.9 * 3600)).toBe(3);
  });
});

describe('tracesDuJour : ce que lit le compteur', () => {
  const git = (d: string, ...args: string[]) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@exemple.invalid', ...args], { encoding: 'utf8' });
  function depot() {
    const d = tempDir(), distant = join(d, 'distant.git'), alpha = join(d, 'alpha');
    mkdirSync(join(alpha, '.cadence'), { recursive: true });
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', distant]);
    execFileSync('git', ['init', '-q', '-b', 'main', alpha]);
    git(alpha, 'remote', 'add', 'origin', distant);
    git(alpha, 'commit', '-q', '--allow-empty', '-m', 'un');
    git(alpha, 'push', '-q', 'origin', 'main');
    writeFileSync(join(alpha, '.cadence', 'raf.yaml'), 'lots:\n  - { id: L1, title: Un, status: doing }\n');
    const lirePlan = lecteurDePlans();
    return { d, alpha, traces: () => tracesDuJour([alpha], lirePlan) };
  }
  it('rien de changé : les mêmes ; un plan, un commit, un push, des références rangées : d’autres', () => {
    const { alpha, traces } = depot();
    let avant = traces();
    expect(traces()).toEqual(avant);
    expect(traces().every((x, i) => x === avant[i])).toBe(true);
    const change = (quoi: string, geste: () => void) => {
      geste();
      const apres = traces();
      expect(apres.length !== avant.length || apres.some((x, i) => x !== avant[i]), quoi).toBe(true);
      avant = apres;
    };
    change('plan', () => writeFileSync(join(alpha, '.cadence', 'raf.yaml'), 'lots:\n  - { id: L1, title: Un, status: done }\n'));
    change('commit', () => git(alpha, 'commit', '-q', '--allow-empty', '-m', 'deux'));
    change('push', () => git(alpha, 'push', '-q', 'origin', 'main'));
    change('pack-refs', () => git(alpha, 'pack-refs', '--all'));
    change('branche courante', () => git(alpha, 'checkout', '-q', '-b', 'autre'));
  });
  it('un commit sur la branche d’un lot, dans un worktree : rien à recompter', () => {
    const { d, alpha, traces } = depot(), wt = join(d, 'wt');
    git(alpha, 'worktree', 'add', '-q', '-b', 'cadence/l1', wt);
    const avant = traces();
    git(wt, 'commit', '-q', '--allow-empty', '-m', 'lot');
    expect(traces().every((x, i) => x === avant[i])).toBe(true);
  });
  it('un dossier sans dépôt ni plan se lit sans lever', () => {
    expect(() => tracesDuJour([join(tempDir(), 'absent')], lecteurDePlans())).not.toThrow();
  });
});

describe('dans la salle', () => {
  const fermer: (() => Promise<void>)[] = [];
  afterEach(async () => { for (const f of fermer.splice(0)) await f(); });
  it('le compteur n’est relancé que si les traces des projets de la salle changent', async () => {
    let t = T0, plan = new Map(), n = 0;
    const vus: string[][] = [];
    const s = serveurSalle({ config: { machines: [], sources: [], bloqueApresMin: 20, port: 0 } as never, dossiers: [], projets: ['/x/alpha'], env: {}, maintenant: () => new Date(t),
      compterCommits: async () => 0, lirePlan: () => plan, dossierJour: '/lead', lireJour: async () => { n++; return "aujourd'hui"; },
      tracesDuJour: (projets, lirePlan) => { vus.push([...projets]); return projets.map(lirePlan); } });
    fermer.push(s.fermer);
    const a = async (sec: number) => { t = T0 + sec * 1000; s.relire(); await s.relireJour(); return n; };
    expect([await a(0), await a(31)]).toEqual([1, 1]);
    plan = new Map();
    expect(await a(62)).toBe(2);
    expect(vus[0]).toEqual(['/x/alpha']);
  });
});
