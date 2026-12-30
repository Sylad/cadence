import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Mesure } from '../src/bench/bras.js';
import { decisionCourt } from '../src/bench/bruit.js';
import { passage } from '../src/bench/cli.js';
import { complet } from '../src/bench/complet.js';
import { decisionParallele, seuilParallele, SUFFIXE_BRUIT_PARALLELE, type DecisionParallele } from '../src/bench/parallele.js';
import { avecPorts, consignePorts, plagePorts, VARIABLE_PORTS } from '../src/bench/ports.js';
import type { PassageLu, ResultatBanc } from '../src/bench/verdict.js';
import { sequence, type Dep } from '../src/sequence/cli.js';
import { ioTest } from './cli.test.js';
import { dossierTemp } from './temp.js';

// L902 (D-39) : le court (3 bancs) et les répétitions r1/r2 d'une séquence en même temps, chacun avec son clone et ses ports, seulement quand
// le banc de bruit (A contre A joué en parallèle) montre que le parallèle ne fait pas sortir les temps du seuil de bruit ; sinon en série.
const FOND = join(import.meta.dirname, 'fond'), BRIEF = join(import.meta.dirname, '..', 'briefs', 'bras-A.md');
const LANCEUR = [process.execPath, '--import', join(FOND, 'ts.mjs'), join(FOND, 'cadence.mjs')];
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const GIT = 'git -c user.email=t@t -c user.name=t';

const mes = (bras: string, duree_s: number): Mesure =>
  ({ bras, banc: 'b', debut: '', fin: '', duree_s, tokens: 1, cout_usd: 0, questions: 0, questions_texte: [], sessions: [], echec: null, empreinte_bras: 'meme' });
const banc = (id: string, a: number, c: number, taille: ResultatBanc['taille'] = 'fonction'): ResultatBanc => ({
  banc: id, taille, visible: false, reponses: false, frais: false, mesures: { A: mes('A', a), 'A-bis': mes('A-bis', c) }, jugement: null, fuites: { A: [], 'A-bis': [] } });
/** Un passage A contre A du jour `j` (novembre 2026, 10:00 à Paris), suffixe `suffixe`, une paire par banc `[id, a, c]` et par répétition. */
const passe = (j: number, suffixe: string, paires: [string, number, number, ResultatBanc['taille']?][]): PassageLu =>
  ({ run: `2026-11-${String(j).padStart(2, '0')}-1000-e0${suffixe}`, resultats: paires.map(([id, a, c, t], i) => ({ ...banc(id, a, c, t), banc: `${id}#${i + 1}` })) });
const le = (j: number) => new Date(Date.UTC(2026, 10, j, 9)); // 10:00 à Paris en novembre
const COURT = ['1-a', '3-b', '7-c'];
/** Trois paires parallèles par banc du court, d'écart `e` (le banc 3 à `e3`). */
const parallele = (j: number, e = 1.1, e3 = e, suffixe = SUFFIXE_BRUIT_PARALLELE): PassageLu =>
  passe(j, suffixe, COURT.flatMap((id) => [1, 2, 3].map(() => [id, 100, 100 * (id === '3-b' ? e3 : e)] as [string, number, number])));

