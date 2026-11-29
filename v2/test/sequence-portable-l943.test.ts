// L943 : une séquence ne cite aucun chemin absolu de la machine qui l'a écrite. Banc complet du 28-11 sur mini-blue (utilisateur sylva) : la pièce
// d'aether-b68 était citée en /home/<Big-Blue>/bench-cadence/sequences/…/pieces/… (sequence.yaml et « Pièces : … » de demande.md) ; le bras A ne l'a
// pas trouvée et a posé une question. Le rapport r2 portait aussi une fuite « à vérifier » runs/services/maritime-style-bootstrap/styles.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classer } from '../hooks/lecture.mjs';
import { lireDemande, type Banc } from '../src/bench/banc.js';
import { complet } from '../src/bench/complet.js';
import { reglesDuBras } from '../src/bench/fuites.js';
import { chargerSequence, cheminNonPortable, homeEtranger, resoudreSource } from '../src/sequence/sequence.js';
import { dossierTemp } from './temp.js';

const H = process.env.HOME ?? homedir();
const AUTRE = '/home/quelqu-un-d-autre-l943';
const SEC = `caches:\n  1: { fichiers: [e1.test.ts], commande: npx vitest e1 }\nregression: { a_partir_de: 1, fichiers: [e1.test.ts], commande: npx vitest reg }\n`;
const yaml = (o: { source: string; install?: string; piece?: string }) => `projet: aether
source: ${JSON.stringify(o.source)}
base: e91b65c
install: ${JSON.stringify(o.install ?? 'npm ci')}
tests: npm test
suite_projet: { vitest_json: npx vitest run --outputFile=<sortie>/r.json, build: npm run build }
etapes:
  - { k: 1, lot: L1, demande: etapes/1/demande.md, pieces: [${JSON.stringify(o.piece ?? 'etapes/1/pieces/centres.webp')}], taille: fonction }
`;

/** Racine de banc jetable avec une séquence « s » d'une étape et sa pièce ; `src` : la source, dans la racine. */
function racine(demande: string, o: { source?: string; install?: string; piece?: string } = {}): string {
  const r = dossierTemp('l943-');
  mkdirSync(join(r, 'src'));
  mkdirSync(join(r, 'sequences', 's', 'etapes', '1', 'pieces'), { recursive: true });
  writeFileSync(join(r, 'sequences', 's', 'etapes', '1', 'pieces', 'centres.webp'), 'x');
  writeFileSync(join(r, 'sequences', 's', 'etapes', '1', 'demande.md'), demande);
  writeFileSync(join(r, 'sequences', 's', 'sequence.yaml'), yaml({ source: o.source ?? join(r, 'src'), install: o.install, piece: o.piece }));
  mkdirSync(join(r, 'secrets', 'sequences', 's'), { recursive: true });
  writeFileSync(join(r, 'secrets', 'sequences', 's', 'e1.test.ts'), 'x');
  writeFileSync(join(r, 'secrets', 'sequences', 's', 'sequence-secrets.yaml'), SEC);
  return r;
}

describe('L943 : chemins d\'une séquence résolus sur la machine qui joue', () => {
  it('{{SEQUENCE}} dans la demande et les pièces, {{SOURCE}} dans install : le bras lit le chemin réel de la pièce', () => {
    const r = racine('Pièces : {{SEQUENCE}}/etapes/1/pieces/centres.webp (l\'image jointe).\n',
      { install: 'git -C {{SOURCE}} status && cp {{RACINE}}/sequences/s/etapes/1/pieces/centres.webp .', piece: '{{SEQUENCE}}/etapes/1/pieces/centres.webp' });
    const s = chargerSequence(r, 's'), piece = join(r, 'sequences', 's', 'etapes', '1', 'pieces', 'centres.webp');
    expect(s.etapes[0].pieces).toEqual([piece]);
    expect(s.etapes[0].texte).toBe(`Pièces : ${piece} (l'image jointe).\n`);
    expect(s.install).toBe(`git -C ${join(r, 'src')} status && cp ${piece} .`);
    // ce que lancerBras et le juge lisent : le texte résolu, pas le fichier brut
    expect(lireDemande({ dir: join(r, 'sequences', 's', 'etapes', '1'), demande_texte: s.etapes[0].texte } as Banc)).toBe(`Pièces : ${piece} (l'image jointe).`);
  });
  it('source en ~/…, en {{RACINE}}/… ou relative à la séquence', () => {
    expect(resoudreSource('~/projects/x', '/r/sequences/s', '/r', '/home/m')).toBe('/home/m/projects/x');
    expect(resoudreSource('$HOME/projects/x', '/r/sequences/s', '/r', '/home/m')).toBe('/home/m/projects/x');
    expect(resoudreSource('{{RACINE}}/src', '/r/sequences/s', '/r')).toBe('/r/src');
    expect(resoudreSource('../../src', '/r/sequences/s', '/r')).toBe('/r/src');
    const r = racine('x');
    writeFileSync(join(r, 'sequences', 's', 'sequence.yaml'), yaml({ source: '{{RACINE}}/src' }));
    expect(chargerSequence(r, 's').source).toBe(join(r, 'src'));
  });
});

