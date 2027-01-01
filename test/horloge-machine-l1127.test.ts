// L1127 : une horloge de machine instable est nommée par la porte, avant les tests et à côté d'un rouge. Vécu (plan, L1127, 10-12) : sous WSL2, l'heure
// murale de Big-Blue sautait de +2,4 s toutes les ~30 s, et un test de minuterie (alfred L8/t3) rendait la porte rouge sans défaut du code.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { AUCUNE_MESURE, ligneHorloge, lireVeilleHote, mesureRendue, mesurer, SAUT_MIN_MS, sautEntre, scriptVeilleHote, suivreHorloge, veillerHorloge } from '../scripts/horloge-machine.mjs';
import type { VeilleHorloge } from '../scripts/horloge-machine.mjs';
import { readPorteConfig } from '../src/porte/porte-config.js';
import { readVerifyConfig } from '../src/verify/verify-config.js';
import { verifyGate, verifyTests } from '../src/verify/verify-gate.js';
import { veilleHote } from '../src/porte/remote-horloge.js';
import { fakeRemote, type FakeRemote } from './fake-ssh.js';
import { cleanupTempDirs, gitRepo, tempDir, testPackage } from './helpers.js';

vi.unmock('../scripts/horloge-machine.mjs'); // L1301 : la suite en remplace le suivi ; ici, le vrai
afterEach(cleanupTempDirs);
afterEach(() => { vi.useRealTimers(); });
/** L1270 : l'attente d'une mesure se juge sous une horloge simulée (les minuteries seules : flux et promesses restent vrais), jamais par une durée mesurée. */
const minuteriesSimulees = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

/** Le saut vécu sur Big-Blue le 10-12. */
const VECU = 2400;
const INSTABLE = 'horloge de la machine instable';
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const cases = () => new Int32Array(new SharedArrayBuffer(4));

describe('L1127 — la mesure', () => {
  it('un saut est un écart mur − monotone qui change d\'au moins SAUT_MIN_MS, dans les deux sens', () => {
    expect(sautEntre({ ecart: 1000, a: 0 }, { ecart: 1000 + VECU, a: 100 })).toBe(VECU);
    expect(sautEntre({ ecart: 1000, a: 0 }, { ecart: 1000 - VECU, a: 100 })).toBe(-VECU);
    expect(sautEntre({ ecart: 0, a: 0 }, { ecart: SAUT_MIN_MS - 1, a: 0 })).toBe(0);
    expect(sautEntre({ ecart: 0, a: 0 }, { ecart: SAUT_MIN_MS, a: 0 })).toBe(SAUT_MIN_MS);
  });

  it('le réglage lent de NTP (500 ppm) entre deux mesures éloignées de 10 min n\'est pas un saut', () => {
    expect(sautEntre({ ecart: 0, a: 0 }, { ecart: 300, a: 600_000 })).toBe(0);
    expect(sautEntre({ ecart: 0, a: 0 }, { ecart: VECU, a: 600_000 })).toBe(VECU);
  });

  it('une mesure préemptée entre ses deux lectures monotones ne dit rien', () => {
    const lectures = [0, 500];
    expect(mesurer(() => 9000, () => lectures.shift()!)).toBeNull();
    expect(mesurer(() => 9000, () => 10)).toEqual({ ecart: 8990, a: 10 });
  });
});