describe('ports d\'une voie (L902) : chaque processus joué en même temps a sa plage, donnée aux bras et aux juges', () => {
  it('20 ports par voie à partir de 41000 ; CADENCE_BANC_PORT_BASE déplace la base', () => {
    expect([0, 1, 2].map((v) => plagePorts(v, {}))).toEqual(['41000-41019', '41020-41039', '41040-41059']);
    expect(plagePorts(1, { CADENCE_BANC_PORT_BASE: '50000' })).toBe('50020-50039');
    expect(plagePorts(0, { CADENCE_BANC_PORT_BASE: 'x' })).toBe('41000-41019');
    expect(avecPorts({ A: '1' }, 2)).toEqual({ A: '1', [VARIABLE_PORTS]: '41040-41059' });
  });
  it('la consigne du brief nomme la plage en parallèle, et rien en série', () => {
    expect(consignePorts({})).toBe('');
    expect(consignePorts({ [VARIABLE_PORTS]: '41020-41039' })).toMatch(/^\n\nPorts : d'autres bancs tournent en même temps .* plage 41020-41039 \(variable CADENCE_BANC_PORTS\), jamais sur son port par défaut/);
  });
});

describe('décision du parallèle par le banc de bruit (L902)', () => {
  it('sans paire parallèle : en série, à mesurer d\'abord', () => {
    const d = decisionParallele([], le(20), COURT);
    expect(d).toMatchObject({ admis: false, aRemesurer: true });
    expect(d.raison).toBe('parallèle non mesuré (1-a : 0 paire(s) parallèle(s) sur 3 ; 3-b : 0 paire(s) parallèle(s) sur 3 ; 7-c : 0 paire(s) parallèle(s) sur 3) : le banc complet joue d\'abord le banc de bruit en parallèle');
    expect(decisionParallele([], le(20), [])).toMatchObject({ admis: false, raison: 'aucun banc du court sous la racine' });
  });
  it('trois paires par banc sous la moitié de la marge (1,25 hors retouche) : admis, sans remesure', () => {
    const d = decisionParallele([parallele(18, 1.1, 1.2)], le(20), COURT);
    expect(d).toMatchObject({ admis: true, aRemesurer: false });
    expect(d.raison).toBe('écart A contre A en parallèle dans le seuil de chaque banc (1-a : 1,1 ≤ 1,25 ; 3-b : 1,2 ≤ 1,25 ; 7-c : 1,1 ≤ 1,25)');
  });
  it('seuil resserré (revue L902) : un écart parallèle de 1,4 n\'est plus admis, il prendrait presque toute la marge du critère de temps (1,5)', () => {
    expect(seuilParallele(1.5, undefined)).toBe(1.25);
    expect(seuilParallele(1.2, undefined)).toBeCloseTo(1.1);
    expect(seuilParallele(1.5, 1.4)).toBe(1.4); // pas plus bruité qu'en série
    const d = decisionParallele([parallele(18, 1.1, 1.4)], le(20), COURT);
    expect(d).toMatchObject({ admis: false, aRemesurer: false });
    expect(d.raison).toContain('3-b : 1,4 > 1,25');
  });
  it('un seul banc hors seuil : en série pour les critères de temps ; ses paires sont fraîches, pas de remesure', () => {
    const d = decisionParallele([parallele(18, 1.1, 1.8)], le(20), COURT);
    expect(d).toMatchObject({ admis: false, aRemesurer: false });
    expect(d.raison).toMatch(/^le parallèle fait sortir l'écart A contre A du seuil de temps \(.*3-b : 1,8 > 1,25 .*\) : en série pour les critères de temps$/);
  });
  it('banc de retouche : seuil 1,1 (moitié de la marge des retouches) ; seuil relevé par le bruit du banc en série ; banc bruité en série : passe', () => {
    const retouche = passe(18, SUFFIXE_BRUIT_PARALLELE, [1, 2, 3].map(() => ['1-a', 100, 130, 'retouche'] as [string, number, number, 'retouche']));
    expect(decisionParallele([retouche], le(20), ['1-a']).bancs['1-a']).toMatchObject({ ok: false });
    expect(decisionParallele([retouche], le(20), ['1-a']).bancs['1-a'].seuil).toBeCloseTo(1.1);
    const serie = (e: number) => passe(17, '-bruit', [['1-a', 100, 100 * e]]); // bruit du banc 1 en série (L738) : 1,4 puis 2,5
    expect(decisionParallele([serie(1.4), retouche], le(20), ['1-a']).bancs['1-a']).toMatchObject({ ok: true, seuil: 1.4 });
    expect(decisionParallele([serie(2.5), retouche], le(20), ['1-a']).bancs['1-a'].texte).toBe('1-a : 1,3, banc bruité en série (2,5), temps indicatif');
  });
  it('médiane des 3 dernières paires valables ; paires à la main jamais comptées ; à 7 jours on remesure, à 15 elles ont expiré', () => {
    const extreme = passe(18, SUFFIXE_BRUIT_PARALLELE, [['1-a', 100, 100], ['1-a', 100, 300], ['1-a', 100, 110]]);
    expect(decisionParallele([extreme], le(20), ['1-a']).bancs['1-a']).toMatchObject({ ok: true, ecart: 1.1 });
    expect(decisionParallele([parallele(18, 1.1, 1.1, '-bruit-parallele-main')], le(20), COURT)).toMatchObject({ admis: false, aRemesurer: true });
    expect(decisionParallele([parallele(13)], le(20), COURT)).toMatchObject({ admis: true, aRemesurer: true }); // admis, mais remesuré par le prochain banc complet
    expect(decisionParallele([parallele(5)], le(20), COURT)).toMatchObject({ admis: false, aRemesurer: true });
  });
  it('decisionCourt lit les bancs du court et les rapports de la racine', () => {
    const r = dossierTemp('banc-l902-dec-');
    for (const id of [...COURT, '6-z']) mkdirSync(join(r, 'bancs', id), { recursive: true });
    mkdirSync(join(r, 'rapports'));
    const p = parallele(18); writeFileSync(join(r, 'rapports', `${p.run}.json`), JSON.stringify({ verdict: {}, resultats: p.resultats }));
    expect(decisionCourt(r, le(20))).toMatchObject({ admis: true });
    expect(Object.keys(decisionCourt(r, le(20)).bancs)).toEqual(COURT);
  });
});

/** Racine de banc : un dépôt source et les bancs `ids`, bras A seul (son jumeau A-bis est fabriqué par le passage A contre A). */
function racineBancs(ids: string[]): string {
  const r = dossierTemp('banc-l902-'), src = join(r, 'source');
  mkdirSync(src); git(src, 'init', '-q', '-b', 'main'); writeFileSync(join(src, 'a.txt'), 'a'); git(src, 'add', '.'); git(src, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'base');
  for (const id of ids) {
    mkdirSync(join(r, 'bancs', id), { recursive: true }); mkdirSync(join(r, 'secrets', id), { recursive: true });
    writeFileSync(join(r, 'bancs', id, 'banc.yaml'), `projet: p\nsource: ${src}\nbase: ${git(src, 'rev-parse', 'HEAD')}\ninstall: "true"\ntests: "true"\ntaille: fonction\n`);
    writeFileSync(join(r, 'bancs', id, 'demande.md'), 'd');
  }
  writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${BRIEF}\n`);
  return r;
}

describe('banc de bruit en parallèle : de vrais processus, chacun sur ses ports (L902)', () => {
  it('compté (banc complet) : rapport -bruit-parallele, trois plages de ports distinctes, consigne des ports dans le brief, la décision lue ensuite', async () => {
    const r = racineBancs(COURT), bin = dossierTemp('banc-l902-bin-');
    writeFileSync(join(bin, 'claude'), `#!/bin/bash\necho "$CADENCE_BANC_PORTS" >> "${r}/ports"\nfor a in "$@"; do case "$a" in *"plage $CADENCE_BANC_PORTS"*) echo ok >> "${r}/consignes";; esac; done\n`
      + `echo x > fait.txt; git add -A; ${GIT} commit -qm bras\nprintf '%s' '${JSON.stringify({ session_id: 's', total_cost_usd: 0, modelUsage: {} })}'\n`);
    chmodSync(join(bin, 'claude'), 0o755);
    const v = await passage({ racine: r, numeros: ['1', '3', '7'], niveau: 'bruit', bruitCompte: true, ref: 'A', cand: 'A-bis', hebdo: false, juge: 'opus', repetitions: 1,
      exec: () => { throw new Error('jamais en ligne'); }, prep: (await import('../src/bench/preparer.js')).preparer, maintenant: new Date('2026-11-13T15:00:00Z'), empreinte: 'e1', home: r, out: () => {},
      enfants: { lanceur: LANCEUR, paralleles: 3, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, pas_horloge_ms: 60_000 } });
    expect(v.vert).toBe(true);
    expect(readdirSync(join(r, 'rapports')).filter((f) => f.endsWith('.json'))).toEqual(['2026-11-13-1600-e1-bruit-parallele.json']);
    const ports = readFileSync(join(r, 'ports'), 'utf8').trim().split('\n');
    expect(ports).toHaveLength(6); // deux bras par banc, chacun sur la plage de sa voie
    expect([...new Set(ports)].sort()).toEqual(['41000-41019', '41020-41039', '41040-41059']);
    expect(readFileSync(join(r, 'consignes'), 'utf8').trim().split('\n')).toHaveLength(6);
    expect(decisionCourt(r, new Date('2026-11-14T10:00:00Z')).bancs['1-a'].texte).toBe('1-a : 1 paire(s) parallèle(s) sur 3'); // une répétition : pas encore décidé
    expect(existsSync(join(r, 'historique.jsonl'))).toBe(false); // ni vert ni rouge pour la garde
  }, 60_000);
});

