import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Executeur } from '../src/session/claude.js';
import { bancsALaFois, bench, commandeBanc, enParallele, horlogeAPas, passage, PARALLELES } from '../src/bench/cli.js';
import { nomCache } from '../src/bench/sans-juge.js';
import { PUBLIE, statut, verdictSansJuge, type ResultatBanc } from '../src/bench/verdict.js';
import { dossierTemp } from './temp.js';

// L689 (D-3) : bancs en trois niveaux (micro et mécanique sans juge IA, complet avec juges avant une release), bancs d'un passage en parallèle,
// et garde de publication qui mesure cadence run contre A sur la version à publier.
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const BRIEF = join(import.meta.dirname, '..', 'briefs', 'bras-A.md');
const FOND = join(import.meta.dirname, 'fond');

/** Une racine de banc : un vrai dépôt source (pour `preparer`), des bancs qui le citent, deux bras. `tests` : la suite du projet. */
function racine(bancs: string[], tests = 'test ! -e rouge.txt'): string {
  const r = dossierTemp('banc-l689-'), src = join(r, 'source');
  mkdirSync(src); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a'); git(src, 'add', '.'); git(src, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
  for (const id of bancs) {
    mkdirSync(join(r, 'bancs', id), { recursive: true }); mkdirSync(join(r, 'secrets', id), { recursive: true });
    writeFileSync(join(r, 'bancs', id, 'banc.yaml'), `projet: p\nsource: ${src}\nbase: ${git(src, 'rev-parse', 'HEAD')}\ninstall: "true"\ntests: ${JSON.stringify(tests)}\ntaille: fonction\n`);
    writeFileSync(join(r, 'bancs', id, 'demande.md'), 'd');
  }
  writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${BRIEF}\ncadence-run:\n  modele: opus\n  brief: ${BRIEF}\n`);
  return r;
}
const commit = (cwd: string, f = 'fait.txt') => { writeFileSync(join(cwd, f), 'x'); git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'bras'); };
const sortie = JSON.stringify({ session_id: 's', total_cost_usd: 0, modelUsage: {} });
/** L751 : horloge des bras en ligne, une minute par lecture ; chaque bras lit début puis fin, donc dure 60 s quelle que soit la charge machine
 * (sous charge, l'horloge réelle donnait « temps total : 1 s contre 0 s », rouge, au test des tests d'origine retirés). */
const base = { ref: 'A', cand: 'cadence-run', hebdo: false, juge: 'opus', maintenant: new Date('2026-11-13T15:00:00Z'), empreinte: 'e1', out: () => {}, horloge: horlogeAPas('2026-11-13T15:00:00Z', 60_000) };
const prepReel = (await import('../src/bench/preparer.js')).preparer;

describe('nom d\'un test d\'origine posé à côté de ceux du bras', () => {
  it('garde le suffixe que le lanceur de tests reconnaît', () => {
    expect(nomCache('src/x.test.ts')).toBe('src/x.cache-banc.test.ts');
    expect(nomCache('a/b.spec.tsx')).toBe('a/b.cache-banc.spec.tsx');
    expect(nomCache('tests/test_x.py')).toBe('tests/test_x_cache_banc.py');
  });
});

describe('banc micro et mécanique : mesurés sans juge IA (L689)', () => {
  it('aucune session de juge ; suite et tests d\'origine joués dans le clone du bras ; rapport et historique disent le niveau', async () => {
    const r = racine(['1-a']); mkdirSync(join(r, 'secrets', '1-a', 'tests-origine', 't'), { recursive: true });
    writeFileSync(join(r, 'secrets', '1-a', 'tests-origine', 't', 'x.test.sh'), 'origine');
    const sessions: string[] = [];
    const exec: Executeur = (args, o) => { sessions.push(args[args.indexOf('-p') + 1]); commit(o.cwd, o.cwd.endsWith('c2') ? 'rouge.txt' : 'fait.txt'); return { stdout: sortie, code: 0 }; }; // c2 = cadence-run casse la suite
    const v = await passage({ ...base, racine: r, numeros: ['1'], niveau: 'micro', exec, prep: prepReel, home: r });
    expect(sessions).toHaveLength(2); // deux bras, aucun juge
    const res = JSON.parse(readFileSync(join(r, 'runs', '2026-11-13-1600-e1', '1-a', 'resultat.json'), 'utf8'));
    expect(res.jugement).toBeNull();
    // c1 = A, c2 = cadence-run ; L734 : le rouge est rejoué seul après le passage, et reste rouge
    expect(res.sans_juge).toEqual({ A: { suite_ok: true, caches_ok: true }, 'cadence-run': { suite_ok: false, caches_ok: false, rejoue: { suite_ok: false, caches_ok: false } } });
    expect(readFileSync(join(r, 'runs', '2026-11-13-1600-e1', '1-a', 'c1.tests-origine.log'), 'utf8')).toBe(''); // la suite a bien tourné avec le test posé
    expect(v.vert).toBe(false);
    expect(v.criteres.filter((c) => !c.ok).map((c) => c.nom)).toEqual(['suite du projet verte', 'tests d\'origine verts']);
    const rap = readFileSync(join(r, 'rapports', '2026-11-13-1600-e1.md'), 'utf8');
    expect(rap).toMatch(/Niveau : micro, sans juge IA \(n'autorise pas la publication\)/); expect(rap).toMatch(/\| sans juge \| ok · ROUGE \(rejoué\) \|/);
    expect(JSON.parse(readFileSync(join(r, 'historique.jsonl'), 'utf8'))).toMatchObject({ niveau: 'micro', candidat: 'cadence-run', reference: 'A' });
  });
  it('les tests d\'origine posés sont retirés du clone ; un banc sans tests d\'origine les compte « aucun »', async () => {
    const r = racine(['1-a']);
    let sessions = 0; // L751 : le second bras ralenti de 0,6 s, comme sous charge ; avec l'horloge réelle, « temps total : 1 s contre 0 s » rougissait le verdict
    const exec: Executeur = (_a, o) => { if (sessions++ === 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600); commit(o.cwd); return { stdout: sortie, code: 0 }; };
    const v = await passage({ ...base, racine: r, numeros: ['1'], niveau: 'mecanique', garderClones: true, exec, prep: prepReel, home: r });
    expect(v.vert).toBe(true);
    expect(v.criteres.find((c) => c.nom === 'tests d\'origine verts')?.valeur).toBe('aucun banc avec tests d\'origine');
    expect(git(join(r, 'runs', '2026-11-13-1600-e1', '1-a', 'c1'), 'status', '--porcelain')).toBe('');
  });
  it('verdict sans juge : un bras en échec ou un banc non mesuré est rouge', () => {
    const m = (echec: string | null) => ({ bras: 'x', banc: '1', debut: '', fin: '', duree_s: 10, tokens: 0, cout_usd: 0, questions: 0, questions_texte: [], sessions: [], echec });
    const r: ResultatBanc = { banc: '1', taille: 'fonction', visible: false, reponses: false, frais: false, mesures: { A: m(null), C: m('code 1') }, jugement: null, fuites: { A: [], C: [] } };
    expect(verdictSansJuge([r], 'A', 'C', { temps_max: 1.5, temps_max_retouche: 1.2, reference_absolue: { caches: 0, mutations: 0 } }).criteres.filter((c) => !c.ok).map((c) => c.nom))
      .toEqual(['aucun bras en échec', 'bancs mesurés sans juge']);
  });
});

describe('garde de publication : cadence run contre A, sur la version à publier (L689)', () => {
  const now = new Date('2026-11-13T15:00:00Z');
  const l = (o: Record<string, unknown> = {}) => JSON.stringify({ date: '2026-11-13T10:00:00Z', empreinte: 'e1', candidat: 'cadence-run', reference: 'A', modele_candidat: 'opus',
    bancs: ['1-a', '3-b', '7-c'], hebdo: false, frais: 0, vert: true, rouges: [], ...o });
  const seq = (o: Record<string, unknown> = {}) => l({ type: 'sequence', sequence: 's', run: 'r1', repetition: 1, repetitions: 1, bancs: ['s'], ...o });
  const ok = (h: string[]) => statut(h, now, 'e1', { 'cadence-run': 'opus', 'equipe-legere': 'opus', A: 'opus' }, PUBLIE).publication_ok;
  it('cadence-run contre A, court et séquence verts : permise', () => expect(ok([l(), seq()])).toBe(true));
  it('équipe légère contre A (le banc hebdo du 13-11) : refusée', () => expect(ok([l({ candidat: 'equipe-legere' }), seq({ candidat: 'equipe-legere' })])).toBe(false));
  it('L975 : un banc mécanique vert (1, 3 et 7) ne suffit plus, ni un micro ; un micro rouge après un banc complet vert ne le défait pas', () => {
    expect(ok([l({ niveau: 'mecanique' })])).toBe(false);
    expect(ok([l({ niveau: 'micro', bancs: ['1-a'] })])).toBe(false);
    expect(ok([l(), l({ niveau: 'micro', bancs: ['1-a'], vert: false }), seq()])).toBe(true);
  });
  it('verifier-publication refusée donne la commande exacte du dépôt à publier, cadence-run contre A', async () => {
    const r = racine([]), sortie: string[] = [];
    const rc = await bench(['verifier-publication'], { cwd: r, env: { BENCH_ROOT: r, HOME: r }, now: () => now, out: (x) => sortie.push(x), err: (x) => sortie.push(x) }, '/depot/a-publier');
    expect(rc).toBe(1);
    expect(sortie.join('\n')).toContain(`« ${commandeBanc('/depot/a-publier', 'complet')} »`); // L975 : le banc complet, seul déclenché par la publication
    expect(commandeBanc('/depot/a-publier', 'court')).toBe('node /depot/a-publier/v2/bin/cadence2.js bench court');
    expect(sortie.join('\n')).toMatch(/cadence-run contre A/);
    expect(sortie.join('\n')).not.toMatch(/bench court|bench sequence/);
  });
  it('L975 : le minuteur du samedi lance le banc ciblé, plus le banc complet (réservé à la publication), ni le mécanique, ni le hebdo', () => {
    const service = readFileSync(join(import.meta.dirname, '..', 'systeme', 'cadence-banc.service'), 'utf8');
    const lancement = service.split('\n').filter((x) => x.startsWith('ExecStart='));
    expect(lancement).toEqual([`ExecStart=/bin/bash -c 'cadence2 bench cible >> "$HOME/bench-cadence/cible.log" 2>&1'`]);
    expect(service.split('\n').filter((x) => !x.startsWith('#')).join('\n')).not.toMatch(/bench hebdo|bench mecanique|bench complet/);
  });
  it('statut (décision de Sylvain du 13-11) : plus de banc du weekend exigé, code 0 sans passage hebdo ; le refus de publication dit quoi lancer', async () => {
    const r = racine([]), sortie: string[] = []; writeFileSync(join(r, 'historique.jsonl'), `${l({ date: '2026-11-15T10:00:00Z', vert: false })}\n`);
    const lundi = new Date('2026-11-16T08:00:00Z');
    const rc = await bench(['statut'], { cwd: r, env: { BENCH_ROOT: r, HOME: r }, now: () => lundi, out: (x) => sortie.push(x), err: (x) => sortie.push(x) }, '/depot/a-publier');
    expect(rc).toBe(0);
    expect(sortie.join('\n')).not.toMatch(/WEEKEND|hebdo/i);
    expect(sortie[0]).toMatch(/publication refusée sur l'empreinte inconnue : lancer, depuis la version à publier : « node \/depot\/a-publier\/v2\/bin\/cadence2\.js bench complet »/); // L975 : seul le banc complet publie
    expect(sortie).toContainEqual(expect.stringMatching(/^⚠ banc complet rouge .*« node \/depot\/a-publier\/v2\/bin\/cadence2\.js bench court »/)); // banc court rouge : alerte, le court à rejouer
  });
  it('sans --candidat, le banc mesure cadence-run (refus net si bras.yaml ne le déclare pas)', async () => {
    const r = racine([]), err: string[] = []; writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${BRIEF}\nequipe-legere:\n  modele: opus\n  brief: ${BRIEF}\n`);
    const rc = await bench(['micro'], { cwd: r, env: { BENCH_ROOT: r, HOME: r }, now: () => now, out: () => {}, err: (x) => err.push(x) });
    expect(rc).toBe(2); expect(err.join('\n')).toMatch(/bras absent/);
  });
});