describe('L1127 — la veille de cette machine (le vrai fil)', () => {
  it('voit les sauts de l\'heure murale, même quand le fil principal est bloqué par une commande', () => {
    const decalage = cases(), v = veillerHorloge({ decalage });
    try {
      expect(v.sauts()).toEqual([]);
      expect(v.inconnu()).toBeNull();
      // Le saut et son retour ont lieu tous deux pendant spawnSync : seule une mesure prise pendant la commande les voit.
      const aller = new Int32Array(decalage.buffer);
      Atomics.add(aller, 0, VECU);
      spawnSync('sleep', ['0.6']);
      Atomics.add(aller, 0, -VECU);
      expect(v.sauts().map((s) => Math.round(s / 100) * 100)).toEqual([VECU, -VECU]); // la mesure est à ±1 ms près
    } finally { v.arreter(); }
  });

  it('une horloge stable n\'est pas accusée', () => {
    const v = veillerHorloge({ decalage: cases() });
    try {
      v.sauts();
      spawnSync('sleep', ['1']);
      expect(v.sauts()).toEqual([]);
      expect(v.inconnu()).toBeNull();
    } finally { v.arreter(); }
  });

  it('l\'horloge de cette machine, stable ou non : les sauts dits sont ceux que l\'heure murale a faits', () => {
    // L1270 : jugé en événements, pas par un seuil sur une durée : le saut que la mesure du produit voit ici (une mesure préemptée est reprise, 0 :
    // horloge stable) est celui que la veille a dit, à 100 ms près comme plus haut.
    const v = veillerHorloge(), ici = () => { for (;;) { const m = mesurer(() => Date.now(), () => performance.now()); if (m) return m; } };
    try {
      v.sauts();
      const debut = ici();
      spawnSync('sleep', ['1']);
      const dits = v.sauts().reduce((a, b) => a + b, 0);
      expect(Math.round(dits / 100)).toBe(Math.round(sautEntre(debut, ici()) / 100));
      expect(v.inconnu()).toBeNull();
    } finally { v.arreter(); }
  });

  it('un fil lent à démarrer (machine chargée) : non surveillée tant qu\'il n\'a rien mesuré, surveillée ensuite', () => {
    const v = veillerHorloge({ decalage: cases() }), vraie = performance.now;
    try {
      let t = 0;
      performance.now = () => (t += 1500); // les 2 s d'attente passent avant la première mesure
      v.sauts();
      performance.now = vraie;
      expect(v.inconnu()).toBe('le fil de surveillance n\'a rien mesuré en 2 s');
      v.sauts();
      expect(v.inconnu()).toBeNull();
    } finally { performance.now = vraie; v.arreter(); }
  });

  /** Joue `corps` dans un node neuf qui a `v`, une vraie veille ; `argv` et `env` y préchargent un module. */
  const ailleurs = (corps: string, argv: string[] = [], env: Record<string, string> = {}) => spawnSync(process.execPath, [...argv, '--input-type=module', '-e',
    `import { veillerHorloge } from ${JSON.stringify(new URL('../scripts/horloge-machine.mjs', import.meta.url).href)};\nconst v = veillerHorloge();\n${corps}`],
  { encoding: 'utf8', timeout: 20_000, env: { ...process.env, NODE_OPTIONS: '', ...env } });

  it.each(['ligne de commande', 'NODE_OPTIONS'])('un module préchargé (%s) qui remplace Date.now ne trompe pas la veille', (voie) => {
    const pre = join(tempDir(), 'pre.mjs');
    writeFileSync(pre, 'let n = 0;\nDate.now = () => (n += 5000);\n'); // 5 s de plus à chaque lecture
    const corps = 'v.sauts(); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); console.log(v.sauts().filter((s) => s > 4000).length, v.inconnu());';
    const r = voie === 'NODE_OPTIONS' ? ailleurs(corps, [], { NODE_OPTIONS: `--import=${pre}` }) : ailleurs(corps, [`--import=${pre}`]);
    expect(r.stdout.trim(), r.stderr).toBe('0 null');
  });

  it('une veille jamais arrêtée ne retient pas le processus', () => {
    const r = ailleurs('v.sauts(); console.log("fini");');
    expect([r.status, r.stdout.trim()]).toEqual([0, 'fini']);
  });

  it('un fil arrêté : dit non surveillée, jamais stable', () => {
    const v = veillerHorloge();
    v.arreter();
    v.sauts();
    expect(v.inconnu()).toBe('le fil de surveillance n\'a rien mesuré en 2 s');
  });
});

/** Une veille dont le test donne les sauts. */
function fausse(sauts: number[], raison: string | null = null): VeilleHorloge & { arrets: number } {
  const v = { arrets: 0, sauts: () => [...sauts], inconnu: () => raison, arreter: () => { v.arrets++; } };
  return v;
}

describe('L1127 — ce que la porte en dit', () => {
  it('avant : au premier saut vu, une seule fois ; rouge : à chaque rouge ; rien sur une horloge stable', () => {
    const sauts: number[] = [], l: string[] = [], s = suivreHorloge('porte du run', fausse(sauts));
    s.avant((x) => l.push(x));
    expect(l).toEqual([]);
    expect(s.rouge()).toBe('');
    sauts.push(VECU);
    s.avant((x) => l.push(x));
    s.avant((x) => l.push(x));
    expect(l).toEqual([`porte du run : ${INSTABLE} : l'heure murale a sauté 1 fois (+2,4 s) par rapport à l'horloge monotone depuis le début de la porte — un test de minuterie peut être rouge sans défaut du code (L1127)`]);
    sauts.push(-VECU);
    expect(s.rouge()).toContain('a sauté 2 fois (+2,4 s, −2,4 s)');
    for (let i = 0; i < 8; i++) sauts.push(VECU);
    expect(s.rouge()).toContain('a sauté 10 fois (+2,4 s, −2,4 s, +2,4 s, +2,4 s, +2,4 s, …)');
  });

  it('ligneHorloge ne lit que la ligne écrite par la porte du run, pas une sortie de test qui la cite', () => {
    expect(ligneHorloge(suivreHorloge('porte du run', fausse([VECU])).rouge())).toBe('instable');
    expect(ligneHorloge(suivreHorloge('porte du run', fausse([], 'x')).rouge())).toBe('inconnu');
    expect(ligneHorloge(`AssertionError: expected '${INSTABLE}' to be ''`)).toBeNull();
    expect(ligneHorloge(INSTABLE)).toBeNull();
  });
});