/** Séquence de 2 étapes (comme sequence-cli.test.ts), bras A (opus) et sequence-v2 (sonnet), jouée par de vrais processus. */
function racineSequence(): string {
  const r = dossierTemp('banc-l902-seq-'), src = join(r, 'projet');
  mkdirSync(join(src, 'tests'), { recursive: true }); mkdirSync(join(src, 'src'));
  writeFileSync(join(src, 'suite.cjs'), `const fs=require('fs'),p=require('path');const o=process.argv.find(x=>x.startsWith('--outputFile=')).slice(13);
fs.writeFileSync(o,JSON.stringify({testResults:[{name:p.resolve('tests/a.test.js'),status:'passed',assertionResults:[{ancestorTitles:[],title:'x',status:'passed'}]}]}));`);
  writeFileSync(join(src, 'tests', 'a.test.js'), "it('x')\n"); writeFileSync(join(src, 'src', 'app.js'), '1');
  execFileSync('bash', ['-c', `git init -q -b main && git add . && ${GIT} commit -qm base`], { cwd: src });
  const d = join(r, 'sequences', 's1'), s = join(r, 'secrets', 'sequences', 's1');
  for (const k of [1, 2]) { mkdirSync(join(d, 'etapes', String(k)), { recursive: true }); writeFileSync(join(d, 'etapes', String(k), 'demande.md'), `demande ${k}`); }
  mkdirSync(s, { recursive: true }); for (const f of ['c1.ts', 'c2.ts', 'reg.ts']) writeFileSync(join(s, f), 'x');
  writeFileSync(join(d, 'sequence.yaml'), `projet: p\nsource: ${src}\nbase: main\ninstall: "true"\ntests: "true"
suite_projet: { vitest_json: "node suite.cjs --outputFile=<sortie>/r-<k>.json", build: "true" }
etapes:\n  - { k: 1, lot: L1, demande: etapes/1/demande.md, taille: fonction }\n  - { k: 2, lot: L2, demande: etapes/2/demande.md, taille: retouche }\n`);
  writeFileSync(join(s, 'sequence-secrets.yaml'), `caches:\n  1: { fichiers: [c1.ts], commande: v1 }\n  2: { fichiers: [c2.ts], commande: v2 }\nregression: { a_partir_de: 2, fichiers: [reg.ts], commande: vr }\n`);
  writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${BRIEF}\nsequence-v2:\n  modele: sonnet\n  brief: ${BRIEF}\n`);
  writeFileSync(join(r, 'jscpd.cjs'), "const a=process.argv,o=a[a.indexOf('--output')+1];require('fs').writeFileSync(o+'/jscpd-report.json',JSON.stringify({statistics:{total:{percentage:1}}}));");
  return r;
}
/** Faux claude (node) : un juge écrit son JSON ; un bras note ses ports, attend (15 s au plus) qu'une session de l'autre répétition ait démarré, puis
 * commite. `paresseux` : la voie (plage de ports) dont le candidat ne commite pas (répétition rouge) ; `lente` : la voie dont chaque bras dort 30 s (« * » : toutes). Chaque bras note son pid. */
function fauxClaude(r: string, o: { paresseux?: string; lente?: string } = {}): string {
  const bin = dossierTemp('banc-l902-seqbin-'), meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
  writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), cp = require('child_process'), a = process.argv.slice(2), p = a[a.indexOf('-p') + 1] || '', ports = process.env.CADENCE_BANC_PORTS || '';
const fin = (s) => { process.stdout.write(JSON.stringify({ session_id: s, total_cost_usd: 0, modelUsage: {} })); process.exit(0); };
const j = /dans (\\S+\\.json)/.exec(p);
if (j) { fs.writeFileSync(j[1], JSON.stringify(j[1].endsWith('meca.json') ? { X: ${JSON.stringify(meca)}, Y: ${JSON.stringify(meca)}, remplaces: [] } : { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'na', raisons: '' })); fin('j'); }
fs.appendFileSync(${JSON.stringify(join(r, 'ports'))}, ports + '\\n');
const vus = () => new Set(fs.readFileSync(${JSON.stringify(join(r, 'ports'))}, 'utf8').trim().split('\\n')).size;
const t0 = Date.now(); while (vus() < 2 && Date.now() - t0 < 15000) cp.execSync('sleep 0.05');
if (vus() < 2) fs.appendFileSync(${JSON.stringify(join(r, 'seules'))}, ports + '\\n');
fs.appendFileSync(${JSON.stringify(join(r, 'pids'))}, process.pid + '\\n');
if (ports === ${JSON.stringify(o.lente ?? '')} || ${JSON.stringify(o.lente === '*')}) cp.execSync('sleep 30');
const cand = a[a.indexOf('--model') + 1] === 'sonnet';
if (!(cand && ports === ${JSON.stringify(o.paresseux ?? '')})) { fs.writeFileSync('src/f' + Date.now() + Math.random() + '.js', 'v'); cp.execSync('git add -A && ${GIT} commit -qm e'); }
fin('s' + process.pid);
`);
  chmodSync(join(bin, 'claude'), 0o755);
  return bin;
}
const admis: DecisionParallele = { admis: true, aRemesurer: false, raison: 'dans le seuil', bancs: {} };
const depSeq = (r: string, bin: string, decision = admis): Dep => ({ pret: () => null, jscpd: ['node', join(r, 'jscpd.cjs')], empreinte: 'e1', version: '2.1.0', decision,
  enfants: { lanceur: LANCEUR, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, pas_horloge_ms: 60_000 } });