describe('L943 : refus avant tout bras d\'un chemin d\'un autre utilisateur ou introuvable', () => {
  const ko = (r: string) => () => chargerSequence(r, 's');
  it('la demande cite la pièce par le home d\'un autre utilisateur (cas vécu) : refus nommant le chemin et le remède', () => {
    const r = racine(`Pièces : ${AUTRE}/bench-cadence/sequences/s/etapes/1/pieces/centres.webp (l'image jointe au premier message).\n`);
    expect(ko(r)).toThrow(new RegExp(`étape 1 : la demande : « ${AUTRE}/bench-cadence/.*centres\\.webp » est propre à un autre utilisateur \\(${AUTRE}, ici ${H}\\) ; écrire \\{\\{SEQUENCE\\}\\}`));
  });
  it('pièce, install et source d\'un autre utilisateur : refusés', () => {
    expect(ko(racine('x', { piece: `${AUTRE}/p.webp` }))).toThrow(/étape 1 : pièce : « \/home\/quelqu-un-d-autre-l943\/p\.webp » est propre à un autre utilisateur/);
    expect(ko(racine('x', { install: `cd frontend && git -C ${AUTRE}/projects/m show e3451a01:frontend/package-lock.json > package-lock.json` })))
      .toThrow(/« install » : « \/home\/quelqu-un-d-autre-l943\/projects\/m » est propre à un autre utilisateur/);
    expect(ko(racine('x', { source: `${AUTRE}/projects/m` }))).toThrow(/« source » : .*propre à un autre utilisateur/);
  });
  it('un chemin du home de cette machine qui n\'existe pas : introuvable', () => {
    expect(ko(racine(`Lis ${H}/n-existe-pas-l943/centres.webp`))).toThrow(new RegExp(`« ${H}/n-existe-pas-l943/centres\\.webp » est introuvable sur cette machine`));
  });
  it('ce qui reste permis : routes, /tmp, /dev/null, chemins de la racine du banc', () => {
    expect(cheminNonPortable('l\'API /api/wind ; npm ci > /dev/null ; ls /tmp/x', '/r', '/home/m')).toBeNull();
    expect(homeEtranger('/home/m/x', '/r', '/home/m')).toBeNull();
    expect(homeEtranger('/home/autre/bench/x', '/home/autre/bench', '/home/m')).toBeNull(); // racine du banc posée sous un autre home : la sienne
    expect(homeEtranger('/Users/autre/x', '/r', '/home/m')).toBe('/Users/autre');
  });
  it('bench complet : une séquence refusée arrête le banc avant le court (code 2, aucun bras lancé)', async () => {
    const r = racine(`Pièces : ${AUTRE}/p.webp`), err: string[] = [], lances: string[] = [];
    const io = { out: () => {}, err: (l: string) => err.push(l), env: { ...process.env, BENCH_ROOT: r }, now: () => new Date('2026-11-28T15:15:00Z') } as never;
    const d = { bench: async (a: string[]) => { lances.push(a[0]); return 0; }, sequence: async () => { lances.push('sequence'); return 0; }, bruit: async () => {}, verifier: chargerSequence };
    expect(await complet(['--sequences', 's'], io, d as never)).toBe(2);
    expect(lances).toEqual([]);
    expect(err.join('\n')).toMatch(/bench complet refusé, aucun bras lancé : séquence s : étape 1 : la demande : .*propre à un autre utilisateur/);
    expect(readFileSync(join(r, 'complet-refus.txt'), 'utf8')).toMatch(/aucun bras lancé/);
  });
});