/** Dépôt dont la porte est `test` ; `extra` complète porte: ; en copie jetable, ou `enPlace`. */
function projet(test: string, extra = '', enPlace = false): { repo: string; sha: string } {
  const repo = gitRepo();
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: ${test}\n${extra}verify:\n  inPlace: ${enPlace}\n`);
  writeFileSync(join(repo, 'gate.sh'), 'if [ -n "$1" ]; then echo " ✓ $*"; exit 0; fi\necho " FAIL  test/minuterie.test.ts > attend une seconde"\nexit 1\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');
  return { repo, sha: git(repo, 'rev-parse', 'HEAD') };
}

async function porte({ repo, sha }: { repo: string; sha: string }, horloge: () => VeilleHorloge, o: { fichiers?: string[]; env?: Record<string, string | undefined>; vu?: (x: string) => void } = {}) {
  const l: string[] = [], cfg = join(repo, 'cadence.yaml');
  const ctx = { repo, sha, config: readPorteConfig(cfg), verify: readVerifyConfig(cfg), out: (x: string) => { l.push(x); o.vu?.(x); }, horloge, ...(o.env ? { env: o.env } : {}) };
  const code = o.fichiers ? await verifyTests(ctx, o.fichiers) : await verifyGate(ctx);
  return { code, l };
}
const REJEU = '  testReplay: sh gate.sh {files}\n';

/** Suite de revue (.cadence/revues/cadence-L1127.md, Codex, défaut 1 : « pytest → saut +2400 ms → vitest → alerte ») : la porte en deux parties de cette
 * preuve, api verte pendant laquelle l'heure saute (`saut`, défaut : le fichier `drapeau`), puis front rouge. Chaque partie écrit son lancement dans le
 * journal où `vu` range aussi chaque ligne d'horloge reçue par l'utilisateur : `ordre()` est cette seule liste, dans l'ordre vécu. */
function deuxParties(extra = '', enPlace = false, saut?: string) {
  const journal = join(tempDir(), 'journal'), drapeau = `${journal}.saut`;
  const partie = (dir: string, run: string) => `\n    - { dir: ${dir}, run: 'echo "lancement ${dir}" >> ${journal}; ${run}' }`;
  const { repo } = projet(partie('api', saut ?? `touch ${drapeau}`) + partie('front', 'sh ../gate.sh'), extra, enPlace);
  for (const d of ['api', 'front']) { mkdirSync(join(repo, d)); writeFileSync(join(repo, d, 'garde'), ''); }
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'parties');
  const vu = (x: string) => { if (x.includes(INSTABLE)) appendFileSync(journal, 'alerte\n'); };
  return { repo, sha: git(repo, 'rev-parse', 'HEAD'), drapeau, vu, ordre: () => readFileSync(journal, 'utf8').trim().split('\n') };
}
/** L'ordre attendu : l'alerte entre les deux parties (avant le lancement de front), puis de nouveau sous le rouge de front. */
const ORDRE = ['lancement api', 'alerte', 'lancement front', 'alerte'];
const horlogeDe = (l: string[]) => l.flatMap((x, i) => (x.includes('horloge de la machine') ? [i] : []));

describe('L1127 — cadence verify --gate', () => {
  it.each([['en copie', false], ['en place', true]])('%s : dit avant les tests, puis sous le rouge ; le verdict reste rouge', async (_, enPlace) => {
    const v = fausse([VECU]), p = projet('sh gate.sh', '', enPlace);
    const { code, l } = await porte(p, () => v);
    expect(code).toBe(1);
    const [avant, sous] = horlogeDe(l), rouge = l.findIndex((x) => x.startsWith('✗ '));
    expect(l[avant!]).toBe(`verify --gate ${p.sha.slice(0, 7)} : ${INSTABLE} : l'heure murale a sauté 1 fois (+2,4 s) par rapport à l'horloge monotone depuis le début de la porte — un test de minuterie peut être rouge sans défaut du code (L1127)`);
    expect(avant).toBeLessThan(rouge);
    expect(sous).toBeGreaterThan(rouge);
    expect(l[sous!]).toContain('le rejouer une fois l\'horloge stable avant de le corriger');
    expect(v.arrets).toBe(1);
  });

  it.each([['en copie', false], ['en place', true]])('revue — porte locale en deux parties, %s : un saut pendant la première est dit avant le lancement de la seconde', async (_, enPlace) => {
    const p = deuxParties('', enPlace);
    const { code } = await porte(p, () => ({ sauts: () => (existsSync(p.drapeau) ? [VECU] : []), inconnu: () => null, arreter: () => {} }), { vu: p.vu });
    expect(code).toBe(1);
    expect(p.ordre()).toEqual(ORDRE);
  });

  it('--tests : dit de même', async () => {
    const { code, l } = await porte(projet('sh gate.sh', '  testReplay: "sh gate.sh; true {files}; exit 1"\n'), () => fausse([VECU]), { fichiers: ['gate.sh'] });
    expect(code).toBe(1);
    expect(horlogeDe(l)).toHaveLength(2);
  });

  it('un rouge vert au rejeu est excusé, et l\'horloge est dite à côté', async () => {
    const { code, l } = await porte(projet('sh gate.sh', REJEU), () => fausse([VECU]));
    expect(code).toBe(0);
    const i = l.findIndex((x) => x.startsWith('✓ ') && x.includes('verts rejoués seuls'));
    expect(l[i + 1]).toBe('  - test/minuterie.test.ts > attend une seconde');
    expect(l[i + 2]).toContain(INSTABLE);
  });

  it('horloge stable : rien, au rouge comme au vert ; non surveillée : dite au rouge seulement', async () => {
    const [stable, vert, inconnu, inconnuVert] = await Promise.all([
      porte(projet('sh gate.sh'), () => fausse([])), porte(projet('"true"'), () => fausse([])),
      porte(projet('sh gate.sh'), () => fausse([], 'fil refusé')), porte(projet('"true"'), () => fausse([], 'fil refusé')),
    ]);
    expect([stable.code, vert.code, inconnu.code, inconnuVert.code]).toEqual([1, 0, 1, 0]);
    expect([stable, vert, inconnuVert].flatMap((r) => horlogeDe(r.l))).toEqual([]);
    const dites = horlogeDe(inconnu.l).map((i) => inconnu.l[i]);
    expect(dites).toHaveLength(1);
    expect(dites[0]).toContain('horloge de la machine non surveillée (fil refusé)');
  });

  it('l\'échec réel : l\'heure saute pendant un test de minuterie, la vraie veille le nomme sous le rouge', async () => {
    const decalage = cases(), marque = join(tempDir(), 'parti');
    // Le test mesure 0,6 s à l'heure murale ; le saut (joué par le décalage de la veille et par l'heure que lit la commande) arrive pendant l'attente.
    const p = projet('sh minuterie.sh');
    writeFileSync(join(p.repo, 'minuterie.sh'), `echo parti > ${marque}\nsleep 0.6\necho " FAIL  test/minuterie.test.ts > 0,6 s attendues, 3,0 s lues"\nexit 1\n`);
    git(p.repo, 'add', '.');
    git(p.repo, 'commit', '-q', '-m', 'minuterie');
    const guet = setInterval(() => { if (existsSync(marque)) { clearInterval(guet); Atomics.add(decalage, 0, VECU); } }, 20);
    const { code, l } = await porte({ repo: p.repo, sha: git(p.repo, 'rev-parse', 'HEAD') }, () => veillerHorloge({ decalage }));
    clearInterval(guet);
    expect(code).toBe(1);
    expect(horlogeDe(l)).toHaveLength(1); // le saut n'était pas là avant la commande
    expect(l[horlogeDe(l)[0]!]).toContain('a sauté 1 fois (+2,4 s)');
  });
});

/** Joue le script de l'hôte `ms` ms avec `dansPath` en tête du PATH, puis ferme son entrée comme le fait un cadence mort ; rend sa sortie. */
async function hote(ms: number, dansPath: string): Promise<string> {
  const dossier = tempDir();
  const env = { ...process.env, PATH: `${dansPath}:${process.env.PATH}` };
  const f = spawn('sh', ['-c', scriptVeilleHote(`"${dossier}"`)], { env, stdio: ['pipe', 'pipe', 'inherit'] });
  let s = '';
  f.stdout.on('data', (d: Buffer) => (s += d.toString()));
  const fini = new Promise((r) => f.on('close', r));
  await Promise.race([attendre(ms), fini]);
  f.stdin.end();
  await fini; // la boucle tient la sortie : « close » attend sa fin ; une boucle qui ne finirait pas avec son entrée n'arrive jamais ici (délai du test, L1270)
  expect(existsSync(dossier)).toBe(true); // finie sans attendre le retrait du worktree
  return s;
}

/** Un `date` d'hôte : /proc/uptime plus une constante et `$(cat saut)` ms, stable même si l'horloge de cette machine ne l'est pas ; ou `corps`. */
/** Le saut lu par le faux `date`, remplacé d'un coup : lu entre la troncature et l'écriture, un fichier vide rendait `date` muet et la veille finissait (CI du 01-01, essai 5). */
function poser(saut: string, ms: string): void {
  writeFileSync(`${saut}.neuf`, ms);
  renameSync(`${saut}.neuf`, saut);
}
function fauxDate(dans: string, corps?: string): string {
  const saut = join(dans, 'saut');
  poser(saut, '0');
  writeFileSync(join(dans, 'date'), `#!/bin/sh\n${corps ?? `read -r a b < /proc/uptime; echo $((1765000000000 + \${a%.*}\${a#*.}0 + $(cat ${saut})))`}\n`);
  chmodSync(join(dans, 'date'), 0o755);
  return saut;
}