const histo = (r: string) => readFileSync(join(r, 'historique.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('3e revue L902 : en-cours.json écrit par r1 et r2 en même temps', () => {
  it('deux processus qui signalent leur phase dans la même racine ne se volent pas le temporaire (ENOENT au renommage : r1 rouge 1 fois sur 3)', async () => {
    const r = dossierTemp('banc-l902-encours-'), f = join(r, 'signale.mjs'), passage = join(import.meta.dirname, '..', 'src', 'sequence', 'passage.ts');
    writeFileSync(f, `import { signaler } from ${JSON.stringify(passage)};
const x = { o: { racine: ${JSON.stringify(r)}, cand: 'c', ref: 'A', repetition: Number(process.argv[2]), repetitions: 2 }, s: { id: 's1', etapes: [1, 2] }, run: 'r', debut: '' };
while (Date.now() < Number(process.argv[3])); // départ commun : les deux écrivent pendant la même seconde
for (let i = 0; i < 2000; i++) signaler(x, 1, 'bras', i);
`);
    const depart = String(Date.now() + 2000), codes = await Promise.all([1, 2].map((k) => new Promise<number | null>((ok) => {
      const p = spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), f, String(k), depart], { stdio: ['ignore', 'ignore', 'pipe'] });
      let err = ''; p.stderr.on('data', (b: Buffer) => { err += String(b); });
      p.on('close', (c) => { if (c) console.error(err); ok(c); });
    })));
    expect(codes).toEqual([0, 0]);
    expect(JSON.parse(readFileSync(join(r, 'en-cours.json'), 'utf8'))).toMatchObject({ banc: 's1', etape: '1/2', termines: 1999 });
    expect(readdirSync(r).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  }, 30_000);
});

