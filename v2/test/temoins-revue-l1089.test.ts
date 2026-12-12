// Revue de L1089 (12-12, revue auto dc44f520 et second avis) : chaque défaut a son scénario ici, écrit d'après la revue.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bench, empreinte } from '../src/bench/cli.js';
import { depotGit } from '../src/bench/bilan.js';
import { complet } from '../src/bench/complet.js';
import { juger, relirePreuves, type SortieJugee } from '../src/bench/juges.js';
import { nonCommite } from '../src/bench/refus-complet.js';
import { PUBLIE, resteAJouer, statut } from '../src/bench/verdict.js';
import { chargerSequence } from '../src/sequence/sequence.js';
import type { Executeur } from '../src/session/claude.js';
import { causeEchec, memeSolution, preuveLue, solutionDeReference, solutionsCourantes, temoinsEnDefaut } from '../../scripts/temoins-calibrage.mjs';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const g = (cwd: string, ...a: string[]) => execFileSync('git', [...ID, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ecrire = (d: string, f: string, x: string) => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), x); };

describe('majeur 1 : le script des témoins est dans l\'empreinte du banc et dans le contrôle du non commité', () => {
  const depotV2 = () => {
    const d = dossierTemp('l1089-empreinte-');
    g(d, 'init', '-q'); ecrire(d, 'v2/src/a.ts', 'a'); ecrire(d, 'v2/briefs/b.md', 'b'); ecrire(d, 'v2/scripts/ecran.mjs', 'r'); ecrire(d, 'v2/scripts/perimetre.mjs', 'p');
    g(d, 'add', '.'); g(d, 'commit', '-qm', 'avant');
    return d;
  };
  it('un commit qui ne change que raison() du script change l\'empreinte (le banc complet rejoue) ; un autre script, non ; le bilan retrouve chaque commit', () => {
    const d = depotV2(); const [c0, e0] = [g(d, 'rev-parse', 'HEAD'), empreinte(d)];
    ecrire(d, 'scripts/temoins-calibrage.mjs', 'function raison() { return 1; }'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'témoins');
    const [c1, e1] = [g(d, 'rev-parse', 'HEAD'), empreinte(d)];
    ecrire(d, 'scripts/temoins-calibrage.mjs', 'function raison() { return 2; }'); g(d, 'commit', '-qam', 'fix(L1089): raison');
    const [c2, e2] = [g(d, 'rev-parse', 'HEAD'), empreinte(d)];
    ecrire(d, 'scripts/autre.mjs', 'x'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'autre');
    expect(new Set([e0, e1, e2]).size).toBe(3);
    expect(empreinte(d)).toBe(e2); // hors du code mesuré : même empreinte
    const dep = depotGit(d);
    expect([dep.commitDe(e0), dep.commitDe(e1), dep.commitDe(e2)]).toEqual([c0, c1, c2]); // e0 : le calcul d'avant L1089, toujours retrouvé
    expect(dep.commitsEntre(c1, c2)).toEqual([{ commit: `${c2.slice(0, 7)} fix(L1089): raison`, fichiers: ['scripts/temoins-calibrage.mjs'] }]);
  });
  it('le script modifié sans commit fait refuser le passage ; commité, plus', () => {
    const d = depotV2(); ecrire(d, 'scripts/temoins-calibrage.mjs', 'v1'); g(d, 'add', '.'); g(d, 'commit', '-qm', 't');
    expect(nonCommite(d)).toBeNull();
    ecrire(d, 'scripts/temoins-calibrage.mjs', 'v2');
    expect(nonCommite(d)).toMatch(/scripts\/temoins-calibrage\.mjs[\s\S]*\nM scripts\/temoins-calibrage\.mjs$/);
    g(d, 'commit', '-qam', 'v2');
    expect(nonCommite(d)).toBeNull();
    ecrire(d, 'scripts/autre.mjs', 'x');
    expect(nonCommite(d)).toBeNull(); // un script hors du banc ne bloque rien
  });
});

