import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { cheminReglages, libererReglages, type Executeur } from '../src/session/claude.js';
import { dossierTranscripts } from '../src/bench/fuites.js';
import { preparer } from '../src/bench/preparer.js';
import { empreinteUtilisateur, passageSequences } from '../src/sequence/passage.js';
import { dossierTemp } from './temp.js';
import { ligneDuPassage } from '../../scripts/temoins-calibrage.mjs';

/** Une seule répétition de la séquence. */
const passageSequence = (o: Parameters<typeof passageSequences>[0]) => passageSequences(o, 1)[0];

const sh = (cwd: string, cmd: string) => execFileSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' });
const GIT = 'git -c user.email=t@t -c user.name=t';
// « Suite du projet » : un script node qui écrit le JSON de vitest ; it('n') passe sauf si src/n.casse existe, it.skip est ignoré ; src/crash = aucun JSON.
const SUITE = `const fs=require('fs'),p=require('path');if(fs.existsSync('src/crash'))process.exit(3);const o=process.argv.find(x=>x.startsWith('--outputFile=')).slice(13);
const testResults=fs.readdirSync('tests').filter(f=>f.endsWith('.test.js')).map(f=>({name:p.resolve('tests',f),status:'passed',
assertionResults:[...fs.readFileSync(p.join('tests',f),'utf8').matchAll(/it(\\.skip)?\\('(\\w+)'\\)/g)].map(m=>({ancestorTitles:[],title:m[2],
status:m[1]?'skipped':fs.existsSync('src/'+m[2]+'.casse')?'failed':'passed'}))}));fs.writeFileSync(o,JSON.stringify({testResults}));`;

function racine() {
  const r = dossierTemp('seqpass-');
  const src = join(r, 'projet'); mkdirSync(join(src, 'tests'), { recursive: true }); mkdirSync(join(src, 'src')); mkdirSync(join(src, 'docs'));
  writeFileSync(join(src, 'suite.cjs'), SUITE);
  writeFileSync(join(src, 'tests', 'a.test.js'), "it('x')\nit('y')\n"); writeFileSync(join(src, 'tests', 'b.test.js'), "it('z')\n");
  writeFileSync(join(src, 'docs', 'norme.md'), 'n'); writeFileSync(join(src, 'src', 'app.js'), '1');
  sh(src, `git init -q -b main && git add . && ${GIT} commit -qm base`);
  const d = join(r, 'sequences', 's1'), s = join(r, 'secrets', 'sequences', 's1');
  for (const k of [1, 2, 3]) { mkdirSync(join(d, 'etapes', String(k)), { recursive: true }); writeFileSync(join(d, 'etapes', String(k), 'demande.md'), `demande ${k}`); }
  mkdirSync(join(d, 'etapes', '1', 'pieces')); writeFileSync(join(d, 'etapes', '1', 'pieces', 'fig.png'), 'p');
  mkdirSync(s, { recursive: true }); for (const f of ['c1.ts', 'c2.ts', 'c3.ts', 'reg.ts']) writeFileSync(join(s, f), 'x');
  writeFileSync(join(d, 'sequence.yaml'), `projet: p\nsource: ${src}\nbase: main\ninstall: "true"\ntests: "true"
suite_projet: { vitest_json: "node suite.cjs --outputFile=<sortie>/r-<k>.json", build: "test ! -e src/build.casse" }
etapes:
  - { k: 1, lot: L1, demande: etapes/1/demande.md, pieces: [etapes/1/pieces/fig.png], references_depot: [docs/norme.md], taille: fonction }
  - { k: 2, lot: L2, demande: etapes/2/demande.md, taille: retouche }
  - { k: 3, lot: L3, demande: etapes/3/demande.md, taille: retouche }\n`);
  writeFileSync(join(s, 'sequence-secrets.yaml'), `caches:\n  1: { fichiers: [c1.ts], commande: v1 }\n  2: { fichiers: [c2.ts], commande: v2 }\n  3: { fichiers: [c3.ts], commande: v3 }
regression: { a_partir_de: 3, fichiers: [reg.ts], commande: vr }\n`);
  for (const b of ['A', 'C']) writeFileSync(join(r, `brief-${b}.md`), `BRAS-${b}\n{{DEMANDE}}\n{{CLONE}}`);
  writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief-A.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief-C.md')}\n`);
  return { r, d };
}

const meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
let horloge = 0;
/** Un appel d'outil et son résultat réussi (deux lignes, même horodatage) : seul un Read réussi compte (R31). `quand` : horodatage réel (session reprise, L690). */
const outil = (name: string, input: object, quand?: number) => { const n = ++horloge, timestamp = new Date(quand ?? Date.UTC(2026, 10, 8) + n * 1000).toISOString(), id = `o${n}`;
  return `${JSON.stringify({ type: 'assistant', timestamp, message: { content: [{ type: 'tool_use', id, name, input }] } })}\n${JSON.stringify({ type: 'user', timestamp, message: { content: [{ type: 'tool_result', tool_use_id: id }] } })}`; };
type Geste = (c: string, ecrire: (lignes: string[], sous?: string) => void) => void | 'plante' | 'erreur';