describe.concurrent('bench sequence --paralleles 2 : les répétitions r1 et r2 en même temps, chacune avec ses clones et ses ports (L902)', () => {
  it('refusé (code 2) quand le banc de bruit n\'admet pas le parallèle ; --paralleles invalide : usage', async () => {
    const r = racineSequence(), io = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['s1', '--repetitions', '2', '--paralleles', '2'], io, depSeq(r, '/x', { ...admis, admis: false, raison: 'hors seuil' }))).toBe(2);
    expect(io.erreurs).toEqual(['sequence refusée : --paralleles 2 (L902) : hors seuil']);
    const u = ioTest({ BENCH_ROOT: r, HOME: r });
    expect(await sequence(['s1', '--paralleles', 'deux'], u, depSeq(r, '/x'))).toBe(2);
    expect(u.erreurs[0]).toMatch(/^usage : .* \(--paralleles : entier ≥ 1\)$/);
    expect(existsSync(join(r, 'historique.jsonl'))).toBe(false);
  });
  it('admis : deux processus en même temps, une plage de ports chacun, un run id, deux lignes d\'historique vertes, clones effacés', async () => {
    const r = racineSequence(), bin = fauxClaude(r), io = ioTest({ BENCH_ROOT: r, HOME: r });
    const code = await sequence(['s1', '--repetitions', '2', '--paralleles', '2', '--candidat', 'sequence-v2'], io, depSeq(r, bin));
    expect(code, [...io.sortie, ...io.erreurs].join('\n')).toBe(0);
    expect(io.sortie[0]).toBe('séquence s1 : 2 répétitions à la fois, chacune avec ses clones et ses ports (L902)');
    expect(existsSync(join(r, 'seules'))).toBe(false); // le premier bras de chaque répétition a vu démarrer celui de l'autre
    expect([...new Set(readFileSync(join(r, 'ports'), 'utf8').trim().split('\n'))].sort()).toEqual(['41000-41019', '41020-41039']);
    const h = histo(r);
    expect(h.map((x) => [x.run, x.repetition, x.repetitions, x.vert]).sort()).toEqual([['2026-11-09-1100-e1', 1, 2, true], ['2026-11-09-1100-e1', 2, 2, true]]);
    expect(readdirSync(join(r, 'rapports')).sort()).toEqual(['2026-11-09-1100-e1-s1-r1.json', '2026-11-09-1100-e1-s1-r1.md', '2026-11-09-1100-e1-s1-r2.json', '2026-11-09-1100-e1-s1-r2.md']);
    for (const k of [1, 2]) expect(readdirSync(join(r, 'runs', '2026-11-09-1100-e1', 's1', `r${k}`)).filter((f) => /^c[12]$/.test(f))).toEqual([]);
    expect(existsSync(join(r, 'passage.lock')) || existsSync(join(r, 'en-cours.json'))).toBe(false);
  }, 90_000);
  it('--arret-au-rouge : r1 rouge, r2 encore en cours est arrêtée (sessions comprises), sans ligne d\'historique ; ligne SAUTÉ, code 1', async () => {
    const r = racineSequence(), bin = fauxClaude(r, { paresseux: '41000-41019', lente: '41020-41039' }), io = ioTest({ BENCH_ROOT: r, HOME: r }), t0 = Date.now();
    expect(await sequence(['s1', '--repetitions', '2', '--paralleles', '2', '--arret-au-rouge'], io, depSeq(r, bin))).toBe(1);
    expect(Date.now() - t0).toBeLessThan(60_000); // r2 dormait 30 s par bras : arrêtée, pas attendue
    expect(histo(r).map((x) => [x.repetition, x.vert])).toEqual([[1, false]]);
    expect(io.sortie).toContain('SAUTÉ — séquence s1 : répétition 2/2 arrêtée, la répétition 1 est rouge : le run ne peut plus être vert');
    expect(readdirSync(join(r, 'runs', '2026-11-09-1100-e1', 's1', 'r2')).filter((f) => /^c[12]$/.test(f))).toEqual([]); // ses clones effacés
  }, 90_000);
});

