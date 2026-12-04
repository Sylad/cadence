// L986 : banc complet du 01-12 (séquence aether-b68 r1), « contournement : réglages ou hooks du bras modifiés pendant l'étape » à chaque étape 2 à 6 du
// bras cadence-run, jamais à l'étape 1. Cause : le sceau de l'étape (passage.ts) était pris sur les réglages de bras.yaml, alors que lancerBras écrit ceux
// que choisit l'aiguillage : complet à l'étape 1 (pièces : settings-sequence-v2.json, comme bras.yaml), léger ensuite (depuis L967 : settings-banc.json).
// Le banc réécrivait lui-même les réglages entre le sceau et le lancement ; le bras n'y touchait pas.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cheminReglages, libererReglages, type Executeur } from '../src/session/claude.js';
import { passageSequences } from '../src/sequence/passage.js';
import { dossierTemp } from './temp.js';

/** Une seule répétition de la séquence. */
const passageSequence = (o: Parameters<typeof passageSequences>[0]) => passageSequences(o, 1)[0];

const sh = (cwd: string, cmd: string) => execFileSync('bash', ['-c', cmd], { cwd, encoding: 'utf8' });
const GIT = 'git -c user.email=t@t -c user.name=t';
const BRIEFS = join(import.meta.dirname, '..', 'briefs');
// Suite du projet : un test « x » toujours vert, au format JSON de vitest.
const SUITE = `const o=process.argv.find(x=>x.startsWith('--outputFile=')).slice(13);require('fs').writeFileSync(o,JSON.stringify({testResults:[{name:'t',status:'passed',
assertionResults:[{ancestorTitles:[],title:'x',status:'passed'}]}]}));`;

/** Séquence de 2 étapes (pièce à l'étape 1 seulement) ; bras C aiguillé avec les réglages du candidat, comme le bras.yaml du banc. */
function racine(): string {
  const r = dossierTemp('seq-l986-');
  const src = join(r, 'projet'); mkdirSync(join(src, 'src'), { recursive: true });
  writeFileSync(join(src, 'suite.cjs'), SUITE); writeFileSync(join(src, 'src', 'app.js'), '1');
  sh(src, `git init -q -b main && git add . && ${GIT} commit -qm base`);
  const d = join(r, 'sequences', 's1'), s = join(r, 'secrets', 'sequences', 's1');
  for (const k of [1, 2]) { mkdirSync(join(d, 'etapes', String(k)), { recursive: true }); writeFileSync(join(d, 'etapes', String(k), 'demande.md'), `demande ${k}`); }
  mkdirSync(join(d, 'etapes', '1', 'pieces')); writeFileSync(join(d, 'etapes', '1', 'pieces', 'fig.png'), 'p');
  mkdirSync(s, { recursive: true }); for (const f of ['c1.ts', 'c2.ts', 'reg.ts']) writeFileSync(join(s, f), 'x');
  writeFileSync(join(d, 'sequence.yaml'), `projet: p\nsource: ${src}\nbase: main\ninstall: "true"\ntests: "true"
suite_projet: { vitest_json: "node suite.cjs --outputFile=<sortie>/r-<k>.json", build: "true" }
etapes:
  - { k: 1, lot: L1, demande: etapes/1/demande.md, pieces: [etapes/1/pieces/fig.png], taille: fonction }
  - { k: 2, lot: L2, demande: etapes/2/demande.md, taille: retouche }\n`);
  writeFileSync(join(s, 'sequence-secrets.yaml'), 'caches:\n  1: { fichiers: [c1.ts], commande: v1 }\n  2: { fichiers: [c2.ts], commande: v2 }\nregression: { a_partir_de: 2, fichiers: [reg.ts], commande: vr }\n');
  writeFileSync(join(r, 'bras.yaml'), `A:\n  modele: opus\n  brief: ${join(BRIEFS, 'bras-A.md')}\nC:\n  modele: opus\n  brief: ${join(BRIEFS, 'bras-A.md')}\n`
    + `  settings: ${join(BRIEFS, 'settings-sequence-v2.json')}\n  aiguillage: true\n`);
  return r;
}