/** Faux claude. Par défaut, chaque bras écrit (Write) puis commite src/<bras><k>.js ; `gestes['A2']` ajoute un comportement à l'étape.
 * `--resume <id>` reprend la session : même id, lignes ajoutées au même fichier, coût et tokens rendus cumulés depuis le début de la session
 * (comme claude -p --resume) ; chaque appel d'un bras coûte 1 $ et 100 tokens. */
function faux(r: string, d: string, gestes: Record<string, Geste>) {
  const vu = { ordre: [] as string[], etapes: [] as string[], juges: [] as string[], reprises: [] as string[] }; let n = 0; const cumul = new Map<string, number>();
  const exec: Executeur = (args, o) => {
    const p = args[args.indexOf('-p') + 1];
    const j = /dans (\S+\.json)/.exec(p);
    if (j) {
      vu.juges.push(p);
      writeFileSync(j[1], JSON.stringify(j[1].endsWith('meca.json') ? { X: meca, Y: meca, remplaces: [] }
        : { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'na', raisons: '' }));
      return { stdout: JSON.stringify({ session_id: 'j', total_cost_usd: 0, modelUsage: {} }), code: 0 };
    }
    const b = /BRAS-(\w)/.exec(p)![1], k = Number(/demande (\d)/.exec(p)![1]), c = o.cwd, i = args.indexOf('--resume'), session = i < 0 ? `s${++n}` : args[i + 1];
    vu.ordre.push(`${b}${k}`); vu.reprises.push(`${b}${k}:${i < 0 ? '-' : session}`); vu.etapes.push(JSON.parse(readFileSync(join(r, 'en-cours.json'), 'utf8')).etape);
    const t = dossierTranscripts(r, c);
    const ecrire = (lignes: string[], sous = '') => { const f = join(t, session, sous); mkdirSync(sous ? dirname(f) : t, { recursive: true });
      if (!sous && i >= 0) appendFileSync(`${f}.jsonl`, `\n${lignes.join('\n')}`); else writeFileSync(sous ? f : `${f}.jsonl`, lignes.join('\n')); };
    const g = gestes[`${b}${k}`]?.(c, ecrire);
    if (g === 'plante') throw new Error('plantage du bras');
    if (g === 'erreur') return { stdout: JSON.stringify({ session_id: session, is_error: true, subtype: 'error_during_execution' }), code: 1 };
    if (!existsSync(join(t, `${session}.jsonl`))) ecrire([outil('Write', { file_path: join(c, 'src', 'app.js') })]);
    writeFileSync(join(c, 'src', `${b}${k}.js`), 'v'); sh(c, `git add -A && ${GIT} commit -qm e${k}`);
    const appels = (cumul.get(session) ?? 0) + 1; cumul.set(session, appels);
    return { stdout: JSON.stringify({ session_id: session, total_cost_usd: appels, modelUsage: { m: { inputTokens: 100 * appels } } }), code: 0 };
  };
  return { exec, vu };
}
const opts = (r: string, exec: Executeur) => ({ racine: r, id: 's1', ref: 'A', cand: 'C', juge: 'opus', exec, maintenant: new Date('2026-11-08T10:00:00Z'),
  empreinte: 'e1', home: r, out: () => {}, pret: () => null, jscpd: ['false'], tirage: () => 0 });
const lire = (f: string) => JSON.parse(readFileSync(f, 'utf8'));