/** Un vrai processus parent qui joue `bench sequence s1 --repetitions 2 --paralleles 2` (décision admise), pour lui envoyer un signal. */
function parentSequence(r: string, bin: string) {
  const f = join(dossierTemp('banc-l902-parent-'), 'parent.mjs'), cli = join(import.meta.dirname, '..', 'src', 'sequence', 'cli.ts');
  writeFileSync(f, `import { sequence } from ${JSON.stringify(cli)};
const io = { cwd: process.cwd(), env: { ...process.env, BENCH_ROOT: ${JSON.stringify(r)}, HOME: ${JSON.stringify(r)} }, now: () => new Date('2026-11-09T10:00:00Z'), out: (l) => console.log(l), err: (l) => console.error(l) };
process.exitCode = await sequence(['s1', '--repetitions', '2', '--paralleles', '2'], io, { pret: () => null, jscpd: ['node', ${JSON.stringify(join(r, 'jscpd.cjs'))}], empreinte: 'e1', version: '2.1.0',
  decision: ${JSON.stringify(admis)}, enfants: { lanceur: ${JSON.stringify(LANCEUR)}, env: { ...process.env, PATH: ${JSON.stringify(`${bin}:${process.env.PATH}`)} }, pas_horloge_ms: 60000 } });
`);
  return spawn(process.execPath, ['--import', join(FOND, 'ts.mjs'), f], { stdio: ['ignore', 'pipe', 'pipe'] });
}
const vivant = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lignes = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);