describe.concurrent('bancs d\'un passage en parallèle, un processus par banc (L689)', () => {
  it('enParallele : au plus n à la fois, résultats dans l\'ordre des tâches', async () => {
    let enCours = 0, max = 0;
    const res = await enParallele([30, 10, 20, 5], 2, async (ms) => { enCours++; max = Math.max(max, enCours); await new Promise((f) => setTimeout(f, ms)); enCours--; return ms; });
    expect(res).toEqual([30, 10, 20, 5]); expect(max).toBe(2);
  });
  it('trois bancs joués en même temps par de vrais processus cadence2 : ordre alterné gardé, en-cours.json des bancs en parallèle, premiers bras au rendez-vous', async () => {
    const r = racine(['1-a', '3-b', '7-c']), bin = dossierTemp('banc-l689-bin-');
    // L752 : faux claude au rendez-vous, sans seuil de temps (sous charge, « < 900 ms entre les trois débuts » et « < 10 s » rougissaient) : chaque session
    // note son début puis attend que trois sessions aient commencé (15 s au plus) ; joués l'un après l'autre, les bancs laisseraient la première seule.
    writeFileSync(join(bin, 'claude'), `#!/bin/bash\nd="${r}/debuts"; echo x >> "$d"\nfor i in $(seq 300); do [ $(wc -l < "$d") -ge 3 ] && break; sleep 0.05; done\n`
      + `[ $(wc -l < "$d") -ge 3 ] || echo seule >> "${r}/seules"\necho x > fait.txt; git add -A; git -c user.email=t@t -c user.name=t commit -qm bras\nprintf '${sortie}'\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const vus: string[] = [], sorties: string[] = [];
    const espion = setInterval(() => { try { vus.push(readFileSync(join(r, 'en-cours.json'), 'utf8')); } catch { /* pas encore */ } }, 50);
    // L752 : durées des bras des enfants à pas fixe (une minute), comme l'horloge des bras en ligne ; le verdict ne dépend plus de la charge
    const v = await passage({ ...base, racine: r, numeros: ['1', '3', '7'], niveau: 'mecanique', exec: () => { throw new Error('jamais en ligne'); }, prep: prepReel, home: r,
      out: (x) => sorties.push(x), depot: '/depot (branche main, 12345678)',
      enfants: { lanceur: [process.execPath, '--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs')], paralleles: 3, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, pas_horloge_ms: 60_000 } });
    clearInterval(espion);
    expect(v.criteres.filter((c) => !c.ok)).toEqual([]);
    expect(v.criteres.find((c) => c.nom === 'temps total')?.valeur).toBe('180 s contre 180 s'); // trois bancs, un bras d'une minute chacun : l'horloge à pas fixe est passée aux enfants
    const rap = JSON.parse(readFileSync(join(r, 'rapports', '2026-11-13-1600-e1.json'), 'utf8'));
    expect(rap.resultats.map((x: { banc: string; clones: unknown }) => [x.banc, x.clones])).toEqual([
      ['1-a', { c1: 'A', c2: 'cadence-run' }], ['3-b', { c1: 'cadence-run', c2: 'A' }], ['7-c', { c1: 'A', c2: 'cadence-run' }]]);
    expect(readFileSync(join(r, 'debuts'), 'utf8').trim().split('\n')).toHaveLength(6);
    expect(existsSync(join(r, 'seules'))).toBe(false); // les premiers bras des trois bancs se sont attendus : ils tournaient ensemble
    expect(vus.some((x) => Object.keys(JSON.parse(x).en_parallele).length >= 2)).toBe(true);
    expect(existsSync(join(r, 'en-cours.json'))).toBe(false);
    expect(sorties[0]).toBe('banc mecanique : dépôt mesuré /depot (branche main, 12345678), empreinte e1, 3 banc(s) à la fois');
    expect(sorties.at(-1)).toMatch(/^VERT — \d+ s — rapport : /);
    expect(JSON.parse(readFileSync(join(r, 'historique.jsonl'), 'utf8'))).toMatchObject({ niveau: 'mecanique', bancs: ['1-a', '3-b', '7-c'] });
    expect(readdirSync(join(r, 'runs', '2026-11-13-1600-e1')).sort()).toEqual(['1-a', '3-b', '7-c', 'taches']);
  }, 60_000);
  /** Lanceur des enfants : `bash <script> bench _banc <tache.json>` ; le script décide, d'après le nom de la tâche, de mourir, d'écrire un résultat illisible ou de jouer le banc. */
  function lanceur(r: string, cas: string) {
    const bin = dossierTemp('banc-l689-bin-'), script = join(bin, 'lanceur.sh');
    writeFileSync(join(bin, 'claude'), `#!/bin/bash\necho x > fait.txt; git add -A; git -c user.email=t@t -c user.name=t commit -qm bras\nprintf '${sortie}'\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    writeFileSync(script, `case "$3" in\n${cas}\nesac\nexec ${process.execPath} --import ${join(FOND, 'ts.mjs')} ${join(FOND, 'cadence.mjs')} "$@"\n`);
    return { lanceur: ['bash', script], paralleles: 2, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } };
  }
  it('un processus de banc mort sans résultat met ses deux bras en échec, les autres bancs vont au bout', async () => {
    const r = racine(['1-a', '3-b', '7-c']);
    const v = await passage({ ...base, racine: r, numeros: ['1', '3', '7'], niveau: 'mecanique', exec: () => { throw new Error('jamais en ligne'); }, prep: prepReel, home: r,
      enfants: lanceur(r, '  */3-b.tache.json) exit 1;;') });
    expect(v.vert).toBe(false);
    expect(v.criteres.find((c) => c.nom === 'aucun bras en échec')?.valeur).toBe('3-b/A : processus du banc arrêté sans résultat (code 1) ; 3-b/cadence-run : processus du banc arrêté sans résultat (code 1)');
    const rap = JSON.parse(readFileSync(join(r, 'rapports', '2026-11-13-1600-e1.json'), 'utf8')) as { resultats: ResultatBanc[] };
    expect(rap.resultats.map((x) => x.banc)).toEqual(['1-a', '3-b', '7-c']);
    for (const x of [rap.resultats[0], rap.resultats[2]]) { // les deux autres bancs sont allés au bout : bras mesurés sans échec, suite jouée
      expect(Object.values(x.mesures).map((m) => m.echec)).toEqual([null, null]);
      expect(x.sans_juge).toEqual({ A: { suite_ok: true, caches_ok: null }, 'cadence-run': { suite_ok: true, caches_ok: null } });
    }
  }, 60_000);
  it('un résultat de banc illisible met ses deux bras en échec, sans arrêter le passage', async () => {
    const r = racine(['1-a', '3-b']);
    const v = await passage({ ...base, racine: r, numeros: ['1', '3'], niveau: 'mecanique', exec: () => { throw new Error('jamais en ligne'); }, prep: prepReel, home: r,
      enfants: lanceur(r, '  */1-a.tache.json) echo tronqué > "$3.joue.json"; exit 0;;') });
    const echecs = v.criteres.find((c) => c.nom === 'aucun bras en échec')?.valeur ?? '';
    expect(echecs).toMatch(/^1-a\/A : résultat du banc illisible \(/);
    expect(echecs).not.toMatch(/3-b/);
  }, 60_000);
  it('un processus de banc qui ne démarre pas (erreur de spawn) : ses bras en échec, le passage va au bout et écrit son rapport', async () => {
    const r = racine(['1-a', '3-b']), sorties: string[] = [];
    const v = await passage({ ...base, racine: r, numeros: ['1', '3'], exec: () => { throw new Error('jamais en ligne'); }, prep: prepReel, home: r, out: (x) => sorties.push(x),
      enfants: { lanceur: [join(r, 'absent-cadence2')], paralleles: 2 } });
    expect(v.vert).toBe(false);
    expect(v.criteres.find((c) => c.nom === 'aucun bras en échec')?.valeur).toMatch(/^1-a\/A : processus du banc non démarré \(spawn .*ENOENT\)/);
    expect(existsSync(join(r, 'rapports', '2026-11-13-1600-e1.md'))).toBe(true);
    expect(sorties.at(-1)).toMatch(/^ROUGE — /);
  });
});

describe('passages comptés par la garde : en série, sauf le court quand le banc de bruit admet le parallèle (L689, L902)', () => {
  it('micro et mécanique : trois bancs à la fois par défaut, N sur demande', () => {
    expect(PARALLELES).toBe(3);
    for (const n of ['micro', 'mecanique'] as const) { expect(bancsALaFois({ niveau: n }, undefined)).toBe(3); expect(bancsALaFois({ niveau: n }, 1)).toBe(1); expect(bancsALaFois({ niveau: n }, 5)).toBe(5); }
  });
  it('court, hebdo, éclair, lancer (avec juges) : un banc à la fois ; --paralleles N > 1 refusé, sauf au court admis par le banc de bruit (L902)', () => {
    expect(bancsALaFois({}, undefined)).toBe(1);
    expect(bancsALaFois({}, 1)).toBe(1);
    const decision = (admis: boolean) => () => ({ admis, aRemesurer: false, raison: admis ? 'dans le seuil' : 'hors seuil', bancs: {} });
    expect(bancsALaFois({}, 3, decision(true))).toMatch(/avec juges seulement pour le court \(L902\)/); // hebdo, éclair, lancer : jamais
    expect(bancsALaFois({ court: true }, 3, decision(true))).toBe(3);
    expect(bancsALaFois({ court: true }, undefined, decision(true))).toBe(1); // le court reste en série sans --paralleles : le banc complet le demande
    expect(bancsALaFois({ court: true }, 3, decision(false))).toBe('--paralleles N > 1 refusé pour le court, en série (L902) : hors seuil');
  });
  it('« bench court --paralleles 3 » : code 2 et la raison, avant tout passage', async () => {
    const r = racine([]), err: string[] = [];
    for (const sous of [['court'], ['hebdo'], ['eclair'], ['lancer', '--bancs', '1,3,7']]) {
      const rc = await bench([...sous, '--paralleles', '3'], { cwd: r, env: { BENCH_ROOT: r, HOME: r }, now: () => new Date(), out: () => {}, err: (x) => err.push(x) });
      expect(rc, sous.join(' ')).toBe(2);
    }
    expect(err).toHaveLength(4);
    expect(err[0]).toBe('bench refusé : --paralleles N > 1 refusé pour le court, en série (L902) : aucun banc du court sous la racine');
    expect(err.slice(1).every((x) => /^bench refusé : --paralleles N > 1 avec juges seulement pour le court \(L902\)/.test(x))).toBe(true);
    expect(existsSync(join(r, 'historique.jsonl'))).toBe(false);
  });
});

// L1074 r1 : le point d'appel de signalerHooksNotification dans passage (sous if (o.depot), juste après la ligne « dépôt mesuré »).
describe('L1074 : un passage de banc nomme le hook de notification de l\'utilisateur qui ne teste pas CADENCE_BANC', () => {
  /** HOME jetable dont les réglages utilisateur portent un hook Stop factice (`commande`) ; CLAUDE_CONFIG_DIR de la session qui teste écartée. */
  async function passer(commande: string, depot?: string): Promise<string[]> {
    const r = racine(['1-a']), h = dossierTemp('banc-l1074-home-'); mkdirSync(join(h, '.claude'));
    writeFileSync(join(h, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: commande }] }] } }));
    const exec: Executeur = (_a, o) => { commit(o.cwd); return { stdout: sortie, code: 0 }; }, sorties: string[] = [];
    const avant = process.env.CLAUDE_CONFIG_DIR; delete process.env.CLAUDE_CONFIG_DIR;
    try { await passage({ ...base, racine: r, numeros: ['1'], niveau: 'micro', exec, prep: prepReel, home: h, out: (x) => sorties.push(x), ...(depot && { depot }) }); }
    finally { if (avant !== undefined) process.env.CLAUDE_CONFIG_DIR = avant; }
    return sorties;
  }
  const HOOK = /^⚠ hook de notification de l'utilisateur qui ne teste pas CADENCE_BANC/;
  it('hook qui ne teste pas la variable : la ligne ⚠ suit la ligne du dépôt mesuré, au lancement', async () => {
    const s = await passer('curl -s https://discord.example/webhook -d fini', '/depot (branche main, 12345678)');
    expect(s[0]).toMatch(/^banc micro : dépôt mesuré \/depot/);
    expect(s[1]).toMatch(HOOK); expect(s[1]).toContain('Stop : curl -s https://discord.example/webhook -d fini');
    expect(s.filter((l) => HOOK.test(l))).toHaveLength(1);
  });
  it('hook qui teste la variable : pas de ligne ⚠', async () => {
    expect((await passer('[ -n "$CADENCE_BANC" ] && exit 0; curl -s https://discord.example/webhook', '/depot (branche main, 12345678)')).filter((l) => HOOK.test(l))).toEqual([]);
  });
  it('sans dépôt mesuré, pas d\'en-tête de lancement : pas de ligne ⚠ non plus (elle reste sous if (o.depot), avec l\'en-tête)', async () => {
    expect((await passer('curl -s https://discord.example/webhook')).filter((l) => HOOK.test(l))).toEqual([]);
  });
});