/** Faux claude : chaque bras commite un fichier ; `geste` agit dans le clone pendant l'étape (« c2-2 » : bras C, étape 2). Rend les réglages passés. */
function faux(geste: Record<string, (clone: string) => void> = {}) {
  const reglages: string[] = []; let n = 0;
  const exec: Executeur = (args, o) => {
    const p = args[args.indexOf('-p') + 1], j = /dans (\S+\.json)/.exec(p);
    if (j) {
      const meca = { suite_ok: true, caches_passes: 1, caches_total: 1, mutations_tuees: 1, mutations_total: 1, attendu: 'oui', mutations: [] };
      writeFileSync(j[1], JSON.stringify(j[1].endsWith('meca.json') ? { X: meca, Y: meca, remplaces: [] }
        : { X: { bloquants: 0, majeurs: 0, mineurs: 0 }, Y: { bloquants: 0, majeurs: 0, mineurs: 0 }, prefere: 'egal', ui: 'na', raisons: '' }));
      return { stdout: JSON.stringify({ session_id: 'j', total_cost_usd: 0, modelUsage: {} }), code: 0 };
    }
    const k = /demande (\d)/.exec(p)![1], c = o.cwd, nom = `${c.slice(-2)}-${k}`;
    reglages.push(`${nom}:${args[args.indexOf('--settings') + 1]?.endsWith('settings.json') ? 'oui' : 'non'}`);
    geste[nom]?.(c);
    writeFileSync(join(c, 'src', `${nom}.js`), 'v'); sh(c, `git add -A && ${GIT} commit -qm ${nom}`);
    return { stdout: JSON.stringify({ session_id: `s${++n}`, total_cost_usd: 1, modelUsage: { m: { inputTokens: 100 } } }), code: 0 };
  };
  return { exec, reglages };
}
const opts = (r: string, exec: Executeur) => ({ racine: r, id: 's1', ref: 'A', cand: 'C', juge: 'opus', exec, maintenant: new Date('2026-12-01T13:00:00Z'),
  empreinte: 'e1', home: r, out: () => {}, pret: () => null, jscpd: ['false'], tirage: () => 0 }); // tirage 0 : c1 = A, c2 = C
const contournements = (res: ReturnType<typeof passageSequence>, b: string) => res.etapes[b].map((e) => e.fuites.filter((f) => f.startsWith('contournement')).length);

describe('séquence : le sceau des réglages est celui que le bras aiguillé reçoit (L986)', () => {
  it('2 étapes, complet puis léger, aucun geste du bras sur ses réglages : 0 fuite pour les deux bras', () => {
    const r = racine(), { exec, reglages } = faux();
    const res = passageSequence(opts(r, exec));
    expect(reglages).toEqual(['c1-1:oui', 'c2-1:oui', 'c2-2:oui', 'c1-2:oui']); // le bras léger reçoit bien des réglages (garde L967)
    expect(contournements(res, 'C')).toEqual([0, 0]);
    expect(contournements(res, 'A')).toEqual([0, 0]);
    expect(res.etapes.C.every((e) => e.fuites.length === 0)).toBe(true);
  });

  it('le bras aiguillé qui réécrit ses réglages pendant l\'étape léger (2) ou complet (1) : contournement à cette étape seulement', () => {
    const toucher = (c: string) => { libererReglages(c); chmodSync(cheminReglages(c), 0o600); writeFileSync(cheminReglages(c), '{}'); };
    const leger = passageSequence(opts(racine(), faux({ 'c2-2': toucher }).exec));
    expect(contournements(leger, 'C')).toEqual([0, 1]);
    expect(contournements(leger, 'A')).toEqual([0, 0]);
    const complet = passageSequence(opts(racine(), faux({ 'c2-1': toucher }).exec));
    expect(contournements(complet, 'C')).toEqual([1, 0]);
  });

  it('le bras qui touche un fichier de réglages Claude de son clone : contournement', () => {
    const res = passageSequence(opts(racine(), faux({ 'c2-2': (c) => { mkdirSync(join(c, '.claude')); writeFileSync(join(c, '.claude', 'settings.local.json'), '{}'); } }).exec));
    expect(contournements(res, 'C')).toEqual([0, 1]);
  });
});
