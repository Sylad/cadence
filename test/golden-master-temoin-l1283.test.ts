import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CAS } from '../scripts/golden-master-cas.mjs';
import { HORS_DES_CAS, casEnParallele, construirePaquet, ecarts, jouer, lireGolden, memesFichiers } from '../scripts/golden-master.mjs';
import { delaiSousCharge, tempDir } from './helpers.js';

// L1283 : R9 de golden-master-l1032.test.ts (les 373 cas rejoués à l'envers) dépassait ses 120 s sur le runner GitHub (gh run 50509022886, Node 24,
// 19-12 : 120 142 ms ; 57 837 à 116 033 ms sur les onze autres passages du 19-12 lus). Aucun cas n'est sauté ; un cas qui n'écrit rien n'est plus relevé par git (témoin),
// les cas partagent le code compilé par Node, et il s'en joue un par cœur. Données : le paquet du dépôt et test/golden/, l'enregistrement réel.
/** Un cas qui n'écrit rien, pas même l'index que `git status` rafraîchit (`suivant`, lui, le réécrit) : jamais relevé par git sans mutation. */
const LECTURE = 'lecture--outil-inconnu';
const FS = "const fs = process.getBuiltinModule('node:fs');";

describe('L1283 — golden master : témoin, cache de compilation, cas en parallèle', () => {
  let paquet = '';
  beforeAll(() => {
    paquet = construirePaquet(tempDir());
  }, delaiSousCharge(120_000));

  /** Une copie du paquet dont bin/cadence.js joue `code` juste avant la ligne `avant`. */
  const muter = (avant: string, code: string): string => {
    const copie = join(tempDir(), 'paquet-mute');
    cpSync(paquet, copie, { recursive: true, verbatimSymlinks: true });
    const f = join(copie, 'bin/cadence.js');
    const texte = readFileSync(f, 'utf8');
    expect(texte).toContain(avant);
    writeFileSync(f, texte.replace(avant, () => `  ${FS} ${code}\n${avant}`));
    return copie;
  };
  /** `code` joué, depuis le dossier du projet, par le cas LECTURE et lui seul : `cadence <outil inconnu>`. */
  const muterLecture = (code: string): string => muter('  io.err(`cadence : outil inconnu', code);

  it('une lecture n est pas relevée par git, une écriture l est ; les deux gardent le texte enregistré', async () => {
    const releves: string[] = [];
    const noms = [LECTURE, 'aide--raf-add', 'ecriture--add', 'ecriture--config-set', 'ecriture--lead-hold'];
    const joues = await jouer({ pkg: paquet, noms, releves });
    // `aide--raf-add` renvoie à l'aide générale : lecture--aide est jouée avec lui.
    const golden = lireGolden();
    expect(ecarts(Object.fromEntries([...noms, 'lecture--aide'].map((n) => [n, golden[n]])), joues)).toEqual([]);
    expect(releves.sort()).toEqual(['ecriture--add', 'ecriture--config-set', 'ecriture--lead-hold']);
  }, delaiSousCharge(60_000));

  // Chaque trace qu'une commande peut laisser dans le dossier de son cas fait relever le cas : le témoin ne vaut que pour un dossier intact.
  it.each([
    ['un fichier suivi modifié', "fs.appendFileSync('.cadence/raf.yaml', '# x\\n');", '== diff'],
    ['le seul bit exécutable d un fichier suivi', "fs.chmodSync('.cadence/raf.yaml', 0o755);", 'new mode 100755'],
    ['un fichier de .git', "fs.writeFileSync('.git/hooks/pre-push', 'x\\n');", '--- neuf : .git/hooks/pre-push'],
    ['une ref', "fs.writeFileSync('.git/refs/tags/neuf', fs.readFileSync('.git/refs/heads/main'));", '+ refs/tags/neuf'],
    ['un fichier du TMPDIR', "fs.writeFileSync(process.env.TMPDIR + '/x', 'x\\n');", '--- neuf : TMP/x'],
  ])('écriture vue : %s', async (_, code, attendu) => {
    const releves: string[] = [];
    const joues = await jouer({ pkg: muterLecture(code), noms: [LECTURE], releves });
    expect(joues[LECTURE]).toContain(attendu);
    expect(releves).toEqual([LECTURE]);
  }, delaiSousCharge(60_000));

  // Le témoin est relevé avant les cas ; la fixture change ensuite, sous l'écriture d'un cas : le cas suivant part d'une autre copie, relevée par git.
  it('fixture changée entre le témoin et un cas : ce cas est relevé par git et l écriture reste un écart', async () => {
    const releves: string[] = [];
    const pkg = muterLecture("fs.writeFileSync('../../../fixture/projet/intrus.txt', 'x\\n');");
    const joues = await jouer({ pkg, noms: [LECTURE, 'lecture--list'], paralleles: 1, releves });
    expect(joues[HORS_DES_CAS]).toContain('<RACINE>/fixture/projet/intrus.txt');
    expect(releves).toContain('lecture--list');
    expect(releves).not.toContain(LECTURE);
  }, delaiSousCharge(60_000));

  it('les cas partagent un cache de compilation de Node hors de leur racine, retiré à la fin', async () => {
    // Le cas écrit le chemin brut dans un fichier : sa sortie est normalisée (une version du paquet dans TMPDIR y devient `<version>`).
    const releve = join(tempDir(), 'cache.json');
    const dire = `const d = process.env.NODE_COMPILE_CACHE; fs.writeFileSync(${JSON.stringify(releve)}, JSON.stringify({ d, rempli: fs.readdirSync(d).length > 0 }));`;
    const joues = await jouer({ pkg: muterLecture(dire), noms: [LECTURE] });
    const { d, rempli } = JSON.parse(readFileSync(releve, 'utf8')) as { d: string; rempli: boolean };
    expect(isAbsolute(d)).toBe(true);
    expect(rempli).toBe(true);
    expect(existsSync(d), d).toBe(false);
    expect(joues[HORS_DES_CAS]).toBeUndefined();
  }, delaiSousCharge(60_000));

  it('un enfant détaché écrit après la fin de la commande, dans le répit : le cas est relevé et l écriture vue', async () => {
    const releves: string[] = [];
    const ecrire = 'setTimeout(() => require("node:fs").writeFileSync("tardif.txt", "x\\n"), 100)';
    const code = `process.getBuiltinModule('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(ecrire)}], { detached: true, stdio: 'ignore' }).unref();`;
    const joues = await jouer({ pkg: muterLecture(code), noms: [LECTURE], releves, repit: 4_000 });
    expect(joues[LECTURE]).toContain('--- neuf : tardif.txt');
    expect(releves).toEqual([LECTURE]);
  }, delaiSousCharge(60_000));

  it('témoin pas propre (l aide générale a écrit dans la fixture) : tout est relevé par git, l écriture se voit', async () => {
    const releves: string[] = [];
    const pkg = muter("  process.exitCode = await run(['help'], io);", "fs.writeFileSync('sale.txt', 'x\\n');");
    const joues = await jouer({ pkg, noms: [LECTURE], releves });
    expect(joues[LECTURE]).toContain('== fichiers neufs\n--- neuf : sale.txt');
    expect(releves).toEqual([LECTURE]);
  }, delaiSousCharge(60_000));

  // Chaque cas s'inscrit puis attend que casEnParallele() cas soient inscrits (20 s au plus) : joués par moins à la fois, ils ne s'attendent jamais.
  it('jouer joue par défaut casEnParallele() cas à la fois', async () => {
    const n = casEnParallele();
    const rendezVous = tempDir();
    // Un cas joue depuis `<racine golden-…>/cas-<nom>/travail/projet` : ces deux segments seuls sont lus, TMPDIR peut contenir `cas-`.
    const code = `const [racine, cas] = process.cwd().split('/').slice(-4); if (racine?.startsWith('golden-') && cas?.startsWith('cas-')) { const d = ${JSON.stringify(rendezVous)}; fs.writeFileSync(d + '/' + process.pid, '');`
      + ` const fin = performance.now() + 20_000; const la = () => fs.readdirSync(d).length >= ${n};`
      + ' while (!la() && performance.now() < fin) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);'
      + " if (!la()) fs.writeFileSync(d + '/seul', ''); }";
    const noms = CAS.filter((c) => c.nom.startsWith('aide--')).slice(0, n).map((c) => c.nom);
    await jouer({ pkg: muter('const [tool, ...args] = process.argv.slice(2);', code), noms });
    expect(readdirSync(rendezVous)).not.toContain('seul');
    expect(readdirSync(rendezVous).length).toBeGreaterThanOrEqual(n);
  }, delaiSousCharge(240_000));

  it('un cas par cœur, 8 au plus, 1 au moins : 4 sur le runner GitHub (4 cœurs), qui n en jouait que 2', () => {
    expect([1, 2, 4, 8, 32].map((c) => casEnParallele(c))).toEqual([1, 2, 4, 8, 8]);
  });

  it('memesFichiers : contenu, mode, lien, fichier en plus ou en moins', () => {
    const a = { f: { texte: 'x', exec: false }, l: { lien: 'f', exec: false } };
    expect(memesFichiers(a, structuredClone(a))).toBe(true);
    expect(memesFichiers(a, { ...a, f: { texte: 'y', exec: false } })).toBe(false);
    expect(memesFichiers(a, { ...a, f: { texte: 'x', exec: true } })).toBe(false);
    expect(memesFichiers(a, { ...a, l: { lien: 'g', exec: false } })).toBe(false);
    expect(memesFichiers(a, { ...a, g: { texte: '', exec: false } })).toBe(false);
    expect(memesFichiers(a, { f: a.f })).toBe(false);
    expect(memesFichiers(a, { f: a.f, g: a.l })).toBe(false);
  });
});