/** Une racine de banc avec la séquence s1, qui déclare une sortie, et sa source git (base, puis deux solutions possibles). */
function racineAvecSequence(): { r: string; src: string; base: string; sol1: string; sol2: string } {
  const r = dossierTemp('l1089-garde-'), src = join(r, 'src');
  mkdirSync(src); g(src, 'init', '-q', '-b', 'main'); g(src, 'commit', '-q', '--allow-empty', '-m', 'base');
  const base = g(src, 'rev-parse', 'HEAD');
  ecrire(src, 'sol.txt', '1'); g(src, 'add', '.'); g(src, 'commit', '-qm', 'sol1'); const sol1 = g(src, 'rev-parse', 'HEAD');
  ecrire(src, 'sol.txt', '2'); g(src, 'commit', '-qam', 'sol2'); const sol2 = g(src, 'rev-parse', 'HEAD');
  const d = join(r, 'sequences', 's1'), s = join(r, 'secrets', 'sequences', 's1');
  ecrire(d, 'e1/demande.md', 'x');
  ecrire(d, 'sequence.yaml', `projet: p\nsource: ${src}\nbase: ${base}\ninstall: "true"\ntests: "true"\nsuite_projet: { vitest_json: x <sortie>, build: "true" }
etapes:\n  - { k: 1, lot: L1, demande: e1/demande.md, pieces: [], taille: retouche }\n`);
  for (const f of ['c1.ts', 'reg.ts']) ecrire(s, f, 'x');
  ecrire(s, 'mesure.md', '## Écran\nnpm start\n');
  ecrire(s, 'sequence-secrets.yaml', `caches:\n  1: { fichiers: [c1.ts], commande: v1 }\nregression: { a_partir_de: 1, fichiers: [reg.ts], commande: vr }\nreference: ${sol1}\nsorties:\n  1: [cartouche à 3 h]\n`);
  writeFileSync(join(r, 'brief.md'), 'b');
  writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\ncadence-run:\n  modele: opus\n  brief: ${join(r, 'brief.md')}\n`);
  return { r, src, base, sol1, sol2 };
}
const reference = (r: string, sha: string) => {
  const f = join(r, 'secrets', 'sequences', 's1', 'sequence-secrets.yaml');
  ecrire(join(r, 'secrets', 'sequences', 's1'), 'sequence-secrets.yaml', execFileSync('sed', [`s/^reference: .*/reference: ${sha}/`, f], { encoding: 'utf8' }));
};

describe('second avis (majeur) : un vert jugé contre une autre solution de référence ne publie pas et se rejoue', () => {
  const l = (o: Record<string, unknown> = {}) => JSON.stringify({ date: '2026-11-30T10:00:00Z', empreinte: 'e1', candidat: 'cadence-run', reference: 'A', modele_candidat: 'opus',
    bancs: ['1-a', '3-b', '7-c'], hebdo: false, frais: 0, vert: true, rouges: [], ...o });
  const seq = (o: Record<string, unknown> = {}) => l({ type: 'sequence', sequence: 's1', run: 'r1', repetition: 1, repetitions: 1, bancs: ['s1'], ...o });
  const modeles = { 'cadence-run': 'opus', A: 'opus' }, now = new Date('2026-12-01T10:00:00Z');
  const ok = (h: string[], solutions?: Record<string, string | undefined>) => statut(h, now, 'e1', modeles, { ...PUBLIE, sequences: ['s1'], solutions }).publication_ok;
  it('garde : même sha que la référence courante, elle publie ; autre sha, vert d\'avant les témoins, ou séquence qui ne se charge plus : non', () => {
    const [x, y] = ['a'.repeat(40), 'b'.repeat(40)];
    expect(ok([l(), seq({ solution: x })], { s1: x })).toBe(true);
    expect(ok([l(), seq({ solution: x })], { s1: y })).toBe(false); // reference changée dans les secrets après le vert
    expect(ok([l(), seq()], { s1: x })).toBe(false); // jugé avant L1089, sans témoins
    expect(ok([l(), seq({ solution: x })], { s1: undefined })).toBe(false); // ne se charge plus : rien ne dit contre quoi
    expect(ok([l(), seq()], { s1: undefined })).toBe(true); // séquence sans sortie : rien à comparer
    expect(ok([l(), seq({ solution: x })])).toBe(true); // sans solutions fournies : la règle d'avant
    expect(ok([l(), seq({ solution: x }), seq({ run: 'r2', solution: y })], { s1: y })).toBe(true); // rejouée contre la nouvelle
  });
  it('reprise : la séquence jugée contre une autre solution est à rejouer, celle de la même solution non', () => {
    const [x, y] = ['a'.repeat(40), 'b'.repeat(40)];
    expect(resteAJouer([l(), seq({ solution: x })], 'e1', modeles, ['s1'], { s1: y })).toEqual({ court: false, sequences: ['s1'] });
    expect(resteAJouer([l(), seq({ solution: x })], 'e1', modeles, ['s1'], { s1: x })).toEqual({ court: false, sequences: [] });
  });
  it('memeSolution : vrai hors séquence et pour une séquence qui n\'est plus à la racine ; deux sha différents ne se confondent pas', () => {
    expect(memeSolution({ s1: 'x' }, { type: undefined })).toBe(true);
    expect(memeSolution({ s1: 'x' }, { type: 'sequence', sequence: 's2', solution: 'y' })).toBe(true);
    expect(memeSolution({ s1: 'x' }, { type: 'sequence', sequence: 's1', solution: 'x' })).toBe(true);
    expect(memeSolution({ s1: 'x' }, { type: 'sequence', sequence: 's1', solution: 'xx' })).toBe(false);
  });
  it('solutionsCourantes lit la référence résolue de chaque séquence ; une séquence qui ne se charge pas vaut undefined, sans lever', () => {
    const { r, sol1 } = racineAvecSequence();
    mkdirSync(join(r, 'sequences', 'cassee'));
    expect(solutionsCourantes(r, ['s1', 'cassee'], chargerSequence)).toEqual({ s1: sol1, cassee: undefined });
  });
  it('bench complet : reference changée dans les secrets après un vert, s1 se rejoue ; même référence, rien à rejouer', async () => {
    const { r, sol1, sol2 } = racineAvecSequence();
    writeFileSync(join(r, 'historique.jsonl'), `${[l(), seq({ solution: sol1 })].join('\n')}\n`);
    const jouer = async () => {
      const appels: string[] = [];
      const d = { bench: async (a: string[]) => { appels.push(a[0]); return 0; }, sequence: async (a: string[]) => { appels.push(a[0]); return 0; },
        bruit: async () => 0, prevol: async (p: string[]) => { appels.push(`prevol ${p.join(',')}`); return null; }, empreinte: () => 'e1' };
      const io = ioTest({ BENCH_ROOT: r, HOME: r });
      await complet([], io, d);
      return { appels, io };
    };
    const avant = await jouer();
    expect(avant.appels).toEqual(['statut', 'verifier-publication']);
    expect(avant.io.sortie[0]).toMatch(/rien à rejouer/);
    reference(r, sol2);
    const apres = await jouer();
    expect(apres.appels).toEqual(['prevol s1', 's1', 'statut']);
  });
  it('bench verifier-publication : la garde lit la référence courante de chaque séquence de la racine', async () => {
    const { r, sol1, sol2 } = racineAvecSequence();
    const repo = dossierTemp('l1089-repo-'); g(repo, 'init', '-q'); ecrire(repo, 'v2/src/a.ts', 'a'); ecrire(repo, 'v2/briefs/b.md', 'b'); g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'v2');
    const e = empreinte(repo);
    writeFileSync(join(r, 'historique.jsonl'), `${[l({ empreinte: e }), seq({ empreinte: e, solution: sol1 })].join('\n')}\n`);
    const garde = async () => { const io = ioTest({ BENCH_ROOT: r, HOME: r }); return { code: await bench(['verifier-publication'], io, repo), io }; };
    const vert = await garde();
    expect(vert.code).toBe(0);
    expect(vert.io.sortie[0]).toBe(`banc complet vert sur l'empreinte ${e}`);
    reference(r, sol2);
    const refus = await garde();
    expect(refus.code).toBe(1);
    expect(refus.io.sortie[0]).toMatch(/^publication refusée/);
  });
});

