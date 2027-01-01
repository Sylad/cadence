import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copiesTenues, noterTenues } from '../scripts/copies-tenues.mjs';
import { tempDir } from './helpers.js';

// L1389. Les noms de copies sont ceux du cas vécu du 01-01, 14 h 07 (.cadence/raf.yaml, note du lot L1389) et des commits voisins du dépôt ;
// les lignes de commande, celles que bin/cadence.js et bin/raf.js reçoivent du PATH. Vrais processus, vraie bascule de lien.
const [A, B, C] = ['c85c1b6f4a99', '815a0f88e000', '417cedad96a3'];

const lances: ChildProcess[] = [];
afterEach(() => { for (const p of lances.splice(0)) p.kill('SIGKILL'); });

/** Une racine de service : trois copies dont bin/cadence.js attend, le lien `service`, les liens du PATH. */
function racine(root = join(tempDir(), 'share')) {
  const releases = join(root, 'releases'), bin = join(dirname(root), 'bin');
  for (const c of [A, B, C]) {
    mkdirSync(join(releases, c, 'bin'), { recursive: true });
    for (const n of ['cadence', 'raf']) writeFileSync(join(releases, c, 'bin', `${n}.js`), `#!/usr/bin/env node\nconsole.log('${c}');\nsetTimeout(() => {}, 60_000);\n`, { mode: 0o755 });
  }
  mkdirSync(bin, { recursive: true });
  const servir = (c: string) => { symlinkSync(join(releases, c), join(root, 'service.tmp')); renameSync(join(root, 'service.tmp'), join(root, 'service')); };
  servir(A);
  for (const n of ['cadence', 'raf']) symlinkSync(join(root, 'service', 'bin', `${n}.js`), join(bin, n));
  return { root, releases, bin, servir };
}
type Racine = ReturnType<typeof racine>;

/** Lance une commande et attend qu'elle dise la copie qu'elle a chargée. */
async function lancer(commande: string, args: string[], cwd?: string) {
  const p = spawn(commande, args, { stdio: ['ignore', 'pipe', 'inherit'], cwd });
  lances.push(p);
  const chargee = await new Promise<string>((r) => { p.stdout!.once('data', (d: Buffer) => r(String(d).trim())); });
  return { p, chargee };
}
const tuer = (p: ChildProcess) => new Promise<void>((r) => { p.once('exit', () => r()); p.kill('SIGKILL'); });
/** La bascule telle que mettreEnService la fait : note, lien, note. */
function basculer(r: Racine, ancienne: string, nouvelle: string) {
  const o = { root: r.root, releases: r.releases, ancienne, nouvelle, servieDepuis: 0 };
  noterTenues(o);
  r.servir(nouvelle);
  noterTenues({ ...o, apres: true });
}
const notes = (r: Racine) => (existsSync(join(r.root, 'tenues')) ? readdirSync(join(r.root, 'tenues')) : []);

// Toujours joué, même sans /proc : un fichier entièrement sauté ne s'inscrit pas au journal L1003 et refuse la publication (R7, fichiers-joues-l1003).
it('la note laissée par un démarrage précédent de la machine ne tient rien et est retirée (L1389)', () => {
  const root = tempDir(), note = join(root, 'tenues', `${process.pid}-1-00000000-0000-0000-0000-000000000000.json`);
  mkdirSync(dirname(note), { recursive: true });
  writeFileSync(note, JSON.stringify({ copies: [A], commande: 'x' }));
  expect([...copiesTenues(root)]).toEqual([]);
  expect(existsSync(note)).toBe(false);
});

// Sans processus vivant à lire : joué aussi là où /proc n'existe pas (L1393, R7 de test/fichiers-joues-l1003.test.ts). Les noms de notes ont la forme que
// noterTenues écrit, `<pid>-<départ>-<boot>.json`, et `.<nom>.<pid>` pour sa copie en cours d'écriture ; l'identifiant de démarrage est d'une autre machine.
describe('les notes des copies tenues, sans processus vivant (L1389)', () => {
  const MORTE = '4242-987654-00000000-0000-0000-0000-000000000000.json';
  const poser = (root: string, nom: string, texte: string) => { mkdirSync(join(root, 'tenues'), { recursive: true }); writeFileSync(join(root, 'tenues', nom), texte); };

  it('sans dossier tenues : aucune copie tenue, et rien n\'est créé', () => {
    const root = tempDir();
    expect(copiesTenues(root)).toEqual(new Set());
    expect(readdirSync(root)).toEqual([]);
  });

  it('la note d\'un processus mort est retirée, illisible ou non, sans lever ni rien tenir', () => {
    const root = tempDir();
    for (const texte of ['{"copies":', JSON.stringify({ copies: [A], commande: '0123456789abcdef' })]) {
      poser(root, MORTE, texte);
      expect(copiesTenues(root)).toEqual(new Set());
      expect(readdirSync(join(root, 'tenues'))).toEqual([]);
    }
  });

  it('un fichier de nom étranger n\'est ni lu ni retiré : copie en cours d\'écriture, autre fichier', () => {
    const root = tempDir(), noms = [`.${MORTE}.4243`, 'LISEZMOI.md', 'x-1-y.json'];
    for (const n of noms) poser(root, n, JSON.stringify({ copies: [A] }));
    expect(copiesTenues(root)).toEqual(new Set());
    expect(readdirSync(join(root, 'tenues')).sort()).toEqual([...noms].sort());
  });
});