describe.skipIf(!existsSync('/proc/uptime'))('L1127 — le script joué sur l\'hôte', () => {
  it('horloge stable : veille, aucun saut', async () => {
    const bin = tempDir();
    fauxDate(bin);
    expect(lireVeilleHote(await hote(1500, bin))).toEqual({ sauts: [], inconnu: null });
  });

  it('le vrai date de cette machine est lu', async () => {
    expect(lireVeilleHote(await hote(1000, tempDir())).inconnu).toBeNull();
  });

  it('une mesure préemptée (0,4 s entre ses deux lectures) ne dit rien : ni veille ni saut', async () => {
    const bin = tempDir();
    fauxDate(bin, 'sleep 0.4; echo 1765000000000');
    expect(lireVeilleHote(await hote(1500, bin))).toEqual({ sauts: [], inconnu: AUCUNE_MESURE });
  });

  it('le worktree retiré, la boucle finit même si l\'entrée reste ouverte', async () => {
    const dossier = tempDir(), f = spawn('sh', ['-c', scriptVeilleHote(`"${dossier}"`)], { stdio: ['pipe', 'pipe', 'inherit'], detached: true });
    f.stdout.once('data', () => rmSync(dossier, { recursive: true }));
    const enfants = () => readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => {
      try { return readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1]!.split(' ')[2] === String(f.pid) && readFileSync(`/proc/${p}/cmdline`, 'utf8').startsWith('sh'); } catch { return false; }
    });
    await expect.poll(() => [existsSync(dossier), enfants().length], { timeout: 5000 }).toEqual([false, 2]); // restent le sh et son sous-shell, qui attendent la fin de l'entrée (cat) ; la boucle de mesure et son métronome ont fini
    f.stdin.end();
    await new Promise((r) => f.on('close', r));
  });

  it('un saut de +2,4 s puis son retour sont écrits, à la précision de /proc/uptime', async () => {
    const bin = tempDir(), saut = fauxDate(bin);
    setTimeout(() => poser(saut, String(VECU)), 1200);
    setTimeout(() => poser(saut, '0'), 2600);
    const { sauts, inconnu } = lireVeilleHote(await hote(4200, bin));
    expect(inconnu).toBeNull();
    expect(sauts).toHaveLength(2);
    expect(Math.abs(sauts[0]! - VECU)).toBeLessThan(150);
    expect(Math.abs(sauts[1]! + VECU)).toBeLessThan(150);
  });

  it('un date sans millisecondes (macOS écrit « 17336664003N ») : inconnu, jamais un saut', async () => {
    const bin = tempDir();
    fauxDate(bin, 'echo 17336664003N');
    expect(lireVeilleHote(await hote(3000, bin))).toEqual({ sauts: [], inconnu: 'date sans millisecondes' });
  });
});