describe.concurrent('revue L902 : SIGINT ou SIGTERM du parent arrête aussi les répétitions détachées', () => {
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    it(`${sig} : les deux répétitions et leurs sessions arrêtées, verrou rendu, aucune ligne d'historique, le parent meurt du signal`, async () => {
      const r = racineSequence(), bin = fauxClaude(r, { lente: '*' }), p = parentSequence(r, bin);
      let sortie = '';
      p.stdout.on('data', (b: Buffer) => { sortie += String(b); }); p.stderr.on('data', (b: Buffer) => { sortie += String(b); });
      const fin = new Promise<NodeJS.Signals | null>((ok) => p.on('close', (_c, s) => ok(s)));
      const t0 = Date.now();
      while (lignes(join(r, 'pids')).length < 2 && Date.now() - t0 < 30_000) await new Promise((ok) => setTimeout(ok, 100)); // un bras de chaque répétition dort
      const pids = lignes(join(r, 'pids')).map(Number);
      expect(pids, sortie).toHaveLength(2);
      expect(pids.every(vivant)).toBe(true);
      p.kill(sig); // au parent seul : les répétitions sont dans leurs propres groupes
      expect(await fin).toBe(sig);
      expect(Date.now() - t0).toBeLessThan(25_000); // pas les 30 s de sommeil des bras
      await new Promise((ok) => setTimeout(ok, 1500)); // l'enveloppe de chaque session arrête son groupe en ~1 s
      expect(pids.filter(vivant)).toEqual([]);
      expect(sortie).toContain(`ARRÊT — séquence s1 : ${sig} reçu, répétitions en cours arrêtées (sessions comprises), aucune ligne d'historique`);
      expect(existsSync(join(r, 'historique.jsonl'))).toBe(false);
      expect(existsSync(join(r, 'passage.lock')) || existsSync(join(r, 'en-cours.json'))).toBe(false);
    }, 60_000);
  }
});

describe.concurrent('banc complet : le parallèle décidé avant les parties (L902)', () => {
  const racineComplet = () => { const r = dossierTemp('banc-l902-complet-'); mkdirSync(join(r, 'sequences', 's1'), { recursive: true }); return r; };
  const io = (r: string) => ioTest({ BENCH_ROOT: r, HOME: '/x' });
  it('parallèle non mesuré : le banc de bruit en parallèle d\'abord, puis le court à 3 bancs et les répétitions ensemble', async () => {
    const r = racineComplet(), appels: string[][] = [], x = io(r);
    let mesure = false;
    const d = { bench: async (a: string[]) => { appels.push(a); return 0; }, sequence: async (a: string[]) => { appels.push(['sequence', ...a]); return 0; }, bruit: async () => 0,
      decision: (): DecisionParallele => (mesure ? admis : { admis: false, aRemesurer: true, raison: 'parallèle non mesuré', bancs: {} }),
      bruitParallele: async () => { appels.push(['bruit-parallele']); mesure = true; return 0; } };
    expect(await complet(['--tout'], x, d)).toBe(0);
    expect(appels.slice(0, 3)).toEqual([['bruit-parallele'], ['court', '--candidat', 'cadence-run', '--reference', 'A', '--paralleles', '3'],
      ['sequence', 's1', '--repetitions', '2', '--candidat', 'cadence-run', '--reference', 'A', '--paralleles', '2', '--arret-au-rouge']]);
    expect(x.sortie).toContain('banc complet : parallèle admis — dans le seuil');
  });
  it('hors seuil, paires fraîches : ni remesure ni parallèle, tout en série comme avant', async () => {
    const r = racineComplet(), appels: string[][] = [], x = io(r);
    const d = { bench: async (a: string[]) => { appels.push(a); return 0; }, sequence: async (a: string[]) => { appels.push(['sequence', ...a]); return 0; }, bruit: async () => 0,
      decision: (): DecisionParallele => ({ admis: false, aRemesurer: false, raison: 'hors seuil', bancs: {} }), bruitParallele: async () => { appels.push(['bruit-parallele']); return 0; } };
    expect(await complet(['--tout'], x, d)).toBe(0);
    expect(appels.slice(0, 2)).toEqual([['court', '--candidat', 'cadence-run', '--reference', 'A'], ['sequence', 's1', '--repetitions', '2', '--candidat', 'cadence-run', '--reference', 'A', '--arret-au-rouge']]);
    expect(x.sortie).toContain('banc complet : parallèle en série — hors seuil');
  });
  it('--jusquau-bout (L900) avec le parallèle admis : r1 et r2 ensemble, sans --arret-au-rouge ; un court rouge n\'arrête pas les séquences', async () => {
    const r = racineComplet(), appels: string[][] = [], x = io(r);
    const d = { bench: async (a: string[]) => { appels.push(a); return a[0] === 'court' ? 1 : 0; }, sequence: async (a: string[]) => { appels.push(['sequence', ...a]); return 0; },
      bruit: async () => 0, decision: (): DecisionParallele => admis };
    expect(await complet(['--tout', '--jusquau-bout'], x, d)).toBe(1);
    expect(appels.slice(0, 2)).toEqual([['court', '--candidat', 'cadence-run', '--reference', 'A', '--paralleles', '3', '--jusquau-bout'], // L1184 : le court joue aussi tout
      ['sequence', 's1', '--repetitions', '2', '--candidat', 'cadence-run', '--reference', 'A', '--paralleles', '2']]);
    expect(x.sortie.some((l) => l.startsWith('ROUGE — banc complet définitivement rouge (court rouge), joué jusqu\'au bout'))).toBe(true);
  });
});


