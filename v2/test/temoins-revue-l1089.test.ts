// Revue de L1089 (12-12, revue auto dc44f520 et second avis) : chaque défaut a son scénario ici, écrit d'après la revue.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bench, empreinte } from '../src/bench/cli.js';
import { classerPassage, depotGit, type Passage } from '../src/bench/bilan.js';
import { complet } from '../src/bench/complet.js';
import { juger, relirePreuves, type SortieJugee } from '../src/bench/juges.js';
import { nonCommite } from '../src/bench/refus-complet.js';
import { PUBLIE, resteAJouer, statut } from '../src/bench/verdict.js';
import { chargerSequence } from '../src/sequence/sequence.js';
import type { Executeur } from '../src/session/claude.js';
import { causeEchec, codeFinal, ligneDuPassage, MAX_CAUSE, memeSolution, preuveLue, reprisPerimes, solutionDeReference, solutionsCourantes, temoinsEnDefaut } from '../../scripts/temoins-calibrage.mjs';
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
/** s1 sans sortie déclarée (ni `reference`) : rien à calibrer. */
const sansSortie = (r: string) => ecrire(join(r, 'secrets', 'sequences', 's1'), 'sequence-secrets.yaml', 'caches:\n  1: { fichiers: [c1.ts], commande: v1 }\nregression: { a_partir_de: 1, fichiers: [reg.ts], commande: vr }\n');
const reference = (r: string, sha: string) => {
  const f = join(r, 'secrets', 'sequences', 's1', 'sequence-secrets.yaml');
  ecrire(join(r, 'secrets', 'sequences', 's1'), 'sequence-secrets.yaml', execFileSync('sed', [`s/^reference: .*/reference: ${sha}/`, f], { encoding: 'utf8' }));
};