/** Une vraie veille d'hôte, son script joué ici par sh comme le ferait ssh : entrée transmise, sortie suivie ; l'arrêt ferme l'entrée. */
function veilleIci(dansPath: string): Promise<VeilleHorloge> {
  return veilleHote((a) => new Promise((fini) => {
    const f = spawn('sh', ['-c', a.script], { env: { ...process.env, PATH: `${dansPath}:${process.env.PATH}` }, stdio: ['pipe', 'pipe', 'inherit'] });
    a.stdin.pipe(f.stdin);
    f.stdout.on('data', (d: Buffer) => a.suivre(d.toString()));
    a.arret.addEventListener('abort', () => f.stdin.end());
    f.on('close', () => fini({}));
  }), `"${tempDir()}"`);
}

describe.skipIf(!existsSync('/proc/uptime'))('revue L1127 — la mesure demandée à l\'hôte avant de lire ses sauts', () => {
  // Scénario de la revue de L1127 (défaut 2 ; pièce du lead, hors de ce dépôt) : un saut posé 100 ms avant la lecture était manqué 17 fois sur 20, la boucle de
  // l'hôte ne mesurant que toutes les 0,5 s.
  it('un saut arrivé 100 ms avant la lecture est vu, à chaque essai, à toute phase du pas de 0,5 s', async () => {
    const bin = tempDir(), saut = fauxDate(bin), v = await veilleIci(bin);
    try {
      for (let i = 1; i <= 8; i++) {
        await attendre(70 * i); // la phase dans le pas de l'hôte change à chaque essai
        poser(saut, String(i * VECU));
        await attendre(100);
        await v.mesurer!();
        expect(v.sauts(), `essai ${i}`).toHaveLength(i);
        expect(suivreHorloge('verify --gate abc1234, hôte machine', v).rouge()).toContain(`${INSTABLE} : l'heure murale a sauté ${i} fois`);
      }
      expect(v.inconnu()).toBeNull();
    } finally { v.arreter(); }
  });

  it('horloge stable : la mesure demandée ne dit aucun saut, et rend vite', async () => {
    const bin = tempDir();
    fauxDate(bin);
    // L1270 : « vite » sans seuil de temps : un `sleep` posé dans le PATH tient le pas de la boucle à 10 s, au-delà des 2 s d'attente d'une mesure
    // demandée ; une mesure qui attendrait le pas ne serait pas rendue, et l'horloge serait dite non surveillée.
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nPATH=/usr/bin:/bin exec sleep 10\n');
    chmodSync(join(bin, 'sleep'), 0o755);
    const v = await veilleIci(bin);
    try {
      for (let i = 0; i < 5; i++) { await v.mesurer!(); expect(v.inconnu(), `demande ${i + 1}`).toBeNull(); }
      expect([v.sauts(), v.inconnu()]).toEqual([[], null]);
    } finally { v.arreter(); }
  });

  it('un hôte qui ne rend pas la mesure demandée en 2 s : non surveillée, jamais stable ; surveillée dès qu\'il répond de nouveau', async () => {
    const demandes: string[] = [];
    let suivre = (_: string) => {};
    const v = await veilleHote((a) => { suivre = a.suivre; a.stdin.on('data', (d: Buffer) => demandes.push(d.toString())); a.suivre('veille\n'); return new Promise(() => {}); }, '"/x"');
    minuteriesSimulees();
    let rendue = false;
    const attente = v.mesurer!().then(() => { rendue = true; });
    await vi.advanceTimersByTimeAsync(1999);
    expect(rendue).toBe(false); // attendue jusqu'au bout des 2 s
    await vi.advanceTimersByTimeAsync(1);
    await attente;
    expect(demandes).toEqual(['1\n']);
    expect(suivreHorloge('verify --gate abc1234, hôte machine', v).rouge()).toContain('horloge de la machine non surveillée (l\'hôte n\'a pas rendu la mesure demandée en 2 s)');
    const suite = v.mesurer!();
    suivre('mesure 1\nsaut 2400\nmesu'); // la réponse à l'ancienne demande, puis la nouvelle coupée en deux paquets
    suivre('re 2\n');
    await suite;
    expect([v.inconnu(), v.sauts()]).toEqual([null, [VECU]]);
  });

  it('veille finie, ou hôte qui ne sait pas mesurer : rien n\'est demandé ni attendu', async () => {
    const demandes: string[] = [];
    minuteriesSimulees(); // aucune minuterie n'avance : une attente ne finirait pas
    const finie = await veilleHote((a) => { a.stdin.on('data', (d: Buffer) => demandes.push(d.toString())); a.suivre('veille\n'); return Promise.resolve({ lost: true }); }, '"/x"');
    const sans = await veilleHote((a) => { a.stdin.on('data', (d: Buffer) => demandes.push(d.toString())); a.suivre('inconnu date sans millisecondes\n'); return new Promise(() => {}); }, '"/x"');
    await finie.mesurer!();
    await sans.mesurer!();
    expect(vi.getTimerCount()).toBe(0);
    expect(demandes).toEqual([]);
    expect([finie.inconnu(), sans.inconnu()]).toEqual(['connexion de la veille perdue', 'date sans millisecondes']);
  });

  it('une veille qui finit pendant l\'attente la termine', async () => {
    let finir = (_: { lost?: boolean }) => {};
    const v = await veilleHote((a) => { a.suivre('veille\n'); return new Promise((r) => { finir = r; }); }, '"/x"');
    minuteriesSimulees();
    const attente = v.mesurer!();
    await vi.advanceTimersByTimeAsync(100);
    finir({ lost: true });
    await attente; // sans attendre les 2 s : aucune minuterie n'avance plus
    expect(vi.getTimerCount()).toBe(0);
    expect(v.inconnu()).toBe('connexion de la veille perdue');
  });

  it('mesureRendue : la plus haute demande servie, ligne entière seulement ; les réponses ne sont ni des sauts ni une raison', () => {
    expect(mesureRendue('veille\nmesure 2\nmesure 3\n')).toBe(3);
    expect(mesureRendue('veille\r\nmesure 3\r\n')).toBe(3); // terminal en \r\n
    expect(mesureRendue('veille\nmesure 3')).toBe(0); // pas encore finie : « mesure 31 » peut suivre
    expect(mesureRendue('la mesure 3 de la veille\nmesure\nmesure x\nsaut 3\n')).toBe(0);
    expect(mesureRendue('')).toBe(0);
    expect(lireVeilleHote('veille\nmesure 1\nsaut 2400\nmesure 2\n')).toEqual({ sauts: [VECU], inconnu: null });
  });

  it('suivreHorloge : une veille sans mesure à demander (celle de cette machine) est lue telle quelle', async () => {
    const s = suivreHorloge('porte du run', fausse([VECU]));
    await s.mesurer();
    expect(s.rouge()).toContain(INSTABLE);
  });
});