/** Faux juge de relecture : rend `verdicts` dans le fichier du brief et garde les preuves qu'il a lues. */
const relecteur = (verdicts: string[], lues: string[] = []): Executeur => (args) => {
  const p = args[args.indexOf('-p') + 1];
  lues.push(...[...p.matchAll(/Preuve : (.*)/g)].map((m) => m[1]));
  writeFileSync(/dans (\S+\.json)/.exec(p)![1], JSON.stringify({ verdicts }));
  return { stdout: JSON.stringify({ session_id: 'r1', total_cost_usd: 0, modelUsage: {} }), code: 0 };
};
const so = (verdict: 'oui' | 'non', preuve: string): SortieJugee => ({ i: 1, k: 1, sortie: 'cartouche à 3 h', verdict, preuve });

describe('second avis (majeur) : deux preuves égales aux blancs près sont une même preuve', () => {
  it('« A B » et « A  B » relues « non » puis « oui » : « non » des deux côtés, le témoin de la solution ne tient pas', () => {
    const lues: string[] = [];
    const rl = relirePreuves([[so('non', 'A B')], [so('oui', 'A  B')]], dossierTemp('preuves-'), 'opus', relecteur(['non', 'oui'], lues)) as SortieJugee[][];
    expect(lues).toEqual(['A B', 'A B']); // la relecture a lu deux preuves identiques
    expect(rl.map((l) => l[0].verdict)).toEqual(['non', 'non']);
    expect(temoinsEnDefaut({ vide: rl[0], reference: rl[1] }, 1)).toEqual(new Map([[1, 'solution de référence : non (A  B), attendu oui']]));
  });
  it('blancs de tête, de fin, tabulation et retour à la ligne aussi ; deux textes différents (« A B » et « AB ») gardent chacun leur verdict', () => {
    const rl = relirePreuves([[so('non', ' A\tB\n')], [so('oui', 'A B')]], dossierTemp('preuves-'), 'opus', relecteur(['non', 'oui'])) as SortieJugee[][];
    expect(rl.map((l) => l[0].verdict)).toEqual(['non', 'non']);
    const autre = relirePreuves([[so('non', 'A B')], [so('oui', 'AB')]], dossierTemp('preuves-'), 'opus', relecteur(['non', 'oui'])) as SortieJugee[][];
    expect(autre.map((l) => l[0].verdict)).toEqual(['non', 'oui']);
    expect(preuveLue('  a \n b  ')).toBe('a b');
  });
});

