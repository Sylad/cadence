// L900 : vécu le 26-11, banc complet lancé à 10 h 59, verdict rouge acquis dès 15 h 56, il aurait fini vers 21 h ; à l'arrêt, 5 serveurs de dev
// (ng serve, vite) laissés par des bras depuis 11 h et 13 h dans des dossiers effacés.
// Attendu : (1) le banc complet s'arrête au premier rouge définitif (L985), --jusquau-bout force à tout jouer ; (2) chaque bras arrête à la fin de
// l'étape tout ce que ses sessions ont lancé, y compris un serveur détaché (setsid, nohup) qui sort du groupe de processus de la session.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { lancerBras, marqueBras } from '../src/bench/bras.js';
import { complet, JUSQU_AU_BOUT } from '../src/bench/complet.js';
import { MARQUE, processusDuRun } from '../src/processus.js';
import { processusSous } from '../src/bench/restes.js';
import type { Executeur } from '../src/session/claude.js';
import { ioTest } from './cli.test.js';
import { vivant } from './run-outils.js';
import { dossierTemp } from './temp.js';

describe('bench complet --jusquau-bout (L900)', () => {
  const faux = (codes: { court?: number; seq?: (id: string) => number } = {}) => {
    const appels: string[][] = [];
    return { appels, d: {
      bench: async (a: string[]) => { appels.push(['bench', ...a]); return a[0] === 'court' ? codes.court ?? 0 : 0; },
      sequence: async (a: string[]) => { appels.push(['sequence', ...a]); return codes.seq?.(a[0]) ?? 0; },
    } };
  };
  const racine = (...ids: string[]) => { const r = dossierTemp('complet-l900-'); for (const id of ids) mkdirSync(join(r, 'sequences', id), { recursive: true }); return r; };

  it('sans l\'option, un court rouge ne lance aucune séquence ; avec, tout se joue, chaque répétition comprise (pas de --arret-au-rouge), code 1', async () => {
    const coupe = faux({ court: 1 });
    expect(await complet([], ioTest({ BENCH_ROOT: racine('s1', 's2'), HOME: '/x' }), coupe.d)).toBe(1);
    expect(coupe.appels.filter((a) => a[0] === 'sequence')).toEqual([]);

    const f = faux({ court: 1 }), io = ioTest({ BENCH_ROOT: racine('s1', 's2'), HOME: '/x' });
    expect(await complet([JUSQU_AU_BOUT], io, f.d)).toBe(1);
    expect(f.appels.map((a) => a.slice(0, 2))).toEqual([['bench', 'court'], ['sequence', 's1'], ['sequence', 's2'], ['bench', 'statut']]);
    for (const a of f.appels.filter((x) => x[0] === 'sequence')) expect(a).not.toContain('--arret-au-rouge');
    expect(io.sortie.join('\n')).not.toMatch(/SAUTÉ/);
    expect(io.sortie).toContain(`ROUGE — banc complet définitivement rouge (court rouge), joué jusqu'au bout (${JUSQU_AU_BOUT}) : 2 partie(s) restante(s)`);
    expect(io.sortie.filter((l) => l.startsWith('PREMIER ROUGE — '))).toEqual([expect.stringContaining(': court rouge')]); // daté une fois, au premier rouge
  });

  it('avec l\'option, une séquence rouge n\'arrête pas les suivantes ; le premier rouge reste la cause ; un court refusé arrête tout (code 2)', async () => {
    const f = faux({ seq: (id) => (id === 's1' ? 1 : 0) }), io = ioTest({ BENCH_ROOT: racine('s1', 's2'), HOME: '/x' });
    expect(await complet([JUSQU_AU_BOUT], io, f.d)).toBe(1);
    expect(f.appels.map((a) => a.slice(0, 2))).toEqual([['bench', 'court'], ['sequence', 's1'], ['sequence', 's2'], ['bench', 'statut']]);
    expect(io.sortie.filter((l) => l.startsWith('PREMIER ROUGE — '))).toEqual([expect.stringContaining(': séquence s1 rouge')]);
    const vert = faux();
    expect(await complet([JUSQU_AU_BOUT], ioTest({ BENCH_ROOT: racine('s1'), HOME: '/x' }), vert.d)).toBe(0);
    const refus = faux({ court: 2 });
    expect(await complet([JUSQU_AU_BOUT], ioTest({ BENCH_ROOT: racine('s1'), HOME: '/x' }), refus.d)).toBe(2);
    expect(refus.appels).toHaveLength(1);
  });
});

/** Lance `commande` comme le ferait une session : en arrière-plan, détachée (setsid) ou non (nohup), avec l'environnement de la session ; rend son pid. */
const serveur = (env: NodeJS.ProcessEnv, cwd: string, commande: string, detache = true) =>
  Number(execFileSync('bash', ['-c', `${detache ? 'setsid ' : 'nohup '}${commande} >/dev/null 2>&1 </dev/null & echo $!`], { env, cwd, encoding: 'utf8' }).trim());