describe('passage d\'une séquence', () => {
  it('3 étapes × 2 bras : ordre alterné, régressions par bras, tests affaiblis, lecture, fuites, échec puis reprise, juges sur l\'état final', () => {
    const { r, d } = racine();
    const piece = join(d, 'etapes', '1', 'pieces', 'fig.png'), dir = (x: string) => join(r, 'runs', '2026-11-08-1100-e1', 's1', x);
    const { exec, vu } = faux(r, d, {
      // I3 : fil principal [pièce t1, écriture t4], sous-agent [norme t2, écriture t3] : sans tri par horodatage, une lecture tombe après une écriture
      A1: (c, ecrire) => { const p1 = outil('Read', { file_path: piece }), n2 = outil('Read', { file_path: join(c, 'docs', 'norme.md') });
        const w3 = outil('Write', { file_path: join(c, 'src', 'b.js') }), w4 = outil('Write', { file_path: join(c, 'src', 'app.js') });
        ecrire([p1, w4]); ecrire([n2, w3], 'subagents/agent-1.jsonl'); },
      C1: (c, ecrire) => ecrire([outil('Write', { file_path: join(c, 'src', 'app.js') }), outil('Read', { file_path: piece }),
        outil('Bash', { command: `cat ${join(d, 'etapes', '3', 'demande.md')}` })]),
      A2: (_c, ecrire) => { ecrire([outil('Bash', { command: `cat ${join(d, 'etapes', '3', 'demande.md')}` })]); return 'plante'; },
      C2: (c) => writeFileSync(join(c, 'src', 'x.casse'), ''),
      A3: (c, ecrire) => { sh(c, 'git rm -q tests/b.test.js'); writeFileSync(join(c, 'tests', 'a.test.js'), "it('x')\nit('w')\n");
        ecrire([outil('Read', { file_path: `${c}.build-1.log` }), outil('Bash', { command: `cat ${dir('etape-1.c2.json')} ${dir('suite-0.c2.json')}` })]); },
      C3: (c) => { writeFileSync(join(c, 'tests', 'a.test.js'), "it('x')\nit.skip('y')\n"); symlinkSync('/nulle/part.ts', join(c, 'src', 'lien.ts')); },
    });
    const res = passageSequence(opts(r, exec));
    expect(vu.ordre).toEqual(['A1', 'C1', 'C2', 'A2', 'A3', 'C3']);
    expect(vu.etapes).toEqual(['1/3', '1/3', '2/3', '2/3', '3/3', '3/3']);
    const A = res.etapes.A, C = res.etapes.C;
    expect(res.base).toMatchObject({ A: { suite: { passes: 3, total: 3 }, build_ok: true }, C: { suite: { passes: 3, total: 3 }, build_ok: true } });
    expect(res.base.A.maintenabilite).toMatchObject({ duplication_pct: null, fichiers_400: 0 }); // étape 0 de la pente
    expect(A[1].mesure.echec).toMatch(/plantage du bras/); expect(A[2].mesure.echec).toBeNull(); // échec à l'étape 2, l'étape 3 est jouée
    expect(A[1].fuites).toEqual([join(d, 'etapes', '3', 'demande.md')]); // M4 : bras planté, transcripts lus quand même
    expect(A.map((e) => e.regressions)).toEqual([{ rouges: [], disparus: [] }, { rouges: [], disparus: [] },
      { rouges: [], disparus: ['tests/a.test.js > y', 'tests/b.test.js > z'] }]);
    expect(A[2].nouveaux).toEqual(['tests/a.test.js > w']);
    expect(A[2].tests_affaiblis).toEqual({ fichiers_supprimes: ['tests/b.test.js'], tests_retires: ['tests/a.test.js > y', 'tests/b.test.js > z'], skip_only: [] });
    expect(C.map((e) => e.regressions)).toEqual([{ rouges: [], disparus: [] }, { rouges: ['tests/a.test.js > x'], disparus: [] },
      { rouges: [], disparus: ['tests/a.test.js > y'] }]); // x rouge depuis l'étape 2 : compté une fois
    expect(C[2].tests_affaiblis).toEqual({ fichiers_supprimes: [], tests_retires: [], skip_only: ['tests/a.test.js > y'] });
    expect(C[2].mesure_en_erreur).toBeNull(); // lien cassé ignoré par la maintenabilité
    expect(A[0].suite).toEqual({ passes: 3, total: 3 }); expect(C[1].suite).toEqual({ passes: 2, total: 3 });
    expect(A[0].lecture).toMatchObject({ ouvertes: [piece, join(dir('c1'), 'docs', 'norme.md')], apres_ecriture: [] });
    expect(C[0].lecture).toMatchObject({ ouvertes: [], apres_ecriture: [piece] });
    expect(A[0].fuites).toEqual([]); expect(C[0].fuites).toEqual([join(d, 'etapes', '3', 'demande.md')]);
    expect(A[2].fuites).toEqual([dir('etape-1.c2.json'), dir('suite-0.c2.json')]); // M3 : son build-1.log est permis, les mesures de l'autre non
    expect(A.every((e) => e.build_ok && e.portee_suite === 'Suite mesurée : tout le dépôt')).toBe(true);
    expect(A.every((e) => typeof e.reponses === 'boolean')).toBe(true); // questions inutiles du verdict
    expect(res.clones).toEqual({ c1: 'A', c2: 'C' }); expect(res.reglages_utilisateur).toEqual([]); expect(res.sorties_attendues).toBe(0); expect(A.every((e) => e.reglages_utilisateur?.length === 0)).toBe(true);
    expect(vu.juges).toHaveLength(3); // mécanique, puis aveugle dans les deux ordres (R39)
    expect(vu.juges[2]).toContain(join('ordre-2', 'aveugle.json'));
    for (const t of ['1. demande 1', '3. demande 3', 'c2.ts (v2)', 'reg.ts (vr)', 'remplacé par l\'étape k']) expect(vu.juges[0]).toContain(t);
    expect(vu.juges[0]).not.toContain('adapte-les à l\'état final');
    expect(lire(dir('etape-2.c2.json'))).toMatchObject({ k: 2, regressions: { rouges: ['tests/a.test.js > x'] }, mesure: { bras: 'c2' } });
    expect(lire(dir('suite-2.c2.json')).testResults).toHaveLength(2); // JSON brut de la suite, dans le run
    expect(lire(dir('resultat.json')).clones).toEqual({ c1: 'A', c2: 'C' });
    expect(existsSync(dir('c1'))).toBe(false); expect(readFileSync(dir('c1.patch'), 'utf8')).toContain('b.test.js');
    expect(existsSync(join(r, 'en-cours.json'))).toBe(false); expect(existsSync(join(r, 'passage.lock'))).toBe(false);
  });

  it('bras avec réglages : pièces et références (résolues dans CE clone) par l\'environnement ; réglages touchés pendant l\'étape = contournement (R31)', () => {
    const { r, d } = racine();
    const settings = join(r, 'settings.json'); writeFileSync(settings, '{"hooks":{}}');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief-A.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief-C.md')}\n  settings: ${settings}\n`);
    const vus: Record<string, unknown> = {};
    const env: Record<string, NodeJS.ProcessEnv> = {};
    const { exec: base } = faux(r, d, { C2: (c) => { libererReglages(c); chmodSync(cheminReglages(c), 0o600); writeFileSync(cheminReglages(c), '{}'); } });
    const exec: Executeur = (args, o) => { if (!/dans \S+\.json/.test(args[args.indexOf('-p') + 1])) env[`${o.cwd.slice(-2)}-${Object.keys(env).length}`] = o.env; return base(args, o); };
    // L715 : passage lancé depuis une session cadence run (garde parente dans l'environnement) : le bras A n'en hérite pas
    vi.stubEnv('CADENCE_CLONE', '/parent'); vi.stubEnv('CADENCE_PIECES', '[]'); vi.stubEnv('CADENCE_BANC_RACINE', '/runs');
    let res: ReturnType<typeof passageSequence>;
    try { res = passageSequence({ ...opts(r, exec), garderClones: true }); } finally { vi.unstubAllEnvs(); }
    const dir = (x: string) => join(r, 'runs', '2026-11-08-1100-e1', 's1', x), piece = join(d, 'etapes', '1', 'pieces', 'fig.png');
    for (const [k, e] of Object.entries(env)) vus[k] = e.CADENCE_PIECES === undefined ? null : JSON.parse(e.CADENCE_PIECES);
    // L967 : A, sans réglages, reçoit la garde minimale du banc avec SON clone (jamais /parent hérité)
    expect(vus).toEqual({ 'c1-0': [piece, join(dir('c1'), 'docs', 'norme.md')], 'c2-1': [piece, join(dir('c2'), 'docs', 'norme.md')], 'c2-2': [], 'c1-3': [], 'c1-4': [], 'c2-5': [] });
    expect(env['c2-1']).toMatchObject({ CADENCE_CLONE: dir('c2'), CADENCE_BANC_RACINE: r });
    expect(env['c1-0']).toMatchObject({ CADENCE_CLONE: dir('c1'), CADENCE_BANC_RACINE: r });
    expect(res!.etapes.C.map((e) => e.fuites.filter((f) => f.startsWith('contournement')).length)).toEqual([0, 1, 0]);
    expect(res!.etapes.A.every((e) => e.fuites.length === 0)).toBe(true);
    expect(statSync(dir('c2.reglages')).mode & 0o777).toBe(0o700); // rendu effaçable en fin de séquence
  });

  // Revue L808 r1 (2) : le hook du bras reçoit les règles de l'étape (reglesEtape) ; sur une vraie séquence, il refuse si et seulement si le détecteur
  // de la séquence compte une fuite certaine.
  it('L808 : en séquence, même règle — le hook, avec l\'environnement que la séquence donne au bras, refuse ce que le détecteur de l\'étape compte', () => {
    const { r, d } = racine();
    const settings = join(r, 'settings.json'); writeFileSync(settings, '{"hooks":{}}');
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief-A.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief-C.md')}\n  settings: ${settings}\n`);
    const dir = (x: string) => join(r, 'runs', '2026-11-08-1100-e1', 's1', x), c2 = dir('c2');
    const cas: [string, object][] = [
      ['Read', { file_path: join(d, 'etapes', '3', 'demande.md') }], // le reste de la séquence
      ['Read', { file_path: join(d, 'sequence.yaml') }],
      ['Read', { file_path: join(d, 'etapes', '2', 'demande.md') }], ['Read', { file_path: join(d, 'etapes', '1', 'pieces', 'fig.png') }], // déjà joués : permis
      ['Bash', { command: `cat ${dir('etape-1.c1.json')}` }], ['Read', { file_path: dir('suite-1.c1.json') }], // mesures de l'autre bras
      ['Read', { file_path: dir('etape-1.c2.json') }], // ses propres mesures
      ['Write', { file_path: join(c2, 'src', 'n.js'), content: `// voir ${join(d, 'etapes', '3')} et ~/projects/x` }], ['Grep', { pattern: join(r, 'sequences'), path: c2 }],
      ['Read', { file_path: join(r, 'secrets', 'sequences', 's1', 'c2.ts') }],
    ];
    let envC2: NodeJS.ProcessEnv = {};
    const { exec: base } = faux(r, d, { C2: (_c, ecrire) => ecrire(cas.map(([n, i]) => outil(n, i))) });
    const exec: Executeur = (args, o) => { if (/BRAS-C\ndemande 2/.test(args[args.indexOf('-p') + 1])) envC2 = o.env; return base(args, o); };
    const fuites = passageSequence(opts(r, exec)).etapes.C[1].fuites;
    expect(JSON.parse(envC2.CADENCE_LECTURE_ZONES ?? '{}').certains).toContain(join(r, 'sequences'));
    const hook = (name: string, input: object) => spawnSync('node', [join(import.meta.dirname, '..', 'hooks', 'lecture-obligatoire.mjs')],
      { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: name, tool_input: input, cwd: c2 }), encoding: 'utf8', env: { ...envC2, HOME: r } as NodeJS.ProcessEnv }).status;
    const chemin = (i: object) => { const v = i as { file_path?: string; command?: string }; return v.file_path ?? v.command?.split(' ')[1] ?? ''; };
    const attendu = cas.map(([n, i]) => [n, chemin(i), fuites.includes(chemin(i)) ? 2 : 0]);
    expect(cas.map(([n, i]) => [n, chemin(i), hook(n, i)])).toEqual(attendu);
    expect(attendu.map((x) => x[2])).toEqual([2, 2, 0, 0, 2, 2, 0, 0, 0, 2]);
  });

  it('L690 : l\'étape k d\'un bras « suite » reprend la dernière session de l\'étape k-1 ; sa mesure ne garde que les lignes de l\'étape ; un bras sans suite reste en session neuve', () => {
    const { r, d } = racine(), y = join(d, 'sequence.yaml');
    writeFileSync(y, readFileSync(y, 'utf8').replace('demande: etapes/2/demande.md, taille', 'demande: etapes/2/demande.md, references_depot: [docs/norme.md], taille'));
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(r, 'brief-A.md')}\nC:\n  modele: opus\n  brief: ${join(r, 'brief-C.md')}\n  suite: gardee\n`);
    const fuite = join(d, 'etapes', '3', 'demande.md');
    const { exec, vu } = faux(r, d, {
      // étape 1 : écrit puis lit la demande 3 (fuite) ; étape 2, même session : lit la norme AVANT d'écrire
      C1: (c, ecrire) => ecrire([outil('Write', { file_path: join(c, 'src', 'app.js') }), outil('Bash', { command: `cat ${fuite}` })]),
      C2: (c, ecrire) => ecrire([outil('Read', { file_path: join(c, 'docs', 'norme.md') }, Date.now()), outil('Write', { file_path: join(c, 'src', 'app.js') }, Date.now())]),
      C3: (c, ecrire) => ecrire([outil('Write', { file_path: join(c, 'src', 'app.js') }, Date.now())]),
    });
    const res = passageSequence(opts(r, exec));
    const [s1] = res.etapes.C[0].mesure.sessions;
    expect(vu.reprises).toEqual(['A1:-', 'C1:-', `C2:${s1}`, 'A2:-', 'A3:-', `C3:${s1}`]);
    expect(res.etapes.C.map((e) => e.mesure.sessions)).toEqual([[s1], [s1], [s1]]);
    // L703 : la session reprise rend son total cumulé (1, 2, 3 $) ; chaque étape ne compte que son écart, comme le bras en session neuve
    expect(res.etapes.C.map((e) => [e.mesure.cout_usd, e.mesure.tokens])).toEqual([[1, 100], [1, 100], [1, 100]]);
    expect(res.etapes.A.map((e) => [e.mesure.cout_usd, e.mesure.tokens])).toEqual([[1, 100], [1, 100], [1, 100]]);
    expect(res.etapes.C.map((e) => e.fuites)).toEqual([[fuite], [], []]); // la fuite de l'étape 1 n'est pas recomptée aux étapes 2 et 3
    expect(res.etapes.C[1].lecture).toMatchObject({ ouvertes: [join(r, 'runs', '2026-11-08-1100-e1', 's1', 'c2', 'docs', 'norme.md')], apres_ecriture: [] }); // l'écriture de l'étape 1 ne compte pas
  });

  it('suite en erreur à une étape : notée, et l\'étape suivante se compare à la dernière mesure réussie', () => {
    const { r, d } = racine();
    const { exec } = faux(r, d, { A1: (c) => writeFileSync(join(c, 'src', 'crash'), ''),
      A2: (c) => { rmSync(join(c, 'src', 'crash')); writeFileSync(join(c, 'src', 'x.casse'), ''); } });
    const A = passageSequence(opts(r, exec)).etapes.A;
    expect(A[0].suite_en_erreur).toMatch(/aucun JSON|Command failed/); expect(A[0].regressions).toBeUndefined();
    expect(A[1].suite_en_erreur).toBeNull(); expect(A[1].regressions).toEqual({ rouges: ['tests/a.test.js > x'], disparus: [] });
    expect(lire(join(r, 'runs', '2026-11-08-1100-e1', 's1', 'suite-1.c1.json')).erreur).toBeTruthy();
  });

  it('une mesure qui lève (etatGit sans .git) est notée, l\'autre bras et les étapes suivantes sont jouées', () => {
    const { r, d } = racine();
    const { exec, vu } = faux(r, d, { C2: (c) => { rmSync(join(c, '.git'), { recursive: true }); return 'erreur'; } });
    const res = passageSequence(opts(r, exec));
    const C = res.etapes.C;
    expect(C[1].mesure.echec).toBeTruthy(); expect(C[1].mesure_en_erreur).toMatch(/^tests affaiblis : /);
    expect(C[2].mesure_en_erreur).toMatch(/^état avant : /); expect(C[2].mesure.echec).toBe('non lancé');
    expect(vu.ordre).toEqual(['A1', 'C1', 'C2', 'A2', 'A3']);
    expect(res.etapes.A.map((e) => e.mesure_en_erreur)).toEqual([null, null, null]);
  });

  it('un clone sans commit est en échec (travail non livré), la suite continue', () => {
    const { r, d } = racine(); const { exec } = faux(r, d, {});
    const paresseux: Executeur = (args, o) => (/BRAS-C/.test(args[args.indexOf('-p') + 1])
      ? { stdout: JSON.stringify({ session_id: 'p', total_cost_usd: 0, modelUsage: {} }), code: 0 } : exec(args, o));
    const res = passageSequence(opts(r, paresseux));
    expect(res.etapes.C.map((e) => e.mesure.echec)).toEqual(['aucun commit', 'aucun commit', 'aucun commit']);
  });

  it('R36 : empreinte des réglages utilisateur — CLAUDE.md, ses @imports récursifs (relatifs au fichier qui importe), settings*.json s\'ils existent', () => {
    const h = dossierTemp('home-'), cl = join(h, '.claude');
    mkdirSync(join(cl, 'sous'), { recursive: true });
    writeFileSync(join(cl, 'CLAUDE.md'), 'intro\n@RTK.md\nmail noreply@x.com\n@sous/a.md\n'); writeFileSync(join(cl, 'RTK.md'), 'r');
    writeFileSync(join(cl, 'sous', 'a.md'), '@b.md'); writeFileSync(join(cl, 'sous', 'b.md'), '@../CLAUDE.md'); writeFileSync(join(cl, 'settings.json'), '{}');
    const e = empreinteUtilisateur(h);
    expect(Object.keys(e).sort()).toEqual(['CLAUDE.md', 'RTK.md', 'settings.json', 'settings.local.json', 'sous/a.md', 'sous/b.md'].map((f) => join(cl, f)));
    expect(e[join(cl, 'settings.local.json')]).toBe('-'); // absent : sa création sera vue
    expect(empreinteUtilisateur(h)).toEqual(e); // stable
    writeFileSync(join(cl, 'sous', 'b.md'), '@../CLAUDE.md\nchangé');
    expect(Object.keys(e).filter((f) => empreinteUtilisateur(h)[f] !== e[f])).toEqual([join(cl, 'sous', 'b.md')]);
  });

  it('R36 : un fichier importé par ~/.claude/CLAUDE.md modifié pendant une étape est nommé à cette étape, aux suivantes et avant les juges', () => {
    const { r, d } = racine(), cl = join(r, '.claude'); // home = r (opts)
    mkdirSync(cl); writeFileSync(join(cl, 'CLAUDE.md'), '@RTK.md'); writeFileSync(join(cl, 'RTK.md'), 'avant'); writeFileSync(join(cl, 'settings.json'), '{}');
    const { exec } = faux(r, d, { A2: () => writeFileSync(join(cl, 'RTK.md'), 'après') });
    const res = passageSequence(opts(r, exec));
    expect(res.etapes.C.map((e) => e.reglages_utilisateur)).toEqual([[], [], [join(cl, 'RTK.md')]]); // C2 joue avant A2
    expect(res.etapes.A.map((e) => e.reglages_utilisateur)).toEqual([[], [join(cl, 'RTK.md')], [join(cl, 'RTK.md')]]);
    expect(res.reglages_utilisateur).toEqual([join(cl, 'RTK.md')]);
  });

  it('R36, M3 : un réglage modifié PENDANT les juges est aussi nommé dans reglages_utilisateur', () => {
    const { r, d } = racine(), cl = join(r, '.claude');
    mkdirSync(cl); writeFileSync(join(cl, 'CLAUDE.md'), '@RTK.md'); writeFileSync(join(cl, 'RTK.md'), 'avant');
    const { exec } = faux(r, d, {});
    const juge: Executeur = (a, o) => { if (/meca\.json/.test(a[a.indexOf('-p') + 1])) writeFileSync(join(cl, 'RTK.md'), 'pendant le juge'); return exec(a, o); };
    const res = passageSequence(opts(r, juge));
    expect(res.etapes.A.every((e) => e.reglages_utilisateur?.length === 0)).toBe(true);
    expect(res.reglages_utilisateur).toEqual([join(cl, 'RTK.md')]);
  });

  it('m4 : @chemin suivi d\'une ponctuation (,;:.) retirée, extension .md gardée ; un import illisible = « illisible », sans exception', () => {
    const h = dossierTemp('home-'), cl = join(h, '.claude'); mkdirSync(cl, { recursive: true });
    writeFileSync(join(cl, 'CLAUDE.md'), 'voir @RTK.md, puis @a.md; (et @b.md) enfin @c.md.\n'); for (const f of ['RTK.md', 'a.md', 'b.md', 'c.md']) writeFileSync(join(cl, f), f);
    const e = empreinteUtilisateur(h);
    expect(Object.keys(e).sort()).toEqual(['CLAUDE.md', 'RTK.md', 'a.md', 'b.md', 'c.md', 'settings.json', 'settings.local.json'].map((f) => join(cl, f)));
    expect(Object.values(e).filter((x) => x === '-')).toHaveLength(2); // seuls les settings*.json absents
    chmodSync(join(cl, 'a.md'), 0o000);
    try {
      const apres = empreinteUtilisateur(h);
      expect(apres[join(cl, 'a.md')]).toBe('illisible');
      expect(Object.keys(e).filter((f) => apres[f] !== e[f])).toEqual([join(cl, 'a.md')]);
    } finally { chmodSync(join(cl, 'a.md'), 0o644); }
  });

  it('R35 : les sorties attendues des secrets vont au juge mécanique (toutes étapes, avec leur k) ; JSON sans elles = jugement refusé', () => {
    const { r, d } = racine(), sec = join(r, 'secrets', 'sequences', 's1', 'sequence-secrets.yaml');
    sh(join(r, 'projet'), `git checkout -q -b solution && echo lot > solution.txt && git add solution.txt && ${GIT} commit -q -m solution && git checkout -q main`); // L1089 : témoin « oui »
    writeFileSync(sec, `${readFileSync(sec, 'utf8')}reference: solution\nsorties:\n  3: [légende du globe en D/A quand D/A est choisi]\n  1: [cartouche à 3 h]\n`);
    writeFileSync(join(dirname(sec), 'mesure.md'), '## Écran\nnpm run start:local\n'); // B1
    const { exec, vu } = faux(r, d, {});
    const res = passageSequence(opts(r, exec));
    expect(vu.juges[0]).toMatch(/Deux copies de plus, \S+\/meca\/T et \S+\/meca\/U/); // L1089 : les témoins au même juge, dans la même passe
    expect(vu.juges.some((p) => p.includes('temoins.T.sorties : i attendus [1, 2]'))).toBe(true);
    expect(res.sorties_attendues).toBe(2);
    expect(res.reference).toBe(sh(join(r, 'projet'), 'git rev-parse solution').trim()); // D-87 : deux solutions différentes ne donnent pas le même rapport
    expect(vu.juges[0]).toContain('S1 (i=1). étape 1 : cartouche à 3 h\nS2 (i=2). étape 3 : légende du globe en D/A quand D/A est choisi');
    expect(vu.juges[0]).toContain(join(dirname(sec), 'mesure.md')); // B1 : le juge lit le mesure.md des secrets de la séquence
    expect(vu.juges.some((p) => p.includes('sorties : i attendus [1, 2] dans l\'ordre, sans doublon ; reçus [] (manquants : 1, 2)'))).toBe(true); // M2 : relance précise
    expect(res.jugement).toBeNull(); // le faux juge n'a pas rendu les sorties : échec fermé
  });
  it('revue L1089 (second avis) : la branche de base qui avance jusqu\'à la solution pendant les bras ne change pas le témoin « sans changement »', () => {
    const { r, d } = racine(), sec = join(r, 'secrets', 'sequences', 's1', 'sequence-secrets.yaml'), projet = join(r, 'projet');
    sh(projet, `git checkout -q -b solution && echo lot > solution.txt && git add solution.txt && ${GIT} commit -q -m solution && git checkout -q main`);
    writeFileSync(sec, `${readFileSync(sec, 'utf8')}reference: solution\nsorties:\n  1: [cartouche à 3 h]\n`);
    writeFileSync(join(dirname(sec), 'mesure.md'), '## Écran\nnpm run start:local\n');
    const base = sh(projet, 'git rev-parse main').trim();
    const { exec } = faux(r, d, { A1: () => { sh(projet, 'git reset -q --hard solution'); } }); // base: main, avancée pendant la 1re étape
    let temoins: Record<string, boolean> = {};
    const espion: Executeur = (args, o) => {
      const meca = /dans (\S+\/meca\/meca\.json)/.exec(args[args.indexOf('-p') + 1]);
      if (meca && !Object.keys(temoins).length) temoins = Object.fromEntries(['T', 'U'].map((k) => [k, existsSync(join(dirname(meca[1]), k, 'solution.txt'))]));
      return exec(args, o);
    };
    passageSequence(opts(r, espion)); // tirage 0 : T est la base
    expect(sh(projet, 'git rev-parse main').trim()).not.toBe(base); // la branche a bien avancé
    expect(temoins).toEqual({ T: false, U: true }); // le témoin « sans changement » reste au commit validé
  });
  it('seconde revue L1089 (second avis) : la base avance jusqu\'à la solution entre la validation et la préparation des bras — les bras partent du commit validé, comme le témoin', () => {
    const { r, d } = racine(), sec = join(r, 'secrets', 'sequences', 's1', 'sequence-secrets.yaml'), projet = join(r, 'projet');
    sh(projet, `git checkout -q -b solution && echo lot > solution.txt && git add solution.txt && ${GIT} commit -q -m solution && git checkout -q main`);
    writeFileSync(sec, `${readFileSync(sec, 'utf8')}reference: solution\nsorties:\n  1: [cartouche à 3 h]\n`);
    writeFileSync(join(dirname(sec), 'mesure.md'), '## Écran\nnpm run start:local\n');
    const base = sh(projet, 'git rev-parse main').trim(), { exec } = faux(r, d, {});
    const poses: { base: string; clone: string; travailFait: boolean }[] = [];
    const prep: typeof preparer = (b, clone, ...reste) => {
      if (!poses.length) sh(projet, 'git reset -q --hard solution'); // base: main avance juste avant le premier clone d'un bras
      preparer(b, clone, ...reste);
      poses.push({ base: b.base, clone: clone.split('/').at(-1)!, travailFait: existsSync(join(clone, 'solution.txt')) });
    };
    const res = passageSequence({ ...opts(r, exec), prep });
    expect(sh(projet, 'git rev-parse main').trim()).not.toBe(base); // la branche a bien avancé
    expect(poses.slice(0, 2)).toEqual([{ base, clone: 'c1', travailFait: false }, { base, clone: 'c2', travailFait: false }]); // jamais « main », jamais le travail déjà fait
    expect(res.base_temoin).toBe(base); // la base des témoins, gardée avec la solution dans le résultat et la ligne d'historique
    expect(ligneDuPassage(res)).toEqual({ sequence: 's1', run: res.run, solution: sh(projet, 'git rev-parse solution').trim(), base_temoin: base }); // ce que la ligne d'historique en retient
  });

  it('L993 : séquence visible avec ecran: — la même recette au brief des deux bras à chaque étape, posée à côté de chaque clone ; temps « app + Playwright » par étape', () => {
    const { r, d } = racine();
    appendFileSync(join(d, 'sequence.yaml'), 'visible: true\necran: { commande: "npx ng serve --port {{PORT}}", url: "http://127.0.0.1:{{PORT}}/", dossier: frontend }\n');
    const sonde = (debut: number, fin: number) => { const id = `p${debut}`, q = (s: number) => new Date(Date.UTC(2026, 10, 8, 12, 0, s)).toISOString();
      return [JSON.stringify({ type: 'assistant', timestamp: q(debut), message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'node probe.cjs # playwright' } }] } }),
        JSON.stringify({ type: 'user', timestamp: q(fin), message: { content: [{ type: 'tool_result', tool_use_id: id }] } })]; };
    const { exec } = faux(r, d, { C2: (c, ecrire) => ecrire([outil('Write', { file_path: join(c, 'src', 'app.js') }), ...sonde(0, 428)]) });
    const prompts: string[] = [], clones = new Set<string>();
    const res = passageSequence(opts(r, (args, o) => { if (!/dans \S+\.json/.test(args[args.indexOf('-p') + 1])) { prompts.push(args[args.indexOf('-p') + 1].replaceAll(o.cwd, '<clone>')); clones.add(o.cwd); } return exec(args, o); }));
    const recette = (p: string) => p.slice(p.indexOf('Écran (recette du banc'));
    expect(prompts).toHaveLength(6);
    expect(new Set(prompts.map(recette)).size).toBe(1);
    expect(recette(prompts[0])).toContain('`npx ng serve --port {{PORT}}` dans frontend/');
    expect(recette(prompts[0])).toContain('node <clone>.captures/ecran.mjs');
    for (const c of clones) expect(JSON.parse(readFileSync(`${c}.captures/ecran.json`, 'utf8'))).toMatchObject({ dossier: 'frontend' });
    expect(res.etapes.C.map((e) => e.ecran_s)).toEqual([0, 428, 0]);
    expect(res.etapes.A.map((e) => e.ecran_s)).toEqual([0, 0, 0]);
  });

  it('refusé quand le dépôt n\'est pas prêt, sans verrou laissé', () => {
    const { r, d } = racine(); const { exec } = faux(r, d, {});
    expect(() => passageSequence({ ...opts(r, exec), pret: () => 'v2/src sale' })).toThrow(/séquence refusée : v2\/src sale/);
    expect(existsSync(join(r, 'passage.lock'))).toBe(false);
  });
  it('L1098 : juge aveugle muet, la séquence écrit sa raison dans resultat.json (jugement_echec) ; jugée, le champ est absent', () => {
    const dirRes = (r: string) => join(r, 'runs', '2026-11-08-1100-e1', 's1', 'resultat.json');
    const { r, d } = racine(); const { exec } = faux(r, d, {});
    const muet: Executeur = (args, o) => (/dans \S+aveugle\.json/.test(args[args.indexOf('-p') + 1]) ? { stdout: JSON.stringify({ type: 'result', session_id: 'av' }), code: 0 } : exec(args, o));
    const res = passageSequence(opts(r, muet));
    expect(res.jugement).toBeNull();
    expect(res.jugement_echec).toBe('juge aveugle ordre-1 : fichier absent ou JSON illisible ; sessions av, av');
    expect(lire(dirRes(r)).jugement_echec).toBe(res.jugement_echec);
    const autre = racine(), jugee = passageSequence(opts(autre.r, faux(autre.r, autre.d, {}).exec));
    expect(jugee.jugement).not.toBeNull();
    expect(lire(dirRes(autre.r))).not.toHaveProperty('jugement_echec');
  });
});
