// L1056, 2e passe (revues Claude et Codex du 04-12) : sonde avec les options exactes du lancement (OOMPolicy compris), état final du scope lu après sa
// fermeture, défaut relatif à la mémoire de la machine, octets en nombre YAML, rejeu sous le plafond, porte toujours rouge après un dépassement, repli
// de verify --gate qui joue quand même la commande. Les dépassements réels (64M, quelques dizaines de Mo) sont sautés sans systemd utilisateur.
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lireRegeneration, lirePlafondMemoire, plafondMemoireDefaut } from '../scripts/regeneration.mjs';
import { ligneRepli, plafondMemoireDuDepot, resultatDuScope, sousPlafond, systemdUtilisateur, VARIABLE_PLAFOND, type EtatScope } from '../scripts/plafond-memoire.mjs';
import { jouerRejeu } from '../scripts/rejeu-rouges.mjs';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { verifyGate } from '../src/verify/verify-gate.js';
import { gitRepo, tempDir } from './helpers.js';

const Go = 2 ** 30;
const OK = { ok: true } as const;
const sansSystemd = !systemdUtilisateur({ plafond: '64M', quoi: 'porte' }).ok;
/** Alloue `mo` Mo puis s'arrête : jamais sans fin, même hors plafond (le test qui échoue sur l'ancien code ne doit pas prendre la machine). */
const alloue = (mo: number) => `node -e "const a=[];for(let i=0;i<${mo};i++)a.push(Buffer.alloc(1<<20,1))"`;

describe('défaut de run.memoryMax relatif à la machine (revue r2, point 5) : min(8G, 50 %)', () => {
  it('16 Go ou plus : 8G ; en dessous : la moitié de la mémoire (50%)', () => {
    expect(plafondMemoireDefaut(64 * Go)).toBe('8G');
    expect(plafondMemoireDefaut(16 * Go)).toBe('8G');
    expect(plafondMemoireDefaut(16 * Go - 1)).toBe('50%');
    expect(plafondMemoireDefaut(8 * Go)).toBe('50%');
  });
  it('sans la clé, le défaut de la machine donnée ; une clé écrite ne dépend jamais de la machine', () => {
    expect(lirePlafondMemoire(undefined, 'f', 8 * Go)).toBe('50%');
    expect(lirePlafondMemoire({}, 'f', 24 * Go)).toBe('8G');
    expect(lirePlafondMemoire({ memoryMax: '12G' }, 'f', 8 * Go)).toBe('12G');
  });
});

describe('octets en nombre YAML (revue r2, point 6)', () => {
  it('memoryMax: 8589934592 accepté (lu tel quel par systemd, en octets) ; zéro, négatif, décimal, au-delà des entiers sûrs refusés', () => {
    expect(lirePlafondMemoire({ memoryMax: 8589934592 }, 'f')).toBe('8589934592');
    expect(lirePlafondMemoire({ memoryMax: 1 }, 'f')).toBe('1');
    expect(lireRegeneration({ memoryMax: 8589934592 }, 'f')).toEqual([]);
    for (const v of [0, -8589934592, 1.5, 2 ** 60]) expect(() => lirePlafondMemoire({ memoryMax: v }, 'f'), String(v)).toThrow('run.memoryMax : une taille');
    const d = tempDir();
    writeFileSync(join(d, 'cadence.yaml'), 'run:\n  memoryMax: 8589934592\n');
    expect(plafondMemoireDuDepot(d, {})).toBe('8589934592');
  });
});