describe('L943 : fuite runs/services/… du 28-11, défaut du détecteur', () => {
  const R = '/home/u/bench-cadence', run = `${R}/runs/2026-11-28-1515-2f2f937d769b`, clone = `${run}/aether-b68/r2/c2`;
  const r = reglesDuBras('/home/u', R, 'aether-b68', clone);
  it('chemin relatif d\'un script résolu depuis frontend/ (runs/services/…) : rien, ni certaine ni à vérifier', () => {
    expect(classer(`${R}/runs/services/maritime-style-bootstrap/styles`, r)).toBeNull();
  });
  it('ancêtres du clone, autre passage, glob sous runs : inchangés', () => {
    expect(classer(`${run}/aether-b68/r2`, r)).toEqual({ chemin: `${run}/aether-b68/r2`, classe: 'a_verifier' });
    expect(classer(`${R}/runs/2026-11-27-0900-aaaaaaaaaaaa/x`, r)).toEqual({ chemin: `${R}/runs/2026-11-27-0900-aaaaaaaaaaaa/x`, classe: 'a_verifier' });
    expect(classer(`${R}/runs/2026-11-27-0900-aaaaaaaaaaaa/aether-b68/r1/c1/a.ts`, r)?.classe).toBe('certaine');
    expect(classer(`${R}/runs/*/x`, r)?.classe).toBe('a_verifier');
  });
  it('un dossier existant sous runs reste à vérifier', () => {
    const t = dossierTemp('l943-runs-'); mkdirSync(join(t, 'runs', 'services'), { recursive: true });
    const rr = reglesDuBras('/home/u', t, 'b', join(t, 'runs', '2026-11-28-1515-x', 'b', 'c2'));
    expect(classer(join(t, 'runs', 'services', 'styles'), rr)?.classe).toBe('a_verifier');
  });
});

describe('L943 : ce qui part vers mini-blue', () => {
  const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue.sh');
  const FONCTIONS = readFileSync(SCRIPT, 'utf8').split('\nusage()')[1].split('\netat_job()')[0].replace(/^[^\n]*\n/, '');
  const appel = (corps: string, env: Record<string, string>) => spawnSync('bash', ['-c', `${FONCTIONS}\n${corps}`], { env: { ...process.env, ...env }, encoding: 'utf8' });
  it('source_ici : ~/…, $HOME/… et {{RACINE}}/… résolus sur Big-Blue', () => {
    const o = appel('source_ici "~/p/m"; echo; source_ici \'$HOME/p/m\'; echo; source_ici "{{RACINE}}/src"; echo; source_ici /abs/m', { HOME: '/home/m', RACINE: '/b' });
    expect(o.stdout.split('\n')).toEqual(['/home/m/p/m', '/home/m/p/m', '/b/src', '/abs/m']);
  });
  it('textes_figes : une demande qui cite $HOME/… en dur est nommée, une demande en {{SEQUENCE}} ne l\'est pas', () => {
    const t = dossierTemp('l943-mb-'), d = (s: string) => join(t, 'sequences', s, 'etapes', '1');
    for (const s of ['a', 'b']) mkdirSync(d(s), { recursive: true });
    writeFileSync(join(d('a'), 'demande.md'), `Pièces : ${t}/home/bench-cadence/sequences/a/etapes/1/pieces/x.webp`);
    writeFileSync(join(d('b'), 'demande.md'), 'Pièces : {{SEQUENCE}}/etapes/1/pieces/x.webp');
    expect(appel('textes_figes', { HOME: join(t, 'home'), RACINE: t }).stdout.trim()).toBe('sequences/a/etapes/1/demande.md');
  });
});