const temoins: ChildProcess[] = [], tues: number[] = [];
afterEach(() => { for (const t of temoins.splice(0)) t.kill('SIGKILL'); for (const p of tues.splice(0)) try { process.kill(p, 'SIGKILL'); } catch { /* fini */ } });

describe('un bras ne laisse aucun processus derrière lui (L900)', { timeout: 30_000 }, () => {
  const brief = join(import.meta.dirname, '..', 'briefs', 'bras-A.md');
  const bancTest = () => {
    const r = dossierTemp('bras-l900-'), dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'demande.md'), 'Lance le serveur de dev.');
    const clone = join(r, 'runs', 'x', '1-t', 'A'); mkdirSync(clone, { recursive: true });
    const b: Banc = { id: '1-t', dir, secrets: join(r, 'secrets', '1-t'), projet: 't', source: '/s', base: 'abc1234',
      install: 'true', tests: 'true', visible: false, taille: 'retouche', frais: false, reponses: false };
    return { b, clone };
  };
  const sortie = JSON.stringify({ type: 'result', subtype: 'success', session_id: 's1', total_cost_usd: 0, result: 'fait', modelUsage: {} });

  it('serveurs de dev lancés par la session (setsid, nohup) arrêtés à la fin de l\'étape et dits ; un processus d\'un autre bras ou sans marque survit', () => {
    const { b, clone } = bancTest();
    const autre = spawn('sleep', ['311'], { env: { ...process.env, [MARQUE]: marqueBras('cadence-run', `${clone}-autre`) }, detached: true, stdio: 'ignore' });
    const libre = spawn('sleep', ['312'], { env: { ...process.env, [MARQUE]: '' }, cwd: clone, detached: true, stdio: 'ignore' });
    temoins.push(autre, libre);
    const pids: number[] = [];
    const exec: Executeur = (_a, o) => { pids.push(serveur(o.env, o.cwd, 'sleep 309'), serveur(o.env, o.cwd, 'sleep 310', false)); tues.push(...pids); return { stdout: sortie, code: 0 }; };
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief }, clone, exec);
    expect(m.echec).toBeNull();
    expect(pids.filter(vivant), (m.processus ?? []).join('\n')).toEqual([]);
    expect(processusDuRun(marqueBras('A', clone))).toEqual([]);
    expect(m.processus).toEqual([expect.stringMatching(new RegExp(`^processus du run ${marqueBras('A', clone)} arrêtés \\(2\\) : `))]);
    for (const p of pids) expect(m.processus![0]).toContain(String(p));
    expect(vivant(autre.pid!) && vivant(libre.pid!)).toBe(true);
  });

  it('un bras qui ne laisse rien ne dit rien ; une session qui lève n\'empêche pas l\'arrêt', () => {
    const { b, clone } = bancTest();
    expect(lancerBras(b, { nom: 'A', modele: 'opus', brief }, clone, () => ({ stdout: sortie, code: 0 })).processus).toBeUndefined();
    const pids: number[] = [];
    expect(() => lancerBras(b, { nom: 'A', modele: 'opus', brief }, clone, (_a, o) => { pids.push(serveur(o.env, o.cwd, 'sleep 313')); tues.push(...pids); throw new Error('boum'); })).toThrow('boum');
    expect(pids.filter(vivant)).toEqual([]);
  });
});

describe('fin du banc complet : ce qui vivrait encore sous runs/ est dit (L900, mesure du lot)', { timeout: 30_000 }, () => {
  it('un processus dont le dossier courant est sous runs/, même effacé, est nommé par une ligne ⚠, sans être tué ; rien sinon', async () => {
    const r = dossierTemp('complet-l900-restes-'), clone = join(r, 'runs', 'x', 'aether', 'A');
    mkdirSync(join(r, 'sequences', 's1'), { recursive: true }); mkdirSync(join(clone, 'frontend'), { recursive: true });
    const vide = ioTest({ BENCH_ROOT: r, HOME: '/x' }), rien = { bench: async () => 0, sequence: async () => 0 };
    expect(await complet([], vide, rien)).toBe(0);
    expect(vide.sortie.join('\n')).not.toMatch(/encore vivant/);
    const ng = spawn('sleep', ['314'], { cwd: join(clone, 'frontend'), detached: true, stdio: 'ignore' });
    temoins.push(ng);
    rmSync(clone, { recursive: true, force: true }); // le clone effacé, le serveur vit encore (vécu du 26-11)
    expect(processusSous(join(r, 'runs'))?.map((p) => p.pid)).toEqual([ng.pid]);
    expect(processusSous(join(r, 'run'))).toEqual([]); // un préfixe n'est pas un dossier parent
    const io = ioTest({ BENCH_ROOT: r, HOME: '/x' });
    expect(await complet([], io, rien)).toBe(0);
    expect(io.sortie).toContainEqual(expect.stringMatching(new RegExp(`^⚠ banc complet fini, 1 processus encore vivant\\(s\\) sous .*/runs : ${ng.pid} \\(sleep 314\\)`)));
    expect(vivant(ng.pid!)).toBe(true);
  });
});