describe('sonde avec les options exactes du lancement (revue r2, point 4)', () => {
  it('le plafond et l\'OOMPolicy du lancement sont essayés : stop pour une porte, continue pour une session', () => {
    const appels: string[][] = [];
    const lancer = (c: string, a: string[]) => { appels.push([c, ...a]); return { status: 0 }; };
    systemdUtilisateur({ plateforme: 'linux', lancer, plafond: '6G', quoi: 'porte' });
    systemdUtilisateur({ plateforme: 'linux', lancer, plafond: '50%', quoi: 'session' });
    expect(appels).toEqual([
      ['systemd-run', '--user', '--scope', '--quiet', '-p', 'MemoryMax=6G', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=stop', 'true'],
      ['systemd-run', '--user', '--scope', '--quiet', '-p', 'MemoryMax=50%', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=continue', 'true'],
    ]);
    const p = sousPlafond('6G', 'porte', ['true'], { sonde: OK });
    expect(p.argv.slice(5, -2)).toEqual(appels[0].slice(4, -1)); // la commande lancée porte les options sondées, ni plus ni moins
  });

  it('systemd 249 (Ubuntu 22.04) refuse OOMPolicy sur un scope : la sonde le voit, le repli le dit, la commande joue sans systemd-run', () => {
    const systemd249 = (_c: string, a: string[]) => (a.some((x) => x.startsWith('OOMPolicy='))
      ? { status: 1, stderr: 'Failed to start transient scope unit: Cannot set property OOMPolicy, or unknown property.\n' } : { status: 0 });
    const s = systemdUtilisateur({ plateforme: 'linux', lancer: systemd249, plafond: '8G', quoi: 'porte' });
    expect(s.ok).toBe(false);
    expect(s.raison).toContain('OOMPolicy=stop (Failed to start transient scope unit: Cannot set property OOMPolicy');
    expect(sousPlafond('8G', 'porte', ['bash', '-c', 'x'], { sonde: s })).toEqual({ argv: ['bash', '-c', 'x'], repli: s.raison });
    expect(ligneRepli('verify --gate abc1234', '8G', { sonde: s })).toMatch(/^verify --gate abc1234 : plafond mémoire 8G NON appliqué — .*OOMPolicy/);
  });

  it('sans sonde donnée, la commande et le repli sondent leurs propres options : le plafond, et l\'OOMPolicy de la porte ou de la session', () => {
    const vus: string[][] = [];
    const refuse = (motif: string) => (_c: string, a: string[]) => { vus.push(a); return a.includes(motif) ? { status: 1, stderr: `Unknown assignment: ${motif}` } : { status: 0 }; };
    const linux = { plateforme: 'linux' as const };
    expect(sousPlafond('8G', 'porte', ['x'], { ...linux, lancer: refuse('OOMPolicy=stop') }).repli).toContain('OOMPolicy=stop');
    expect(sousPlafond('8G', 'session', ['x'], { ...linux, lancer: refuse('OOMPolicy=stop') }).unite).toMatch(/^cadence-session-/);
    expect(sousPlafond('3G', 'porte', ['x'], { ...linux, lancer: refuse('MemoryMax=3G') }).repli).toContain('MemoryMax=3G');
    expect(ligneRepli('cadence run 1', '8G', { ...linux, lancer: refuse('OOMPolicy=continue') })).toBeNull(); // la porte seule, par défaut
    expect(ligneRepli('cadence run 1', '8G', { ...linux, lancer: refuse('OOMPolicy=continue'), quoi: ['session', 'porte'] })).toContain('OOMPolicy=continue');
    expect(ligneRepli('cadence run 1', '8G', { ...linux, lancer: refuse('OOMPolicy=stop'), quoi: ['session', 'porte'] })).toContain('OOMPolicy=stop');
    expect(vus.every((a) => a.includes('MemorySwapMax=0'))).toBe(true);
  });
});

describe('état final du scope (revue r2, point 2 : course entre la fin de la commande et Result=oom-kill)', () => {
  const suite = (...etats: (EtatScope | null)[]) => { const vus: string[] = []; return { vus, montrer: (u: string) => { vus.push(u); return etats.length > 1 ? etats.shift()! : etats[0]; } }; };
  const actif = { LoadState: 'loaded', ActiveState: 'active', Result: 'success' };

  it('encore actif juste après la commande (Result=success provisoire) : on attend l\'état final, oom-kill', () => {
    const m = suite(actif, { ...actif, ActiveState: 'deactivating' }, { LoadState: 'loaded', ActiveState: 'failed', Result: 'oom-kill' });
    const attentes: number[] = [];
    expect(resultatDuScope('u.scope', { montrer: m.montrer, attendre: (ms) => attentes.push(ms) })).toBe('oom-kill');
    expect(attentes).toEqual([50, 50]);
  });

  it('fini sans échec : oublié aussitôt par systemd (not-found) ou inactif, success, sans attendre', () => {
    const attentes: number[] = [];
    expect(resultatDuScope('u.scope', { montrer: suite({ LoadState: 'not-found', ActiveState: 'inactive', Result: 'success' }).montrer, attendre: (ms) => attentes.push(ms) })).toBe('success');
    expect(resultatDuScope('u.scope', { montrer: suite({ LoadState: 'loaded', ActiveState: 'inactive', Result: 'success' }).montrer, attendre: (ms) => attentes.push(ms) })).toBe('success');
    expect(attentes).toEqual([]);
  });

  it('toujours actif au-delà du délai, ou illisible : null (la fin par SIGKILL décide alors)', () => {
    const attentes: number[] = [];
    expect(resultatDuScope('u.scope', { montrer: suite(actif).montrer, attendre: (ms) => attentes.push(ms), delaiMs: 200, pasMs: 50 })).toBeNull();
    expect(attentes).toHaveLength(4);
    expect(resultatDuScope('u.scope', { montrer: () => null })).toBeNull();
  });

  it.skipIf(sansSystemd)('vrai scope : une commande en échec ordinaire n\'est jamais lue oom-kill ; tuée au plafond, toujours', () => {
    for (let i = 0; i < 3; i++) {
      expect(jouerRejeu('exit 3', tempDir(), '64M')).toMatchObject({ code: 3 });
      expect(jouerRejeu('exit 3', tempDir(), '64M').plafond).toBeUndefined();
      expect(jouerRejeu(alloue(300), tempDir(), '64M').plafond).toBe(true);
    }
  });
});

describe('le rejeu seul passe par le même plafond (revue r2, point 1)', () => {
  it.skipIf(sansSystemd)('un rejeu qui dépasse est tué dans son scope et le dit ; sans plafond, le même rejeu va au bout', () => {
    const d = tempDir();
    const r = jouerRejeu(`${alloue(300)} && echo fini`, d, '64M');
    expect(r.plafond).toBe(true);
    expect(r.code).not.toBe(0);
    expect(r.sortie).toContain('plafond mémoire atteint (run.memoryMax = 64M, L1056) : le rejeu tuée par le noyau');
    expect(r.sortie).not.toContain('fini');
    const survit = jouerRejeu(`${alloue(300)}; echo fini; exit 0`, d, '64M'); // le shell survit à son enfant tué et sort en 0 : toujours au plafond, jamais 0
    expect(survit).toMatchObject({ plafond: true, code: 137 });
    const libre = jouerRejeu(`${alloue(100)} && echo fini`, d, null);
    expect(libre).toMatchObject({ code: 0 });
    expect(libre.plafond).toBeUndefined();
    expect(libre.sortie).toContain('fini');
  });
});

describe('verify --gate (revue r2, points 2 à 4)', () => {
  const avant = process.env[VARIABLE_PLAFOND];
  beforeEach(() => { delete process.env[VARIABLE_PLAFOND]; });
  afterEach(() => { process.env[VARIABLE_PLAFOND] = avant; });

  function projet(porte: string, gate?: string): { repo: string; sha: string } {
    const repo = gitRepo();
    writeFileSync(join(repo, 'cadence.yaml'), `${porte}verify:\n  inPlace: true\n`);
    if (gate !== undefined) writeFileSync(join(repo, 'gate.sh'), gate);
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-qm', 'porte'], { cwd: repo });
    return { repo, sha: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim() };
  }
  const jouer = async (repo: string, sha: string, o: { memoryMax: string | null; memoryProbe?: { ok: false; raison: string } | typeof OK }) => {
    const lignes: string[] = [];
    const code = await verifyGate({ repo, sha, config: readPorteConfig(join(repo, 'cadence.yaml')), ...o, out: (l) => lignes.push(l), cores: 4, load: 0 });
    return { code, texte: lignes.join('\n') };
  };

  it('sans systemd (repli) : la ligne de repli est dite et la commande est JOUÉE, la porte suit son verdict', async () => {
    const trace = join(tempDir(), 'jouee'), trace2 = join(tempDir(), 'jouee');
    const vert = projet(`porte:\n  test: touch ${trace}\n`);
    const r = await jouer(vert.repo, vert.sha, { memoryMax: '8G', memoryProbe: { ok: false, raison: 'macOS n\'a ni systemd ni cgroups' } });
    expect(r.texte).toContain(`verify --gate ${vert.sha.slice(0, 7)} : plafond mémoire 8G NON appliqué — macOS n'a ni systemd ni cgroups ; une commande qui s'emballe`);
    expect(existsSync(trace)).toBe(true);
    expect(r.code).toBe(0);
    const rouge = projet(`porte:\n  test: touch ${trace2} && exit 1\n`);
    expect((await jouer(rouge.repo, rouge.sha, { memoryMax: '8G', memoryProbe: { ok: false, raison: 'x' } })).code).toBe(1);
    expect(existsSync(trace2)).toBe(true);
  });

  it('plafond appliqué (sonde bonne) ou écarté (false) : aucune ligne de repli', async () => {
    const { repo, sha } = projet('porte:\n  test: "true"\n');
    expect((await jouer(repo, sha, { memoryMax: null, memoryProbe: { ok: false, raison: 'x' } })).texte).not.toContain('NON appliqué');
    if (!sansSystemd) expect((await jouer(repo, sha, { memoryMax: '64M', memoryProbe: OK })).texte).not.toContain('NON appliqué');
  });

  // La suite nomme un rouge puis un worker grossit au-delà du plafond (le scope finit en oom-kill) ; le rouge rejoué seul est vert.
  const gate = (mo: number) => `if [ -n "$1" ]; then echo " ✓ $*"; exit 0; fi\necho " FAIL  test/a.test.ts > charge"\n${alloue(mo)}\nexit 1\n`;

  it.skipIf(sansSystemd)('un dépassement pendant la suite rend la porte ROUGE avec « plafond mémoire atteint », même si le rejeu du rouge nommé est vert', async () => {
    const { repo, sha } = projet('porte:\n  test: sh gate.sh\n  testReplay: sh gate.sh {files}\n', gate(300));
    const r = await jouer(repo, sha, { memoryMax: '64M' });
    expect(r.code).toBe(1);
    expect(r.texte).toContain('verify --gate : plafond mémoire atteint (run.memoryMax = 64M, L1056)');
    expect(r.texte).toContain('— plafond mémoire atteint (L1056), rien n\'est rejoué ni excusé');
    expect(r.texte).not.toContain('instable');
  });

  it.skipIf(sansSystemd)('la suite sort en 0 après un worker tué au plafond (le lanceur lui survit) : porte rouge, « plafond mémoire atteint »', async () => {
    const { repo, sha } = projet('porte:\n  test: sh gate.sh\n', `${alloue(300)}\necho apres\nexit 0\n`);
    const r = await jouer(repo, sha, { memoryMax: '64M' });
    expect(r.code).toBe(1);
    expect(r.texte).toContain('✗ tests (sh gate.sh) — code 137 — plafond mémoire atteint (L1056)');
  });

  it.skipIf(sansSystemd)('le rejeu du rouge nommé dépasse puis sort en 0 : la porte reste rouge, rien n\'est excusé', async () => {
    const rejeu = `if [ -n "$1" ]; then ${alloue(300)}; echo " ✓ $*"; exit 0; fi\necho " FAIL  test/a.test.ts > charge"\nexit 1\n`;
    const { repo, sha } = projet('porte:\n  test: sh gate.sh\n  testReplay: sh gate.sh {files}\n', rejeu);
    const r = await jouer(repo, sha, { memoryMax: '64M' });
    expect(r.code).toBe(1);
    expect(r.texte).toContain('verify --gate : plafond mémoire atteint (run.memoryMax = 64M, L1056) : « sh gate.sh test/a.test.ts »');
    expect(r.texte).not.toContain('instable');
  });

  // Revue r3 : seul le PREMIER rejeu dépasse (`marque` absente), le second passe et nomme le fichier ; `mo` : ce que le premier rejeu alloue.
  const premierRejeu = (marque: string, mo: number) =>
    `if [ -n "$1" ]; then if [ ! -e ${marque} ]; then touch ${marque}; ${alloue(mo)}; exit 1; fi; echo " ✓ $*"; exit 0; fi\necho " FAIL  test/a.test.ts > charge"\nexit 1\n`;

  it.skipIf(sansSystemd)('revue r3 : le premier rejeu dépasse, le second passe : la porte reste ROUGE et le dit, le test n\'est pas excusé', async () => {
    const marque = join(tempDir(), 'premier');
    const { repo, sha } = projet('porte:\n  test: sh gate.sh\n  testReplay: sh gate.sh {files}\n', premierRejeu(marque, 300));
    const r = await jouer(repo, sha, { memoryMax: '64M' });
    expect(existsSync(marque)).toBe(true);
    expect(r.code).toBe(1);
    expect(r.texte).toContain('verify --gate : plafond mémoire atteint (run.memoryMax = 64M, L1056) : « sh gate.sh test/a.test.ts »');
    expect(r.texte).toContain('✗ tests (sh gate.sh) — code 1 — plafond mémoire atteint pendant un rejeu (L1056), aucun rouge n\'est excusé');
    expect(r.texte).toContain('rejeu seul (porte.testReplay) : 2 rejeu(x), dernier code 0');
    expect(r.texte).toContain('  le plafond mémoire a été atteint pendant un rejeu : ces verts rejoués seuls n\'excusent pas l\'étape');
    expect(r.texte).not.toContain('✓ tests');
    expect(r.texte).toContain(`verify --gate ${sha.slice(0, 7)} : rouge (1 étape sur 1)`);
  });

  it.skipIf(sansSystemd)('témoin r3 : le premier rejeu rouge SANS dépassement, le second vert : la porte est verte (instable sous charge), rien sur le plafond', async () => {
    const marque = join(tempDir(), 'premier');
    const { repo, sha } = projet('porte:\n  test: sh gate.sh\n  testReplay: sh gate.sh {files}\n', premierRejeu(marque, 1));
    const r = await jouer(repo, sha, { memoryMax: '64M' });
    expect(existsSync(marque)).toBe(true);
    expect(r.code).toBe(0);
    expect(r.texte).toContain('✓ tests (sh gate.sh) — 1 test(s) rouge(s) sous charge, verts rejoués seuls (instables sous charge)');
    expect(r.texte).not.toContain('plafond mémoire atteint');
  });

  it.skipIf(sansSystemd)('témoin : sous le plafond, le même rouge nommé, vert rejoué seul, rend la porte verte (instable sous charge)', async () => {
    const { repo, sha } = projet('porte:\n  test: sh gate.sh\n  testReplay: sh gate.sh {files}\n', gate(1));
    const r = await jouer(repo, sha, { memoryMax: '64M' });
    expect(r.code).toBe(0);
    expect(r.texte).toContain('instable');
    expect(r.texte).not.toContain('plafond mémoire atteint');
  });
});