// Joué partout, sans /proc : un fichier dont tous les tests sont sautés compte « non joué » (L1003, R7).
it('aucun processus passé par le lien, aucune note : aucune copie tenue, et un fichier qui n\'est pas une note reste en place', () => {
  const r = racine();
  basculer(r, A, B);
  expect(notes(r)).toEqual([]);
  expect(copiesTenues(r.root).size).toBe(0);
  mkdirSync(join(r.root, 'tenues'));
  writeFileSync(join(r.root, 'tenues', 'lisez-moi.txt'), A);
  expect(copiesTenues(r.root).size).toBe(0);
  expect(notes(r)).toEqual(['lisez-moi.txt']);
});

describe.skipIf(!existsSync('/proc/self/stat'))('la copie de cadence qu\'un processus vivant a chargée (L1389)', () => {
  it.each([
    ['cadence', ['run', 'Lot L1389 : Lire le lot au plan', '--lot', 'L1389']],
    ['cadence', ['verify', '--gate', '--sha', 'HEAD']],
    ['cadence', ['moteur', 'passe']],
    ['cadence', ['salle']],
    ['raf', ['list']],
  ])('%s %j : sa copie est tenue après chaque bascule, puis rendue dès qu\'il est tué', async (bin, args) => {
    const r = racine(), { p, chargee } = await lancer(join(r.bin, bin), args);
    expect(chargee).toBe(A);
    basculer(r, A, B);
    basculer(r, B, C);
    expect(copiesTenues(r.root)).toContain(A);
    await tuer(p);
    expect([...copiesTenues(r.root)]).toEqual([]);
    expect(notes(r)).toEqual([]);
  });

  it('deux processus partis de part et d\'autre d\'une bascule tiennent chacun leur copie', async () => {
    const r = racine(), premier = await lancer(join(r.bin, 'cadence'), ['run', 'x']);
    basculer(r, A, B);
    const second = await lancer(join(r.bin, 'cadence'), ['run', 'x']);
    expect([premier.chargee, second.chargee]).toEqual([A, B]);
    basculer(r, B, C);
    await tuer(premier.p);
    expect([...copiesTenues(r.root)].sort()).toEqual([B, C].sort()); // jeune à la bascule : B, et C par prudence
    await tuer(second.p);
    expect(copiesTenues(r.root).size).toBe(0);
  });

  it('tué mais pas encore relevé par son parent (zombie) : il ne tient plus rien', async () => {
    const r = racine();
    // le parent lance cadence, dit son pid, puis ne relève jamais ses enfants
    const parent = spawn('bash', ['-c', `"${join(r.bin, 'cadence')}" run x & echo pid $!; exec sleep 60`], { stdio: ['ignore', 'pipe', 'inherit'] });
    lances.push(parent);
    let sortie = '';
    await new Promise<void>((ok) => { parent.stdout!.on('data', (d: Buffer) => { sortie += d; if (sortie.includes(A) && /pid \d+/.test(sortie)) ok(); }); });
    const pid = Number(/pid (\d+)/.exec(sortie)![1]);
    basculer(r, A, B);
    expect(copiesTenues(r.root)).toContain(A);
    process.kill(pid, 'SIGKILL');
    const etat = () => readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1][0];
    for (let i = 0; i < 200 && etat() !== 'Z'; i++) await new Promise((ok) => setTimeout(ok, 10));
    expect(etat()).toBe('Z');
    expect(copiesTenues(r.root).size).toBe(0);
  });

  it('un pid repris, ou le même après un redémarrage, n\'est pas le processus noté', async () => {
    const r = racine(), { p } = await lancer(join(r.bin, 'cadence'), ['run', 'x']);
    basculer(r, A, B);
    const [nom] = notes(r), m = /^(\d+)-(\d+)-(.+)\.json$/.exec(nom)!, d = join(r.root, 'tenues');
    expect(Number(m[1])).toBe(p.pid);
    renameSync(join(d, nom), join(d, `${m[1]}-${Number(m[2]) - 1}-${m[3]}.json`));
    expect(copiesTenues(r.root).size).toBe(0);
    basculer(r, B, C); // noté de nouveau, sous son vrai nom
    renameSync(join(d, notes(r)[0]), join(d, `${m[1]}-${m[2]}-00000000-0000-0000-0000-000000000000.json`));
    expect(copiesTenues(r.root).size).toBe(0);
    expect(notes(r)).toEqual([]);
  });

  it('parti juste avant la bascule, après la première lecture : les deux copies possibles sont tenues', async () => {
    const r = racine(), o = { root: r.root, releases: r.releases, ancienne: A, nouvelle: B, servieDepuis: 0 };
    noterTenues(o);
    const { chargee } = await lancer(join(r.bin, 'cadence'), ['run', 'x']);
    r.servir(B);
    noterTenues({ ...o, apres: true });
    expect(chargee).toBe(A);
    expect([...copiesTenues(r.root)].sort()).toEqual([A, B].sort());
  });

  it('plus vieux que la copie servie et jamais noté (bascule faite par une version d\'avant L1389) : copie inconnue, toutes sont tenues', async () => {
    const r = racine(), { chargee } = await lancer(join(r.bin, 'cadence'), ['run', 'x']);
    r.servir(B); // sans note
    noterTenues({ root: r.root, releases: r.releases, ancienne: B, nouvelle: C, servieDepuis: Date.now() + 5000 });
    expect(chargee).toBe(A);
    expect([...copiesTenues(r.root)].sort()).toEqual([A, B, C].sort());
  });

  it('lancé par un chemin relatif, ou sous une racine atteinte par un lien : vu aussi ; un chemin direct ou sans rapport n\'est pas noté', async () => {
    const vraie = tempDir(), alias = join(tempDir(), 'alias');
    symlinkSync(vraie, alias);
    const r = racine(join(alias, 'share'));
    const relatif = await lancer(process.execPath, ['../share/service/bin/cadence.js', 'verify', '--gate'], r.bin);
    const direct = await lancer(process.execPath, [join(realpathSync(r.releases), A, 'bin', 'cadence.js'), 'run', 'x']);
    expect([relatif.chargee, direct.chargee]).toEqual([A, A]);
    basculer(r, A, B);
    expect(notes(r).map((n) => Number(n.split('-')[0]))).toEqual([relatif.p.pid]); // le chemin direct nomme sa copie : la purge le lit seule
    expect(copiesTenues(r.root)).toContain(A);
  });

  it('`node cadence` tapé dans le dossier des liens, sans aucun « / » : vu aussi', async () => {
    const r = racine(), { chargee } = await lancer(process.execPath, ['cadence', 'run', 'x'], r.bin);
    expect(chargee).toBe(A);
    basculer(r, A, B);
    expect(copiesTenues(r.root)).toContain(A);
  });

  it('un lanceur noté qui devient cadence par exec, même pid et même départ : la copie chargée ensuite est tenue aussi', async () => {
    const r = racine(), go = join(r.root, 'go');
    const p = spawn('bash', ['-c', 'echo pret; while [ ! -f "$1" ]; do sleep 0.05; done; shift; exec "$@"', '_', go, join(r.bin, 'cadence'), 'run', 'x'], { stdio: ['ignore', 'pipe', 'inherit'] });
    lances.push(p);
    const dit = () => new Promise<string>((ok) => { p.stdout!.once('data', (d: Buffer) => ok(String(d).trim())); });
    expect(await dit()).toBe('pret');
    basculer(r, A, B);
    const charge = dit();
    writeFileSync(go, '');
    expect(await charge).toBe(B);
    const note = () => JSON.parse(readFileSync(join(r.root, 'tenues', notes(r)[0]), 'utf8')) as { copies: string[] };
    writeFileSync(join(r.root, 'tenues', notes(r)[0]), JSON.stringify({ ...note(), copies: [A] })); // noté depuis plus de 60 s : A seule
    basculer(r, B, C);
    expect(notes(r)).toHaveLength(1);
    expect([...copiesTenues(r.root)]).toEqual(expect.arrayContaining([A, B]));
  });

  it('note illisible : elle lève en nommant le fichier tant que le processus vit, et part avec lui', async () => {
    const r = racine(), { p } = await lancer(join(r.bin, 'cadence'), ['run', 'x']);
    basculer(r, A, B);
    const f = join(r.root, 'tenues', notes(r)[0]);
    writeFileSync(f, '{"copies":');
    expect(() => copiesTenues(r.root)).toThrow(`note illisible du processus vivant ${p.pid} : ${f}`);
    await tuer(p);
    expect(copiesTenues(r.root).size).toBe(0);
    rmSync(join(r.root, 'tenues'), { recursive: true });
    expect(copiesTenues(r.root).size).toBe(0); // aucune note : rien à tenir
  });
});