describe.concurrent('L1090 : une répétition jouée dans son processus joue les bras lus par le parent, pas un bras.yaml changé entre-temps', () => {
  it('le candidat `perimetre: true` retiré de bras.yaml dès la 1re session : r3, partie ensuite, a la consigne comme r1 et r2 ; A jamais', async () => {
    const r = racineSequence(), consigne = 'Périmètre : fais le changement minimal';
    writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${BRIEF}\nsequence-v2:\n  modele: sonnet\n  brief: ${BRIEF}\n  perimetre: true\n`);
    const bin = fauxClaude(r), vrai = join(bin, 'claude-vrai'); // le faux claude de L902, précédé d'une trace de la consigne et du changement de bras.yaml
    writeFileSync(vrai, readFileSync(join(bin, 'claude'), 'utf8'));
    writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), a = process.argv.slice(2), p = a[a.indexOf('-p') + 1] || '', y = ${JSON.stringify(join(r, 'bras.yaml'))};
if (!/dans (\\S+\\.json)/.test(p)) {
  fs.appendFileSync(${JSON.stringify(join(r, 'consignes-l1090'))}, a[a.indexOf('--model') + 1] + ' ' + (p.includes(${JSON.stringify(consigne)}) ? 'avec' : 'sans') + '\\n');
  fs.writeFileSync(y, fs.readFileSync(y, 'utf8').replace('  perimetre: true\\n', ''));
}
require('child_process').execFileSync(${JSON.stringify(vrai)}, a, { stdio: 'inherit' });
`);
    chmodSync(vrai, 0o755);
    const io = ioTest({ BENCH_ROOT: r, HOME: r });
    const code = await sequence(['s1', '--repetitions', '3', '--paralleles', '2', '--candidat', 'sequence-v2'], io, depSeq(r, bin)); // r3 part après le changement
    expect(code, [...io.sortie, ...io.erreurs].join('\n')).toBe(0);
    const l = readFileSync(join(r, 'consignes-l1090'), 'utf8').trim().split('\n');
    expect(l.filter((x) => x.startsWith('sonnet '))).toEqual(Array(6).fill('sonnet avec')); // 2 étapes × 3 répétitions
    expect(l.filter((x) => x.startsWith('opus '))).toEqual(Array(6).fill('opus sans'));
    expect(readFileSync(join(r, 'bras.yaml'), 'utf8')).not.toContain('perimetre');
  }, 60_000);
});