describe('mineur 2 : une référence écrite en chiffres est dite comme telle, pas « manquant »', () => {
  const src = () => { const d = dossierTemp('l1089-chiffres-'); g(d, 'init', '-q'); g(d, 'commit', '-q', '--allow-empty', '-m', 'b'); return d; };
  it('nombre et Infinity (YAML) : le message nomme la valeur lue et dit de la mettre entre guillemets ; absente ou vide : « manquant »', () => {
    const d = src();
    expect(solutionDeReference(d, 'HEAD', 1234567)).toEqual({ refus: 'écrit 1234567, que YAML lit comme un number et non comme un texte : le mettre entre guillemets (reference: "…")' });
    expect(solutionDeReference(d, 'HEAD', Infinity)).toMatchObject({ refus: expect.stringMatching(/^écrit Infinity, que YAML lit comme un number/) });
    for (const x of [undefined, null, '']) expect(solutionDeReference(d, 'HEAD', x)).toEqual({ refus: 'manquant' });
  });
  it('au chargement d\'une séquence : `reference: 1234567` refusé avec ce message, jamais « manquant »', () => {
    const { r } = racineAvecSequence();
    reference(r, '1234567');
    expect(() => chargerSequence(r, 's1')).toThrow(/« reference » de sequence-secrets\.yaml .*: écrit 1234567, que YAML lit comme un number/);
    expect(() => chargerSequence(r, 's1')).not.toThrow(/manquant/);
    reference(r, '"1234567"'); // entre guillemets : un texte, cherché comme commit
    expect(() => chargerSequence(r, 's1')).toThrow(/« 1234567 » n'est pas un commit de /);
  });
});

describe('mineur 3 : la cause donnée par git reste dans la raison quand la source devient illisible au moment du juge', () => {
  it('causeEchec garde toutes les lignes (Command failed, puis fatal: …), bornée', () => {
    expect(causeEchec('Command failed: git clone -q /s /t\nfatal: repository \'/s\' does not exist\n')).toBe('Command failed: git clone -q /s /t — fatal: repository \'/s\' does not exist');
    expect(causeEchec('install : voir x.log')).toBe('install : voir x.log');
    expect(causeEchec('x'.repeat(2000))).toHaveLength(600);
  });
  it('vrai preparer, source effacée avant le juge : non-juge.txt nomme le témoin et la cause de git', () => {
    const r = dossierTemp('l1089-source-'), src = join(r, 'source');
    mkdirSync(src); g(src, 'init', '-q', '-b', 'main'); g(src, 'commit', '-q', '--allow-empty', '-m', 'b'); const base = g(src, 'rev-parse', 'HEAD');
    ecrire(src, 's.txt', 's'); g(src, 'add', '.'); g(src, 'commit', '-qm', 's'); const sol = g(src, 'rev-parse', 'HEAD');
    const clones = { A: join(r, 'A'), C: join(r, 'C') };
    for (const c of Object.values(clones)) { mkdirSync(c); g(c, 'init', '-q', '-b', 'main'); g(c, 'commit', '-q', '--allow-empty', '-m', 'b'); }
    const dir = join(r, 'banc'), secrets = join(r, 'secrets'); ecrire(dir, 'demande.md', 'd'); ecrire(secrets, 'mesure.md', '## Écran\nx');
    const b = { id: 's', dir, secrets, projet: 't', source: join(r, 'disparue'), base: g(clones.A, 'rev-parse', 'HEAD'), install: 'true', tests: 'true', visible: false,
      taille: 'retouche' as const, frais: false, reponses: false };
    const dirEval = join(r, 'eval');
    expect(juger(b, clones, dirEval, 'opus', () => { throw new Error('aucun juge'); }, () => 0.2, '', { liste: [{ k: 1, sortie: 'x' }], temoins: { base, reference: sol } })).toBeNull();
    const raison = execFileSync('cat', [join(dirEval, 'non-juge.txt')], { encoding: 'utf8' });
    expect(raison).toMatch(/^témoin sans changement \(la base\) : Command failed: git clone .* — fatal: repository '.*disparue' does not exist/);
  });
});