it('L1127 — lireVeilleHote : terminal en \\r\\n, ligne coupée, bannière de l\'hôte', () => {
  expect(lireVeilleHote('Bienvenue sur Big-Blue\r\nveille\r\nsaut 2400\r\nsaut -2400\r\n')).toEqual({ sauts: [2400, -2400], inconnu: null });
  expect(lireVeilleHote('')).toEqual({ sauts: [], inconnu: 'aucune mesure reçue' });
  expect(lireVeilleHote('le saut 2400 de la veille\n').sauts).toEqual([]);
  expect(lireVeilleHote('veille\nsaut 24').sauts).toEqual([]); // « 00 » pas encore arrivé
});

describe.skipIf(!existsSync('/proc/uptime'))('L1127 — porte déportée : l\'horloge de l\'hôte', () => {
  function deporte(test: string): { repo: string; sha: string; remote: FakeRemote; bin: string } {
    const remote = fakeRemote();
    return { ...projet(test, '  gate:\n    host: machine\n'), remote, bin: join(remote.dir, 'bin') };
  }
  const ici = () => { throw new Error('la veille de cette machine n\'a rien à dire de l\'hôte'); };
  /** Les processus de la veille encore en vie : leur commande cite /proc/uptime et le dossier de l'hôte. */
  const orphelins = (r: FakeRemote) => readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => {
    try { return readFileSync(`/proc/${p}/environ`, 'utf8').includes(`FAKE_DIR=${r.dir}`); } catch { return false; }
  });

  it('un saut de l\'hôte est dit avec son nom, sous le rouge ; rien ne reste sur l\'hôte', async () => {
    const p = deporte('sleep 3; sh gate.sh'), saut = fauxDate(p.bin);
    const t = setInterval(() => { if (p.remote.commands().some((c) => c.includes('sleep 3;'))) { clearInterval(t); setTimeout(() => poser(saut, String(VECU)), 1200); } }, 50);
    const { code, l } = await porte(p, ici, { env: p.remote.env });
    clearInterval(t);
    expect(code).toBe(1);
    expect(l.join('\n')).toMatch(new RegExp(`verify --gate ${p.sha.slice(0, 7)}, hôte machine : ${INSTABLE} : l'heure murale a sauté 1 fois \\(\\+2,\\d s\\)`));
    await expect.poll(() => orphelins(p.remote), { timeout: 5000 }).toEqual([]);
    expect(readdirSync(join(p.remote.home, '.cadence-gate')).length).toBe(1);
  });

  // Scénario de la revue de L1127 (défaut 2 ; pièce du lead, hors de ce dépôt) : le test fait sauter l'heure de l'hôte, attend 100 ms puis sort rouge.
  it.each([['verify --gate', 'echo 2400 > "$FAKE_DIR/bin/saut"; sleep 0.1; sh gate.sh', '', undefined],
    ['verify --tests', 'sh gate.sh', '  testReplay: \'echo 2400 > "$FAKE_DIR/bin/saut"; sleep 0.1; sh gate.sh; true {files}; exit 1\'\n', ['gate.sh']],
  ] as const)('revue — %s : un saut de l\'hôte 100 ms avant le rouge est nommé sous le rouge', async (_, test, rejeu, fichiers) => {
    const remote = fakeRemote(), p = { ...projet(test, `${rejeu}  gate:\n    host: machine\n`), remote, bin: join(remote.dir, 'bin') };
    fauxDate(p.bin);
    const { code, l } = await porte(p, ici, { env: p.remote.env, ...(fichiers ? { fichiers: [...fichiers] } : {}) });
    expect(code).toBe(1);
    const dites = horlogeDe(l).map((i) => l[i]!);
    expect(dites, l.join('\n')).toHaveLength(1); // le saut n'était pas là avant la commande
    expect(dites[0]).toMatch(new RegExp(`, hôte machine : ${INSTABLE} : l'heure murale a sauté 1 fois \\(\\+2,\\d s\\)`));
    expect(horlogeDe(l)[0]).toBeGreaterThan(l.findIndex((x) => x.startsWith('✗ ')));
  });

  // Scénario de la revue (Codex, défaut 1) : l'heure saute pendant le build ; l'alerte doit sortir avant que les tests soient lancés sur l'hôte, pas
  // rester avec les lignes des étapes, que la porte déportée tient jusqu'au verdict.
  it('revue — un saut pendant le build est dit avant que la commande de tests soit lancée sur l\'hôte', async () => {
    const remote = fakeRemote(), p = { ...projet('sleep 0.5; sh gate.sh', '  build: echo 2400 > "$FAKE_DIR/bin/saut"; sleep 0.1\n  gate:\n    host: machine\n'), remote, bin: join(remote.dir, 'bin') };
    fauxDate(p.bin);
    const lances: boolean[] = [], fini: boolean[] = [];
    const { code, l } = await porte(p, ici, { env: p.remote.env, vu: (x) => {
      if (!x.includes(INSTABLE)) return;
      lances.push(p.remote.commands().some((c) => c.includes('sh gate.sh')));
      fini.push(p.remote.commands().some((c) => c.includes('bin/saut')));
    } });
    expect(code).toBe(1);
    expect(fini).toEqual([true, true]); // dite deux fois : après le build, puis sous le rouge
    expect(lances).toEqual([false, true]);
    const [avant, sous] = horlogeDe(l), rouge = l.findIndex((x) => x.startsWith('✗ '));
    expect(l[avant!]).toMatch(new RegExp(`^verify --gate ${p.sha.slice(0, 7)}, hôte machine : ${INSTABLE} : l'heure murale a sauté 1 fois`));
    expect(avant).toBeLessThan(rouge);
    expect(sous).toBeGreaterThan(rouge);
  });

  it('revue — porte déportée en deux parties : un saut pendant la première est dit avant le lancement de la seconde sur l\'hôte', async () => {
    const remote = fakeRemote(), p = deuxParties('  gate:\n    host: machine\n', false, `echo ${VECU} > "$FAKE_DIR/bin/saut"; sleep 0.1`);
    fauxDate(join(remote.dir, 'bin'));
    const { code } = await porte(p, ici, { env: remote.env, vu: p.vu });
    expect(code).toBe(1);
    expect(remote.commands().filter((c) => c.includes('lancement'))).toHaveLength(2); // les deux parties ont bien été jouées sur l'hôte
    expect(p.ordre()).toEqual(ORDRE);
  });

  it('un rouge plus rapide que l\'ouverture du ssh de la veille : l\'horloge est surveillée, le rouge n\'en dit rien', async () => {
    const p = deporte('sh gate.sh');
    fauxDate(p.bin);
    // 0,3 s de latence pour le ssh de la veille, reconnu à /proc/uptime
    const ssh = join(p.bin, 'ssh');
    renameSync(ssh, `${ssh}.vrai`);
    writeFileSync(ssh, `#!/bin/sh\ncase "$*" in */proc/uptime*) sleep 0.3;; esac\nexec sh ${ssh}.vrai "$@"\n`);
    chmodSync(ssh, 0o755);
    const { code, l } = await porte(p, ici, { env: p.remote.env });
    expect(code).toBe(1);
    expect(horlogeDe(l).map((i) => l[i])).toEqual([]);
  });

  it('nettoyage de l\'hôte en échec : la veille finit avec la porte quand même', async () => {
    const p = deporte('"true"');
    p.remote.lose('kill -s KILL'); // le nettoyage, et lui seul
    const { l } = await porte(p, ici, { env: p.remote.env });
    expect(l.join('\n')).toContain('nettoyage de l\'hôte machine en échec');
    await expect.poll(() => orphelins(p.remote), { timeout: 5000 }).toEqual([]);
  });

  it('cadence tué net pendant la porte : ni la veille de l\'hôte ni son ssh ne restent', async () => {
    const p = deporte('sleep 2');
    const f = spawn(process.execPath, [join(testPackage(), 'bin/cadence.js'), 'verify', '--gate', '--sha', p.sha], { cwd: p.repo, env: p.remote.env as NodeJS.ProcessEnv, stdio: 'ignore' });
    await expect.poll(() => p.remote.commands().some((c) => c.includes('sleep 2')), { timeout: 20_000 }).toBe(true);
    f.kill('SIGKILL');
    // la commande de la porte finit d'elle-même (2 s) ; la veille, elle, ne finirait jamais
    await expect.poll(() => orphelins(p.remote), { timeout: 10_000 }).toEqual([]);
    const racine = join(p.remote.home, '.cadence-gate'), wt = join(racine, readdirSync(racine)[0]!, 'wt');
    expect(readdirSync(wt).filter((x) => !x.endsWith('.pid'))).toHaveLength(1); // finie sans nettoyage : le worktree est resté
  }, 40_000);

  it('hôte stable et porte verte : rien', async () => {
    const p = deporte('"true"');
    const { code, l } = await porte(p, ici, { env: p.remote.env });
    expect(code).toBe(0);
    expect(horlogeDe(l)).toEqual([]);
  });

  it('connexion de la veille perdue : le verdict de la porte tient, le rouge dit l\'horloge non surveillée', async () => {
    const p = deporte('sleep 1; sh gate.sh');
    p.remote.lose('/proc/uptime');
    const { code, l } = await porte(p, ici, { env: p.remote.env });
    expect(code).toBe(1);
    expect(l.join('\n')).toContain(`hôte machine : horloge de la machine non surveillée (connexion de la veille perdue)`);
    expect(l.join('\n')).not.toContain('rejouée en local');
  });

  it('veille finie en cours de porte sans connexion perdue (tuée sur l\'hôte) : non surveillée, jamais stable', async () => {
    let finir = (_: { lost?: boolean }) => {};
    const v = await veilleHote((a) => { a.suivre('veille\n'); return new Promise((r) => { finir = r; }); }, '"/x"');
    expect(v.inconnu()).toBeNull();
    finir({ lost: false });
    await expect.poll(() => v.inconnu()).toBe('veille arrêtée avant la fin de la porte');
  });
});
