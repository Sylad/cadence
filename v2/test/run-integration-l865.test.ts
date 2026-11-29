// L865 (issue #76 du compte pro, absorbe L774) : deux cadence run du même dépôt qui finissent à quelques secondes d'écart. Le second passait en
// refus-integration (index.lock du premier, ou « modifications non commitées dans l'arbre principal » pendant l'avance rapide du premier) avec une porte
// verte : 4 refus sur 8 essais pendant L773. L'intégration est désormais sérialisée par dépôt (verrou d'intégration) et un verrou git d'un autre
// processus est réessayé, borné, avant de rendre le lot.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ESSAIS_VERROU_GIT, fichierIntegration, gitAvecReessai } from '../src/run/integration.js';
import { executerRun } from '../src/run/run.js';
import { debutProcessus } from '../src/verrou.js';
import { attendre, commite, depot, etats, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const FOND = join(import.meta.dirname, 'fond');
const PLAFOND = 90_000;
const FICHIERS = 400; // un run qui écrit beaucoup de fichiers : l'avance rapide du premier dure, le second la croise

/** Faux claude : commite FICHIERS fichiers propres à son worktree (aucun conflit entre les deux runs) et rend l'id de --session-id. */
function fauxClaudeLourd(): string {
  const bin = join(dossierTemp('l865-bin-'), 'claude');
  writeFileSync(bin, `#!/bin/bash
sid=; prec=; for a in "$@"; do [ "$prec" = --session-id ] && sid=$a; prec=$a; done
d="lot-$(basename "$PWD")"; mkdir -p "$d"; for i in $(seq ${FICHIERS}); do echo "$i" > "$d/f$i.txt"; done
git add -A; git -c user.email=t@t -c user.name=t commit -qm "ajoute $d"
printf '{"session_id":"%s","total_cost_usd":0,"result":"=== FINI ===\\\\nfini","subtype":"success"}' "$sid"
`);
  chmodSync(bin, 0o755);
  return dirname(bin);
}
const lancer = (repo: string, bin: string, demande: string) => new Promise<string>((fini) => {
  const p = spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs'), 'run', demande, '--fond'],
    { cwd: repo, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  let s = ''; p.stdout.on('data', (d) => { s += d; }); p.stderr.on('data', (d) => { s += d; }); p.on('exit', () => fini(s));
});
/** Porte qui attend que les deux runs l'aient atteinte (barrière) : leurs intégrations partent à quelques millisecondes d'écart, le cas de l'issue. */
const porteBarriere = (barriere: string) => `ls lot-* && touch ${barriere}/$(basename $PWD) && for i in $(seq 600); do test $(ls ${barriere} | wc -l) -ge 2 && break; sleep 0.05; done`;

/** Un processus vivant hors de l'arbre de ce test (petit-fils détaché, repris par init à sa mort : jamais zombie pendant l'appel synchrone de cadence run). */
function porteurExterne(secondes: number): number {
  return Number(spawnSync('bash', ['-c', `sleep ${secondes} >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' }).stdout.trim());
}
function tenirVerrou(repo: string, pid: number, role = 'integration 20261125000000-1'): void {
  writeFileSync(fichierIntegration(repo), JSON.stringify({ pid, start: debutProcessus(pid), role, depuis: new Date().toISOString() }));
}

describe('deux cadence run du même dépôt qui s\'intègrent ensemble (L865, issue #76)', { timeout: 3 * PLAFOND }, () => {
  it('deux vrais processus, portes vertes au même instant : les deux sont intégrés, aucun refus-integration (vécu : 4 refus sur 8 pendant L773)', async () => {
    for (let essai = 0; essai < 2; essai++) { // deux paires : le refus vécu tombait une fois sur deux
      const barriere = dossierTemp('l865-barriere-'), repo = depot(porteBarriere(barriere)), bin = fauxClaudeLourd();
      await Promise.all([lancer(repo, bin, 'Crée le premier lot'), lancer(repo, bin, 'Crée le second lot')]);
      const finis = await attendre(() => { const x = etats(repo); return x.length === 2 && x.every((e) => e.etat !== 'en-cours') ? x : undefined; }, PLAFOND, 'les deux runs n\'ont pas fini');
      for (const e of finis) expect(e.etat, `${e.id} : ${e.detail}`).toBe('integre');
      expect(git(repo, 'status', '--porcelain')).toBe('');
      expect(readdirSync(repo).filter((f) => f.startsWith('lot-')).length).toBe(2);
      for (const d of readdirSync(repo).filter((f) => f.startsWith('lot-'))) expect(readdirSync(join(repo, d)).length).toBe(FICHIERS);
      expect(existsSync(fichierIntegration(repo))).toBe(false); // verrou rendu par les deux
      const journaux = finis.map((e) => readFileSync(e.journal!, 'utf8')).join('\n');
      expect(journaux).not.toMatch(/index\.lock: File exists|modifications non commitées dans l'arbre principal/);
    }
  });
});

describe('verrou d\'intégration du dépôt (L865)', () => {
  it('tenu par un autre run vivant : le run attend qu\'il soit rendu puis s\'intègre, et le dit une fois dans le journal', () => {
    const repo = depot(), pid = porteurExterne(2), { l, out } = io();
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([(cwd) => { tenirVerrou(repo, pid); commite('fait.txt')(cwd); }]), out, attendre: null });
    expect(e.etat, e.detail).toBe('integre');
    expect(l.filter((x) => /attente de son verrou d'intégration/.test(x))).toHaveLength(1);
    expect(l.join('\n')).toMatch(new RegExp(`integration 20261125000000-1 \\(pid ${pid}`));
    expect(l.join('\n')).toMatch(/verrou pris après \d+ s d'attente/);
    expect(existsSync(fichierIntegration(repo))).toBe(false);
  });

  it('tenu au-delà de l\'attente bornée : refus-integration qui nomme le porteur et la reprise, le worktree est gardé', () => {
    const repo = depot(), pid = porteurExterne(30), avant = process.env.CADENCE_INTEGRATION_ATTENTE_MS;
    process.env.CADENCE_INTEGRATION_ATTENTE_MS = '400';
    try {
      const e = executerRun({ repo, demande: 'Crée fait.txt', exec: fauxClaude([(cwd) => { tenirVerrou(repo, pid); commite('fait.txt')(cwd); }]), out: () => {}, attendre: null });
      expect(e.etat).toBe('refus-integration');
      expect(e.detail).toMatch(new RegExp(`verrou d'intégration de .* tenu par integration 20261125000000-1 \\(pid ${pid}.*au-delà de 0 s \\(L865\\)`));
      expect(e.detail).toContain(`cadence run --reponse ${e.id} "intègre"`);
      expect(existsSync(e.worktree)).toBe(true);
      expect(git(repo, 'log', '--format=%s', '-1')).toBe('base'); // rien d'intégré
    } finally {
      process.kill(pid, 'SIGKILL');
      if (avant === undefined) delete process.env.CADENCE_INTEGRATION_ATTENTE_MS; else process.env.CADENCE_INTEGRATION_ATTENTE_MS = avant;
    }
  });

  it('laissé par un mort (PC éteint, kill) : ne tient rien, intégré sans attendre', () => {
    const repo = depot(), { l, out } = io();
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([(cwd) => { tenirVerrou(repo, 2 ** 22 + 12345); commite('fait.txt')(cwd); }]), out, attendre: null });
    expect(e.etat, e.detail).toBe('integre');
    expect(l.join('\n')).not.toMatch(/attente de son verrou/);
  });

  it('un worktree et l\'arbre principal partagent le même verrou (dossier git commun)', () => {
    const repo = depot(), wt = join(dossierTemp('l865-wt-'), 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'autre', wt);
    expect(fichierIntegration(wt)).toBe(fichierIntegration(repo));
    expect(fichierIntegration(repo)).toBe(join(repo, '.git', 'cadence-integration.verrou'));
  });
});