describe('second avis (majeur) : un vert jugé contre une autre solution de référence ne publie pas et se rejoue', () => {
  const l = (o: Record<string, unknown> = {}) => JSON.stringify({ date: '2026-11-30T10:00:00Z', empreinte: 'e1', candidat: 'cadence-run', reference: 'A', modele_candidat: 'opus',
    bancs: ['1-a', '3-b', '7-c'], hebdo: false, frais: 0, vert: true, rouges: [], ...o });
  const B = 'c'.repeat(40); // la base des témoins
  const seq = (o: Record<string, unknown> = {}) => l({ type: 'sequence', sequence: 's1', run: 'r1', repetition: 1, repetitions: 1, bancs: ['s1'], ...o });
  const modeles = { 'cadence-run': 'opus', A: 'opus' }, now = new Date('2026-12-01T10:00:00Z');
  /** Ce contre quoi une séquence est jugée, tel que `solutionsCourantes` le rend : solution et base (seconde revue). */
  const sur = (solution: string, base = B) => `${solution} sur ${base}`;
  const ok = (h: string[], solutions?: Record<string, string | undefined | null>) => statut(h, now, 'e1', modeles, { ...PUBLIE, sequences: ['s1'], solutions }).publication_ok;
  it('garde : même sha que la référence courante, elle publie ; autre sha, vert d\'avant les témoins, ou séquence qui ne se charge plus : non', () => {
    const [x, y] = ['a'.repeat(40), 'b'.repeat(40)];
    const vert = seq({ solution: x, base_temoin: B });
    expect(ok([l(), vert], { s1: sur(x) })).toBe(true);
    expect(ok([l(), vert], { s1: sur(y) })).toBe(false); // reference changée dans les secrets après le vert
    expect(ok([l(), seq()], { s1: sur(x) })).toBe(false); // jugé avant L1089, sans témoins
    expect(ok([l(), vert], { s1: undefined })).toBe(false); // la séquence ne déclare plus de sortie : jugé contre autre chose
    expect(ok([l(), seq()], { s1: undefined })).toBe(true); // séquence sans sortie : rien à comparer
    expect(ok([l(), vert])).toBe(true); // sans solutions fournies : la règle d'avant
    expect(ok([l(), vert, seq({ run: 'r2', solution: y, base_temoin: B })], { s1: sur(y) })).toBe(true); // rejouée contre la nouvelle
  });
  it('reprise : la séquence jugée contre une autre solution est à rejouer, celle de la même solution non', () => {
    const [x, y] = ['a'.repeat(40), 'b'.repeat(40)];
    expect(resteAJouer([l(), seq({ solution: x, base_temoin: B })], 'e1', modeles, ['s1'], { s1: sur(y) })).toEqual({ court: false, sequences: ['s1'] });
    expect(resteAJouer([l(), seq({ solution: x, base_temoin: B })], 'e1', modeles, ['s1'], { s1: sur(x) })).toEqual({ court: false, sequences: [] });
  });
  it('memeSolution : vrai hors séquence et pour une séquence qui n\'est plus à la racine ; deux sha différents ne se confondent pas', () => {
    expect(memeSolution({ s1: 'x' }, { type: undefined })).toBe(true);
    expect(memeSolution({ s1: 'x' }, { type: 'sequence', sequence: 's2', solution: 'y' })).toBe(true);
    expect(memeSolution({ s1: sur('x') }, { type: 'sequence', sequence: 's1', solution: 'x', base_temoin: B })).toBe(true);
    expect(memeSolution({ s1: sur('x') }, { type: 'sequence', sequence: 's1', solution: 'xx', base_temoin: B })).toBe(false);
  });
  it('solutionsCourantes lit la référence ET la base résolues de chaque séquence ; sans sortie : undefined ; qui ne se charge pas : null, sans lever', () => {
    const { r, base, sol1 } = racineAvecSequence();
    mkdirSync(join(r, 'sequences', 'cassee'));
    expect(solutionsCourantes(r, ['s1', 'cassee'], chargerSequence)).toEqual({ s1: sur(sol1, base), cassee: null });
    sansSortie(r);
    expect(solutionsCourantes(r, ['s1', 'cassee'], chargerSequence)).toEqual({ s1: undefined, cassee: null });
  });

  // ——— seconde revue (12-12, e6abe3d5 et second avis) ———
  it('majeur (règle 2) : une alerte levée par un vert le reste quand `reference:` change ou que la séquence ne se charge plus ; la publication, elle, se refuse', () => {
    const [x, y] = ['a'.repeat(40), 'b'.repeat(40)];
    const rouge = seq({ vert: false, rouges: ['temps total'], solution: x, base_temoin: B }), vert = seq({ run: 'r2', date: '2026-11-30T12:00:00Z', solution: x, base_temoin: B });
    const lu = (h: string[], s1: string | undefined | null) => statut(h, now, 'e1', modeles, { ...PUBLIE, sequences: ['s1'], solutions: { s1 } });
    for (const courante of [sur(x), sur(y), sur(x, 'd'.repeat(40)), undefined, null]) { // même référence, autre référence, autre base, sans sortie, illisible
      const s = lu([l(), rouge, vert], courante);
      expect([courante, s.alerte, s.a_rejouer]).toEqual([courante, undefined, []]);
      expect(s.publication_ok).toBe(courante === sur(x)); // règle 4 : seul le vert jugé contre la solution et la base courantes publie
    }
    // l'autre sens : sans vert après lui, ou avec un vert d'AVANT lui, le rouge reste en alerte, quelle que soit la référence courante
    for (const courante of [sur(x), sur(y), null]) {
      expect(lu([l(), rouge], courante).alerte).toMatch(/^banc complet rouge le 2026-11-30 sur l'empreinte e1 \(séquence s1 : temps total\)$/);
      expect(lu([l(), seq({ solution: x, base_temoin: B }), rouge], courante).a_rejouer).toEqual(['sequence s1']);
    }
    // un vert qui n'est pas un vrai passage (autre modèle) ne lève toujours rien
    expect(lu([l(), rouge, seq({ run: 'r2', modele_candidat: 'sonnet', solution: x, base_temoin: B })], sur(y)).a_rejouer).toEqual(['sequence s1']);
  });
  it('mineur et second avis : « sans sortie » et « ne se charge plus » ne se confondent pas — un vert sans solution publie pour l\'une, pas pour l\'autre', () => {
    expect(ok([l(), seq()], { s1: undefined })).toBe(true);
    expect(ok([l(), seq()], { s1: null })).toBe(false);
    expect(ok([l(), seq({ solution: 'a'.repeat(40), base_temoin: B })], { s1: null })).toBe(false);
    expect(resteAJouer([l(), seq()], 'e1', modeles, ['s1'], { s1: undefined })).toEqual({ court: false, sequences: [] });
    expect(resteAJouer([l(), seq()], 'e1', modeles, ['s1'], { s1: null })).toEqual({ court: false, sequences: ['s1'] }); // la reprise ne la saute pas
    expect(memeSolution({ s1: null }, { type: 'sequence', sequence: 's1' })).toBe(false);
    expect(memeSolution({ s1: undefined }, { type: 'sequence', sequence: 's1' })).toBe(true);
  });
  it('second avis : verifier-publication, vert sans sortie puis secrets rendus illisibles : la garde refuse (elle publiait)', async () => {
    const { r } = racineAvecSequence(); sansSortie(r);
    const repo = dossierTemp('l1089-repo-'); g(repo, 'init', '-q'); ecrire(repo, 'v2/src/a.ts', 'a'); ecrire(repo, 'v2/briefs/b.md', 'b'); g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'v2');
    const e = empreinte(repo);
    writeFileSync(join(r, 'historique.jsonl'), `${[l({ empreinte: e }), seq({ empreinte: e })].join('\n')}\n`);
    const garde = async () => bench(['verifier-publication'], ioTest({ BENCH_ROOT: r, HOME: r }), repo);
    expect(await garde()).toBe(0);
    ecrire(join(r, 'secrets', 'sequences', 's1'), 'sequence-secrets.yaml', 'caches: [\n'); // YAML invalide
    expect(() => chargerSequence(r, 's1')).toThrow(/YAML invalide/);
    expect(await garde()).toBe(1);
  });
  it('second avis : la base avance sous la même solution — le témoin « sans changement » a changé, le vert d\'avant ne publie plus et se rejoue', () => {
    const { r, src, base, sol1, sol2 } = racineAvecSequence();
    g(src, 'branch', 'depart', base);
    const yaml = join(r, 'sequences', 's1', 'sequence.yaml');
    writeFileSync(yaml, readFileSync(yaml, 'utf8').replace(`base: ${base}`, 'base: depart'));
    reference(r, sol2);
    const h = [l(), seq({ ...ligneDuPassage({ sequence: 's1', run: 'r1', reference: sol2, base_temoin: base }) })];
    const lire = () => solutionsCourantes(r, ['s1'], chargerSequence);
    expect(lire()).toEqual({ s1: sur(sol2, base) });
    expect([ok(h, lire()), resteAJouer(h, 'e1', modeles, ['s1'], lire()).sequences]).toEqual([true, []]);
    g(src, 'branch', '-f', 'depart', sol1); // la base avance (elle contient déjà une partie du travail), la solution ne bouge pas
    expect(lire()).toEqual({ s1: sur(sol2, sol1) });
    expect([ok(h, lire()), resteAJouer(h, 'e1', modeles, ['s1'], lire()).sequences]).toEqual([false, ['s1']]);
  });
  it('ligne d\'historique : solution et base des témoins écrites ensemble ; une ligne d\'avant (solution sans base) ou d\'une autre base ne vaut pas la courante', () => {
    expect(ligneDuPassage({ sequence: 's1', run: 'r', reference: 'x', base_temoin: 'b' })).toEqual({ sequence: 's1', run: 'r', solution: 'x', base_temoin: 'b' });
    expect(ligneDuPassage({ sequence: 's1', run: 'r' })).toEqual({ sequence: 's1', run: 'r' }); // sans sortie : ni l'une ni l'autre
    expect(memeSolution({ s1: 'x sur b' }, { type: 'sequence', sequence: 's1', solution: 'x', base_temoin: 'b' })).toBe(true);
    expect(memeSolution({ s1: 'x sur b' }, { type: 'sequence', sequence: 's1', solution: 'x', base_temoin: 'c' })).toBe(false);
    expect(memeSolution({ s1: 'x sur b' }, { type: 'sequence', sequence: 's1', solution: 'x' })).toBe(false);
    expect(memeSolution({ s1: 'x sur b' }, { type: 'sequence', sequence: 's1', solution: 'b', base_temoin: 'x' })).toBe(false); // les deux sha ne s'échangent pas
  });
  it('second avis : bench complet — s1 reprise comme verte, sa référence change pendant le court : code 1 et la cause, pas 0 ; sans changement, 0', async () => {
    const jouer = async (pendantLeCourt: (r: string, sol2: string) => void) => {
      const { r, base, sol1, sol2 } = racineAvecSequence();
      writeFileSync(join(r, 'historique.jsonl'), `${seq({ solution: sol1, base_temoin: base })}\n`); // s1 verte sur e1, le court pas encore
      const appels: string[] = [];
      const d = { bench: async (a: string[]) => { appels.push(a[0]); if (a[0] === 'court') pendantLeCourt(r, sol2); return 0; }, sequence: async (a: string[]) => { appels.push(a[0]); return 0; },
        bruit: async () => 0, prevol: async () => null, empreinte: () => 'e1' };
      const io = ioTest({ BENCH_ROOT: r, HOME: r });
      return { code: await complet([], io, d), appels, io };
    };
    const calme = await jouer(() => {});
    expect([calme.code, calme.appels, calme.io.erreurs]).toEqual([0, ['court', 'statut'], []]);
    const change = await jouer((r, sol2) => reference(r, sol2));
    expect(change.appels).toEqual(['court', 'statut']); // s1 n'a pas été rejouée : elle était verte au départ
    expect(change.code).toBe(1);
    expect(change.io.erreurs).toEqual(['bench complet : séquence s1 repris comme déjà vert au départ, mais la garde ne l\'admet plus à la fin (référence, base, bras.yaml ou historique changés pendant le banc) : relancer le banc complet']);
  });
  it('reprisPerimes : seules les parties reprises que la garde redemande ; une partie jouée par ce banc n\'en est pas', () => {
    expect(reprisPerimes(['s1'], ['court', 's1', 's2'])).toEqual(['s1']);
    expect(reprisPerimes(['court', 's1'], ['court'])).toEqual(['court']);
    expect(reprisPerimes(['court', 's1'], [])).toEqual([]);
    const fin = (cause: string | null, jouees: string[], encore: string[]) => {
      const dits: string[] = []; let relus = 0;
      return { code: codeFinal(cause, { jouees, court: 'court', ids: ['s1', 's2'] }, () => { relus++; return encore; }, (l) => dits.push(l)), dits: dits.length, relus };
    };
    expect(fin(null, ['court'], ['s1'])).toEqual({ code: 1, dits: 1, relus: 1 }); // s1 reprise, redemandée
    expect(fin(null, ['court', 's1'], ['s1'])).toEqual({ code: 0, dits: 0, relus: 1 }); // s1 jouée par ce banc : pas une reprise
    expect(fin(null, ['court', 's1', 's2'], ['court', 's1', 's2'])).toEqual({ code: 0, dits: 0, relus: 0 }); // rien de repris : rien n'est relu
    expect(fin('séquence s2 rouge', ['s2'], ['s1'])).toEqual({ code: 1, dits: 0, relus: 0 }); // déjà rouge : son rouge suffit
    expect(fin(null, ['court'], [])).toEqual({ code: 0, dits: 0, relus: 1 });
  });
  it('bench complet : reference changée dans les secrets après un vert, s1 se rejoue ; même référence, rien à rejouer', async () => {
    const { r, base, sol1, sol2 } = racineAvecSequence();
    writeFileSync(join(r, 'historique.jsonl'), `${[l(), seq({ solution: sol1, base_temoin: base })].join('\n')}\n`);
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
    const { r, base, sol1, sol2 } = racineAvecSequence();
    const repo = dossierTemp('l1089-repo-'); g(repo, 'init', '-q'); ecrire(repo, 'v2/src/a.ts', 'a'); ecrire(repo, 'v2/briefs/b.md', 'b'); g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'v2');
    const e = empreinte(repo);
    writeFileSync(join(r, 'historique.jsonl'), `${[l({ empreinte: e }), seq({ empreinte: e, solution: sol1, base_temoin: base })].join('\n')}\n`);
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
  it('nombre et Infinity (YAML) : le message nomme la valeur lue, comme LUE, et dit de la mettre entre guillemets ; absente ou vide : « manquant »', () => {
    const d = src();
    expect(solutionDeReference(d, 'HEAD', 1234567)).toEqual({ refus: 'YAML lit la valeur écrite comme le nombre 1234567, pas comme un texte : la mettre entre guillemets (reference: "…")' });
    expect(solutionDeReference(d, 'HEAD', Infinity)).toMatchObject({ refus: expect.stringMatching(/^YAML lit la valeur écrite comme le nombre Infinity, /) });
    expect(solutionDeReference(d, 'HEAD', true)).toMatchObject({ refus: expect.stringMatching(/^YAML lit la valeur écrite comme un boolean \(true\), /) });
    expect(solutionDeReference(d, 'HEAD', ['abc'])).toMatchObject({ refus: expect.stringMatching(/^YAML lit la valeur écrite comme un tableau \(\["abc"\]\), /) });
    for (const x of [undefined, null, '']) expect(solutionDeReference(d, 'HEAD', x)).toEqual({ refus: 'manquant' });
  });
  it('au chargement d\'une séquence : `reference: 1234567` refusé avec ce message, jamais « manquant »', () => {
    const { r } = racineAvecSequence();
    reference(r, '1234567');
    expect(() => chargerSequence(r, 's1')).toThrow(/« reference » de sequence-secrets\.yaml .*: YAML lit la valeur écrite comme le nombre 1234567, /);
    expect(() => chargerSequence(r, 's1')).not.toThrow(/manquant/);
    // seconde revue (mineur) : ce que YAML lit n'est pas ce qui est écrit ; le message ne prétend plus « écrit 123456 » ni « écrit 0 »
    for (const [ecrit, lu] of [['0123456', '123456'], ['00e1234', '0']]) {
      reference(r, ecrit);
      expect(() => chargerSequence(r, 's1')).toThrow(new RegExp(`YAML lit la valeur écrite comme le nombre ${lu}, pas comme un texte`));
      expect(() => chargerSequence(r, 's1')).not.toThrow(/écrit \d/);
    }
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
  it('seconde revue (mineur) : une ligne « git clone » aux chemins profonds ne mange plus la cause — le début ET la fin restent, dans la borne', () => {
    const profond = `/${'dossier-profond/'.repeat(30)}`, cause = 'fatal: repository \'/s\' does not exist';
    const message = `Command failed: git clone -q ${profond}source ${profond}cible\n${cause}\n`;
    expect(message.indexOf(cause)).toBeGreaterThan(MAX_CAUSE); // la commande seule dépasse la borne
    const c = causeEchec(message);
    expect(c).toHaveLength(MAX_CAUSE);
    expect(c.startsWith('Command failed: git clone -q /dossier-profond/')).toBe(true);
    expect(c.endsWith(` … ${`${profond}cible — ${cause}`.slice(-(MAX_CAUSE - 203))}`)).toBe(true);
    expect(c.endsWith(cause)).toBe(true);
    // les bornes : MAX_CAUSE caractères passent entiers, un de plus est coupé au milieu
    expect(causeEchec('a'.repeat(MAX_CAUSE))).toBe('a'.repeat(MAX_CAUSE));
    expect(causeEchec(`${'a'.repeat(MAX_CAUSE)}z`)).toBe(`${'a'.repeat(200)} … ${'a'.repeat(MAX_CAUSE - 204)}z`);
  });
  it('vrai preparer, source effacée avant le juge : non-juge.txt nomme le témoin et la cause de git', () => {
    // L1301 (CI du 30-12) : chaque commit du cas tombe à une seconde différente, comme sur une machine lente ; A et C montés chacun par leur propre commit
    // n'avaient le même sha, celui de la base, que dans la même seconde. Ils sont clonés de la source, comme par le vrai preparer.
    let seconde = 10;
    const g = (cwd: string, ...a: string[]) => execFileSync('git', [...ID, ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...(a[0] === 'commit' ? { GIT_AUTHOR_DATE: `2026-12-30T14:45:${++seconde}+01:00`, GIT_COMMITTER_DATE: `2026-12-30T14:45:${seconde}+01:00` } : {}) } }).trim();
    const r = dossierTemp('l1089-source-'), src = join(r, 'source');
    mkdirSync(src); g(src, 'init', '-q', '-b', 'main'); g(src, 'commit', '-q', '--allow-empty', '-m', 'b'); const base = g(src, 'rev-parse', 'HEAD');
    ecrire(src, 's.txt', 's'); g(src, 'add', '.'); g(src, 'commit', '-qm', 's'); const sol = g(src, 'rev-parse', 'HEAD');
    const clones = { A: join(r, 'A'), C: join(r, 'C') };
    for (const c of Object.values(clones)) { g(r, 'clone', '-q', src, c); g(c, 'reset', '-q', '--hard', base); }
    const dir = join(r, 'banc'), secrets = join(r, 'secrets'); ecrire(dir, 'demande.md', 'd'); ecrire(secrets, 'mesure.md', '## Écran\nx');
    const b = { id: 's', dir, secrets, projet: 't', source: join(r, 'disparue'), base, install: 'true', tests: 'true', visible: false,
      taille: 'retouche' as const, frais: false, reponses: false };
    const dirEval = join(r, 'eval');
    expect(juger(b, clones, dirEval, 'opus', () => { throw new Error('aucun juge'); }, () => 0.2, '', { liste: [{ k: 1, sortie: 'x' }], temoins: { base, reference: sol } })).toBeNull();
    const raison = execFileSync('cat', [join(dirEval, 'non-juge.txt')], { encoding: 'utf8' });
    expect(raison).toMatch(/^témoin sans changement \(la base\) : Command failed: git clone .* — fatal: repository '.*disparue' does not exist/);
  });
});

describe('second avis (seconde revue) : corriger seulement le script des témoins, c\'est corriger le banc', () => {
  const p = (date: string, empreinte: string, vert: boolean, rouges: string[] = []): Passage => ({ date, empreinte, vert, rouges, niveau: 'mecanique', duree_s: 1800 });
  it('rouge, puis raison() corrigée seule, puis vert : « bruit » (banc corrigé), pas « régression réelle » ; un commit de v2/src hors du banc, si', () => {
    const d = dossierTemp('l1089-bilan-');
    g(d, 'init', '-q'); ecrire(d, 'v2/src/run/a.ts', 'a'); ecrire(d, 'v2/briefs/b.md', 'b'); ecrire(d, 'v2/scripts/ecran.mjs', 'r'); ecrire(d, 'v2/scripts/perimetre.mjs', 'p');
    ecrire(d, 'scripts/temoins-calibrage.mjs', 'function raison() { return 1; }'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'avant');
    const e1 = empreinte(d);
    ecrire(d, 'scripts/temoins-calibrage.mjs', 'function raison() { return 2; }'); g(d, 'commit', '-qam', 'fix(L1089): raison');
    const e2 = empreinte(d);
    ecrire(d, 'v2/src/run/a.ts', 'corrigé'); g(d, 'commit', '-qam', 'fix: run');
    const e3 = empreinte(d);
    const rouge = p('2026-12-12T08:00:00Z', e1, false, ['sorties attendues']), sansRapport = () => null;
    const banc = classerPassage(rouge, [p('2026-12-12T10:00:00Z', e2, true)], depotGit(d), sansRapport)['sorties attendues'];
    expect(banc.classe).toBe('bruit');
    expect(banc.cause).toMatch(/^banc corrigé : vert le 2026-12-12-1100 après 1 commit\(s\) du banc seulement \(.*scripts\/temoins-calibrage\.mjs\)$/);
    expect(classerPassage(rouge, [p('2026-12-12T10:00:00Z', e3, true)], depotGit(d), sansRapport)['sorties attendues'].classe).toBe('régression réelle');
  });
});