describe('verrou git d\'un autre processus à l\'avance rapide (L865)', () => {
  it('index.lock posé pendant la porte et retiré peu après : nouvel essai, intégré au lieu de refus-integration', () => {
    const lock = (repo: string) => join(repo, '.git', 'index.lock');
    const repo = depot('x'), { l, out } = io();
    writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test: test -f fait.txt && touch ${lock(repo)} && { (sleep 1.2; rm -f ${lock(repo)}) >/dev/null 2>&1 & }\n`);
    git(repo, 'add', '.'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'porte');
    const e = executerRun({ repo, demande: 'x', exec: fauxClaude([commite('fait.txt')]), out, attendre: null });
    expect(e.etat, e.detail).toBe('integre');
    expect(l.join('\n')).toMatch(/git merge : verrou git d'un autre processus \(.*index\.lock.*\), nouvel essai 1\/10 \(L865\)/);
    expect(git(repo, 'log', '--format=%s', '-1')).toBe('ajoute fait.txt');
  });

  it('borné : un verrou git qui ne part pas rend l\'échec de git après ESSAIS_VERROU_GIT nouveaux essais ; une autre erreur n\'est pas réessayée', () => {
    const repo = depot(), pauses: number[] = [], l: string[] = [];
    mkdirSync(join(repo, '.git'), { recursive: true }); writeFileSync(join(repo, '.git', 'index.lock'), '');
    writeFileSync(join(repo, 'neuf.txt'), 'x');
    const r = gitAvecReessai(repo, ['add', 'neuf.txt'], (x) => l.push(x), (ms) => pauses.push(ms));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/index\.lock/);
    expect(pauses).toHaveLength(ESSAIS_VERROU_GIT);
    const autre = gitAvecReessai(repo, ['merge', '--ff-only', 'inconnue'], () => {}, (ms) => pauses.push(ms));
    expect(autre.status).not.toBe(0);
    expect(pauses).toHaveLength(ESSAIS_VERROU_GIT);
  });
});
