// L1125 (D-62) : A/B au banc des agents de lecture (Explore, web-fetch, `recherche`) forcés sur Haiku. Données réelles : v2/test/fixtures/flux-agents-lecture-*.jsonl,
// flux `stream-json` du vrai Claude Code 2.1.358 lancé avec et sans le hook (session Opus, appels demandant Sonnet ; l'API était un serveur local factice, le modèle
// relevé est celui que Claude Code a résolu) ; coûts et jetons : releves-banc-2026-11-10.json (banc 2026-11-10-1551-b4bcc9ea9150, aether-b68-court).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Banc } from '../src/bench/banc.js';
import { chargerBras, lancerBras, type Mesure } from '../src/bench/bras.js';
import { depotGit } from '../src/bench/bilan.js';
import { empreinte } from '../src/bench/cli.js';
import { nonCommite } from '../src/bench/refus-complet.js';
import { supplementBras } from '../src/bench/temoin.js';
import { HOOKS, type DefBras, type Executeur } from '../src/session/claude.js';
import type { MesureEtape, ResultatSequence } from '../src/sequence/passage.js';
import { conclureSequence, rapportSequence, verdictSequence } from '../src/sequence/verdict.js';
import { COMPARES, compterAgents, CONSIGNE_RECHERCHE, CRITERES, deciderLecture, defAgentsLecture, LECTEURS, principal, releveAgents } from '../scripts/agents-lecture.mjs';
import { dossierTemp } from './temp.js';

const BRIEFS = join(import.meta.dirname, '..', 'briefs');
const fixture = (f: string) => readFileSync(join(import.meta.dirname, 'fixtures', f), 'utf8');
const [FORCE, SANS, FOND] = ['force', 'sans-hook', 'arriere-plan'].map((n) => fixture(`flux-agents-lecture-${n}.jsonl`));
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ecrire = (d: string, f: string, x: string) => { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), x); };
const A: DefBras = { nom: 'A', modele: 'opus', brief: join(BRIEFS, 'bras-A.md') };

describe('bras.yaml : la clé agents_lecture', () => {
  const charger = (entree: string) => { const r = dossierTemp('l1125-bras-'); writeFileSync(join(r, 'bras.yaml'), `a:\n  modele: opus\n  brief: b.md\n${entree}`); return chargerBras(r).a; };
  it('true force ; absente, aucune clé', () => {
    expect(charger('  agents_lecture: true\n').agents_lecture).toBe(true);
    expect('agents_lecture' in charger('')).toBe(false);
  });
  it.each([['oui', '"oui"'], ['false', 'false'], ['', 'null'], ['haiku', '"haiku"']])('agents_lecture: %s refusé, bras et valeur nommés', (v, dit) => {
    expect(() => charger(`  agents_lecture: ${v}\n`)).toThrow(`bras « a » : agents_lecture: ${dit} refusé`);
  });
  it.each(['vanilla', 'temoin'])('avec %s: true, refusé : ce bras ne recevrait pas le hook', (k) => {
    expect(() => defAgentsLecture('a', { [k]: true, agents_lecture: true })).toThrow(`bras « a » : agents_lecture et ${k} refusés ensemble`);
  });
  it('dans bras.yaml aussi, sur un bras vanilla complet', () => {
    const md = join(dossierTemp('l1125-md-'), 'CLAUDE.md'); writeFileSync(md, '# court\n');
    const vanilla = `  vanilla: true\n  claude_md: ${md}\n`;
    expect(charger(vanilla).vanilla).toBeTruthy();
    expect(() => charger(`${vanilla}  agents_lecture: true\n`)).toThrow('agents_lecture et vanilla refusés ensemble');
  });
});

function lancer(d: DefBras, stdout = FORCE): { args: string[]; reglages: { hooks?: { PreToolUse?: { matcher: string; hooks: { command: string }[] }[] } }; m: Mesure } {
  const r = dossierTemp('l1125-banc-'), dir = join(r, 'bancs', '1-t'), clone = join(r, 'runs', 'x', '1-t', 'c1');
  ecrire(dir, 'demande.md', 'Corrige le classement.'); ecrire(clone, 'a.txt', 'a\n');
  g(clone, 'init', '-q'); g(clone, 'add', '-A'); g(clone, 'commit', '-qm', 'base');
  const b: Banc = { id: '1-t', dir, secrets: join(r, 's'), projet: 't', source: '/s', base: 'abc1234', install: 'true', tests: 'true', visible: false, taille: 'fonction', frais: false, reponses: false };
  const vus: string[][] = [], reglages: string[] = [];
  const exec: Executeur = (args) => { vus.push(args); const i = args.indexOf('--settings'); if (i >= 0) reglages.push(readFileSync(args[i + 1], 'utf8')); return { stdout, code: 0 }; };
  const m = lancerBras(b, d, clone, exec, () => new Date(), { pieces: [], racine: '' });
  return { args: vus[0], reglages: JSON.parse(reglages[0] ?? '{}'), m };
}
const forceurs = (r: ReturnType<typeof lancer>['reglages']) => (r.hooks?.PreToolUse ?? []).filter((h) => h.hooks.some((x) => x.command.includes('agents-lecture.mjs')));

describe('le bras lancé', () => {
  it('reçoit la consigne, l\'agent recherche en lecture seule sur Haiku et le hook ; un bras sans la clé, rien', () => {
    const avec = lancer({ ...A, agents_lecture: true }), sans = lancer(A);
    expect(avec.args[avec.args.indexOf('-p') + 1]).toContain(`Corrige le classement.\n\n${CONSIGNE_RECHERCHE}\n`);
    const { recherche } = JSON.parse(avec.args[avec.args.indexOf('--agents') + 1]);
    expect(recherche).toMatchObject({ model: 'haiku', tools: ['Read', 'Grep', 'Glob'] });
    expect(forceurs(avec.reglages)).toHaveLength(1);
    expect(avec.args[avec.args.indexOf('--model') + 1]).toBe(sans.args[sans.args.indexOf('--model') + 1]); // la session, donc la relecture, garde son modèle
    expect(sans.args).not.toContain('--agents');
    expect(sans.args.join('\n')).not.toContain(CONSIGNE_RECHERCHE);
    expect(forceurs(sans.reglages)).toEqual([]);
    expect(avec.m.empreinte_bras).not.toBe(sans.m.empreinte_bras);
  });
  it('un bras aiguillé (nom, brief et modèle refaits) garde le hook et l\'agent', () => {
    const { args, reglages } = lancer({ ...A, nom: 'B', aiguillage: true, agents_lecture: true });
    expect(forceurs(reglages)).toHaveLength(1);
    expect(args).toContain('--agents');
  });
  it('les hooks du fichier de réglages du bras restent (settings-banc.json)', () => {
    const settings = join(BRIEFS, 'settings-banc.json'), duFichier = JSON.parse(readFileSync(settings, 'utf8').replaceAll('{{HOOKS}}', HOOKS)).hooks;
    const s = supplementBras({ ...A, settings, agents_lecture: true }, {}) as { hooks: Record<string, unknown[]> };
    expect(Object.keys(duFichier).length).toBeGreaterThan(0);
    expect(s.hooks.PreToolUse.slice(0, -1)).toEqual(duFichier.PreToolUse ?? []);
    for (const k of Object.keys(duFichier).filter((x) => x !== 'PreToolUse')) expect(s.hooks[k]).toEqual(duFichier[k]);
  });
  it('chaque bras relève ses agents et leur modèle réel, le bras forcé dit aussi sa table', () => {
    expect(lancer({ ...A, agents_lecture: true }).m.agents).toEqual({ forces: LECTEURS, vus: { Explore: { 'claude-haiku-5-5': 1 }, recherche: { 'claude-haiku-5-5': 1 }, 'general-purpose': { 'claude-sonnet-5-6': 1 } } });
    expect(lancer(A, SANS).m.agents).toEqual({ vus: { Explore: { 'claude-sonnet-5-6': 1 }, recherche: { 'claude-sonnet-5-6': 1 }, 'general-purpose': { 'claude-sonnet-5-6': 1 } } });
  });
});

describe('le hook posé par le bras', () => {
  const commande = () => forceurs(lancer({ ...A, agents_lecture: true }).reglages)[0].hooks[0].command;
  const jouer = (c: string, entree: unknown) => { const r = spawnSync('bash', ['-c', c], { input: typeof entree === 'string' ? entree : JSON.stringify(entree), encoding: 'utf8' }); expect(r.status, r.stderr).toBe(0); return r.stdout; };
  it('force Haiku sur les trois agents de lecture, même quand l\'appel demande un autre modèle, sans toucher au reste ni décider d\'une permission', () => {
    const c = commande();
    for (const t of ['Explore', 'web-fetch', 'recherche']) for (const outil of ['Agent', 'Task']) {
      const appel = { subagent_type: t, prompt: 'cherche « é »', description: 'd', model: 'sonnet' };
      expect(JSON.parse(jouer(c, { tool_name: outil, tool_input: appel }))).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...appel, model: 'haiku' } } });
    }
  });
  it('laisse general-purpose, un agent voisin, un appel sans type, un autre outil et une entrée illisible', () => {
    const c = commande();
    for (const t of ['general-purpose', 'explore', 'recherche-code', undefined]) expect(jouer(c, { tool_name: 'Agent', tool_input: { subagent_type: t, model: 'opus' } })).toBe('');
    expect(jouer(c, { tool_name: 'Bash', tool_input: { subagent_type: 'Explore' } })).toBe('');
    expect(jouer(c, '{pas du json')).toBe('');
  });
});

describe('le relevé des agents', () => {
  it('arrière-plan : lu au lancement, un appel compté une fois', () => {
    const r = releveAgents({}); compterAgents(r, FOND);
    expect(r).toEqual({ vus: { Explore: { 'claude-haiku-5-5': 1 }, recherche: { 'claude-haiku-5-5': 1 } } });
  });
  it('sans resolvedModel, « inconnu », jamais le modèle demandé ; les sessions s\'additionnent', () => {
    const r = releveAgents({}); compterAgents(r, SANS.replaceAll('"resolvedModel"', '"autre"')); compterAgents(r, SANS);
    expect(r.vus.Explore).toEqual({ inconnu: 1, 'claude-sonnet-5-6': 1 });
  });
});

type Session = { total_cost_usd: number; modelUsage: Record<string, Record<string, number>> };
const RELEVES = JSON.parse(fixture('releves-banc-2026-11-10.json')) as Record<'r1' | 'r2', Record<'neuve' | 'gardee', Session[][]>>;
function etape(k: number, sessions: Session[], forces: boolean): MesureEtape {
  const somme = (f: (s: Session) => number) => sessions.reduce((n, s) => n + f(s), 0);
  return { k, portee_suite: 'tout', fuites: [], fuites_a_verifier: [], suite_en_erreur: null, mesure_en_erreur: null,
    mesure: { bras: 'x', banc: 's', debut: '', fin: '', duree_s: 100, tokens: somme((s) => Object.values(s.modelUsage).flatMap((u) => Object.values(u)).reduce((a, b) => a + b, 0)), cout_usd: somme((s) => s.total_cost_usd),
      questions: 0, questions_texte: [], sessions: [], echec: null, agents: forces ? { forces: { ...LECTEURS }, vus: { recherche: { 'claude-haiku-5-5': 2 } } } : { vus: {} } },
    lecture: { ouvertes: ['p1'], manquantes: [], apres_ecriture: [], partielles: [] }, suite: { passes: 10, total: 10 }, regressions: { rouges: [], disparus: [] }, nouveaux: ['n'],
    tests_affaiblis: { fichiers_supprimes: [], tests_retires: [], skip_only: [] }, build_ok: true, maintenabilite: { duplication_pct: 2, plus_gros: [], fichiers_400: 1 } };
}
const total = (l: Session[][]) => l.flat().reduce((n, s) => n + s.total_cost_usd, 0);
/** Une répétition : le moins cher des deux passages relevés tient le bras B, l'autre le bras A (`inverse` : le contraire). */
function rep(r: 'r1' | 'r2', inverse = false, f: (x: ResultatSequence) => void = () => {}): ResultatSequence {
  const [bas, haut] = [RELEVES[r].neuve, RELEVES[r].gardee].sort((a, b) => total(a) - total(b)), [a, c] = inverse ? [bas, haut] : [haut, bas];
  const base = () => ({ suite: { passes: 10, total: 10 }, build_ok: true, maintenabilite: { duplication_pct: 2, plus_gros: [], fichiers_400: 1 } });
  const meca = () => ({ suite_ok: true, caches_passes: 10, caches_total: 12, mutations_tuees: 5, mutations_total: 6, attendu: 'oui' as const, mutations: [] });
  const x: ResultatSequence = { run: 'r1', sequence: 'aether-b68-court', clones: { c1: 'A', c2: 'B' }, base: { A: base(), B: base() }, reglages_utilisateur: [], sorties_attendues: 0,
    etapes: { A: a.map((s, i) => etape(i + 1, s, false)), B: c.map((s, i) => etape(i + 1, s, true)) }, jugement: { meca: { A: meca(), B: meca() }, remplaces: [], defauts: {}, prefere: 'egal', ui: 'na', raisons: '' } };
  for (const b of ['A', 'B']) sorties(x, b, ['oui', 'oui']); // deux sorties attendues tenues, témoins calibrés : sans elles, le critère du banc n'existe pas
  f(x);
  return x;
}
/** Comme la commande : la décision reçoit le verdict de `verdictSequence` de chaque répétition, ici jugé au cumul de toutes. */
const deciderDe = (ref: string, cand: string, r: ResultatSequence[]) => deciderLecture(r, ref, cand, r.map((x) => verdictSequence(x, ref, cand, { rs: r, n: r.length })));
const decider = (...r: ResultatSequence[]) => deciderDe('A', 'B', r);
type V = 'oui' | 'non' | 'incertain';
const jugees = (verdicts: V[], k = (i: number) => i + 1) => verdicts.map((verdict, i) => ({ i: i + 1, k: k(i), sortie: `s${i}`, verdict, preuve: 'p' }));
/** Les deux témoins de calibrage (L1089) : la base doit obtenir « non », la solution de référence « oui » ; `defaut` : les sorties i où la base obtient « oui ». */
const temoins = (n: number, defaut: number[] = []) => ({ vide: jugees(Array.from({ length: n }, (_, i): V => (defaut.includes(i + 1) ? 'oui' : 'non'))), reference: jugees(Array.from({ length: n }, (): V => 'oui')) });
const sorties = (x: ResultatSequence, b: string, verdicts: V[]) => { x.sorties_attendues = 2; x.jugement!.temoins = temoins(2); x.jugement!.meca[b].sorties = jugees(verdicts); };

describe('la décision, sur les coûts réels du 10-11', () => {
  it('coût en baisse à chaque répétition, rien de perdu : ADOPTER', () => {
    const d = decider(rep('r1'), rep('r2'));
    expect(d.decision).toBe('ADOPTER');
    expect(d.raisons[0]).toContain('en baisse à chaque répétition');
  });
  it('coût en hausse, ou égal : RETIRER', () => {
    expect(decider(rep('r1', true), rep('r2', true)).decision).toBe('RETIRER');
    const egal = (x: ResultatSequence) => { x.etapes.B.forEach((e, i) => { e.mesure.cout_usd = x.etapes.A[i].mesure.cout_usd; }); };
    expect(decider(rep('r1', false, egal), rep('r2', false, egal)).decision).toBe('RETIRER');
  });
  it('répétitions qui se contredisent sur le coût, ou une seule répétition : INCONNU', () => {
    expect(decider(rep('r1'), rep('r2', true))).toMatchObject({ decision: 'INCONNU', raisons: [expect.stringContaining('à 1 répétition(s) sur 2')] });
    expect(decider(rep('r1')).raisons).toEqual(['1 répétition, il en faut 2']);
  });
  const pertes: [string, (e: MesureEtape) => void, string][] = [
    ['une régression', (e) => { e.regressions = { rouges: ['t'], disparus: [] }; }, '« régressions » non tenu au verdict du banc, répétition 1 : 1 contre 0'],
    ['un test disparu', (e) => { e.regressions = { rouges: [], disparus: ['t'] }; }, 'tests disparus : 1 contre 0'],
    ['un test affaibli', (e) => { e.tests_affaiblis = { fichiers_supprimes: [], tests_retires: [], skip_only: ['t'] }; }, 'tests affaiblis : 1 contre 0']];
  it.each(pertes)('%s chez B seul, même moins cher : RETIRER ; des deux côtés, pas une perte', (_, f, raison) => {
    const d = decider(rep('r1', false, (x) => f(x.etapes.B[1])), rep('r2'));
    expect(d.decision).toBe('RETIRER');
    expect(d.raisons).toContain(raison);
    expect(decider(rep('r1', false, (x) => { f(x.etapes.A[1]); f(x.etapes.B[1]); }), rep('r2')).decision).toBe('ADOPTER');
  });
  it('une sortie attendue « non » chez B : RETIRER ; « incertain », sortie non jugée ou juge absent : INCONNU', () => {
    const avec = (l: V[]) => decider(rep('r1', false, (x) => { sorties(x, 'B', l); }), rep('r2'));
    expect(avec(['oui', 'oui']).decision).toBe('ADOPTER');
    expect(avec(['oui', 'non'])).toMatchObject({ decision: 'RETIRER', raisons: [1, 2].map((n) => expect.stringContaining(`« sorties attendues vérifiées » non tenu au verdict du banc, répétition ${n} : 3/4 contre 4/4`)) }); // jugé au cumul : dit par chaque rapport
    for (const l of [['oui', 'incertain'], ['oui']] as const) expect(avec([...l])).toMatchObject({ decision: 'INCONNU', raisons: ['répétition 1 : B : sortie attendue non jugée, ou « incertaine » pour ce bras seul (juge absent compris)'] });
    expect(decider(rep('r1', false, (x) => { x.jugement = null; }), rep('r2')).decision).toBe('INCONNU');
  });
  it('une perte mesurée et une mesure absente ailleurs : INCONNU, la perte n\'est pas chiffrable sur tout le passage', () => {
    const d = decider(rep('r1', false, (x) => { x.etapes.B[1].regressions = { rouges: ['t'], disparus: [] }; }), rep('r2', false, (x) => { x.etapes.A[0].regressions = undefined; }));
    expect(d.decision).toBe('INCONNU');
    expect(d.raisons.join('\n')).toContain('répétition 2 : A : ');
  });
  it('le verdict du banc manque, n\'a pas le critère, ou ne juge les sorties qu\'à titre indicatif (cumul pas fini, séquence sans sorties) : INCONNU, jamais ADOPTER', () => {
    const rs = [rep('r1'), rep('r2')], v = rs.map((x) => verdictSequence(x, 'A', 'B', { rs, n: 2 }));
    expect(deciderLecture(rs, 'A', 'B', v).decision).toBe('ADOPTER');
    expect(deciderLecture(rs, 'A', 'B')).toEqual({ decision: 'INCONNU', raisons: ['répétition 1 : verdict du banc absent ou sans critère « régressions »', 'répétition 2 : verdict du banc absent ou sans critère « régressions »',
      'aucun rapport ne juge « sorties attendues vérifiées » au cumul des répétitions (séquence sans sorties attendues, ou verdict du banc absent)'] });
    const sans = (nom: string) => v.map((x) => ({ ...x, criteres: x.criteres.filter((c) => c.nom !== nom) }));
    expect(deciderLecture(rs, 'A', 'B', [v[0], sans(CRITERES.regressions)[1]])).toEqual({ decision: 'INCONNU', raisons: ['répétition 2 : verdict du banc absent ou sans critère « régressions »'] });
    expect(deciderLecture(rs, 'A', 'B', sans(CRITERES.sorties)).decision).toBe('INCONNU');
    const indicatif = rs.map((x) => verdictSequence(x, 'A', 'B', { rs: [x], n: 3 })); // le cumul de 3 répétitions n'est pas fini : critère non bloquant, « cette répétition seule »
    expect(indicatif.map((x) => x.criteres.find((c) => c.nom === CRITERES.sorties)?.bloquant)).toEqual([false, false]);
    expect(deciderLecture(rs, 'A', 'B', indicatif).raisons).toEqual([expect.stringContaining('aucun rapport ne juge « sorties attendues vérifiées » au cumul')]);
    const nues = [rep('r1', false, (x) => { x.sorties_attendues = 0; }), rep('r2', false, (x) => { x.sorties_attendues = 0; })]; // séquence sans sorties attendues : le critère n'existe pas
    expect(decider(...nues).decision).toBe('INCONNU');
    expect(deciderLecture(rs, 'A', 'B', v.map((x) => ({ ...x, criteres: x.criteres.map((c) => (c.nom === CRITERES.regressions ? { ...c, ok: undefined } : c)) }))).decision).toBe('RETIRER'); // tenu = ok vrai, rien d'autre
  });
  it('un passage lancé avec le bras forcé pour référence : son verdict compare dans l\'autre sens, la perte de B y est tenue ; INCONNU, pas ADOPTER', () => {
    const rs = [rep('r1', false, (x) => { x.etapes.B[1].regressions = { rouges: ['t'], disparus: [] }; }), rep('r2')], aLEnvers = rs.map((x) => verdictSequence(x, 'B', 'A', { rs, n: 2 }));
    expect(aLEnvers[0].criteres.find((c) => c.nom === CRITERES.regressions)).toMatchObject({ valeur: '0 contre 1', seuil: '≤ B', ok: true });
    expect(deciderLecture(rs, 'A', 'B', aLEnvers)).toEqual({ decision: 'INCONNU', raisons: [1, 2].map((n) => `répétition ${n} : le verdict du banc prend un autre bras que A pour référence (seuil « ≤ B ») : le bras forcé doit être le candidat du passage`) });
    expect(decider(...rs).decision).toBe('RETIRER');
  });
  // Revue du 30-12, 08 h (pièce cadence-L1125.md du lead, hors du dépôt, jointe au run ; défaut 1 et second avis 1 et 2 ; arbitrage du lead au plan, L1125, 30-12 08 h 26) : la règle
  // maison « conforme, par étape » masquait toute perte du bras forcé à une étape où la référence était déjà « non ». La décision lit les critères de
  // verdictSequence. Revue du 30-12, 10 h 02 (même pièce, défauts 1 et 2, sortie observée des deux preuves) : le rapport réel
  // ~/bench-cadence/rapports/2026-12-18-1949-56c6e3c4168a-aether-b68-court-r1.json — bras `cadence-run` (référence) et `A`, sorties attendues aux étapes
  // 1,1,1,1,2,2,3,3, verdict rouge sur le seul « pièces lues avant le code 1/2 (cadence-run : 2/2) » — et .cadence/connaissances.md (8 sorties dont 5 à
  // témoin en défaut, S7 et S8 mesurables à l'étape 3, « 2/6 contre 2/6 » et « 0 contre 0 » sur deux répétitions). Le fichier n'est ni dans le dépôt ni
  // sur cette machine : LE_1812 est ce rapport réduit aux champs que la décision lit, d'après ces deux pièces. Supposé : l'étape (1) où les deux pièces
  // sont à lire, et que la pièce non lue par A est « manquante » ; les coûts sont ceux du 10-11.
  const LE_1812 = { ref: 'cadence-run', cand: 'A', k: [1, 1, 1, 1, 2, 2, 3, 3], defaut: [1, 2, 3, 4, 6], non: [5, 8] };
  const lit = (x: ResultatSequence, b: string, ouvertes: string[], manquantes: string[]) => x.etapes[b].forEach((e, i) => { e.lecture = { ouvertes: i ? [] : ouvertes, manquantes: i ? [] : manquantes, apres_ecriture: [], partielles: [] }; });
  /** Le passage du 18-12 : `cadence-run` (2 pièces lues sur 2) contre `A` (1 sur 2). */
  const du1812 = (r: 'r1' | 'r2', f: (x: ResultatSequence) => void = () => {}): ResultatSequence => {
    const x = rep(r), j = x.jugement!, s = () => jugees(LE_1812.k.map((_, i): V => (LE_1812.non.includes(i + 1) ? 'non' : 'oui')), (i) => LE_1812.k[i]);
    const y: ResultatSequence = { ...x, sorties_attendues: 8, clones: { c1: 'cadence-run', c2: 'A' }, base: { 'cadence-run': x.base.A, A: x.base.B }, etapes: { 'cadence-run': x.etapes.A, A: x.etapes.B },
      jugement: { ...j, temoins: temoins(8, LE_1812.defaut), meca: { 'cadence-run': { ...j.meca.A, sorties: s() }, A: { ...j.meca.B, sorties: s() } } } };
    lit(y, 'cadence-run', ['p1', 'p2'], []); lit(y, 'A', ['p1'], ['p2']);
    f(y);
    return y;
  };
  /** Ce que le lead jouera (preuve du défaut 1 de la revue) : le bras A du 18-12 pour référence, et pour bras forcé `B`, sa copie exacte à `facteur` fois son coût. */
  const COPIE = { ref: 'A', cand: 'B' }, COPIE_BRAS = ['A', 'B'];
  const copie1812 = (r: 'r1' | 'r2', f: (x: ResultatSequence) => void = () => {}, facteur = 0.8): ResultatSequence => {
    const x = du1812(r), a = x.etapes.A.map((e) => ({ ...e, mesure: { ...e.mesure, agents: { vus: {} } } })), b = structuredClone(a);
    for (const e of b) { e.mesure.cout_usd *= facteur; e.mesure.agents = { forces: { ...LECTEURS }, vus: { Explore: { 'claude-haiku-5-5': 1 } } }; }
    const y: ResultatSequence = { ...x, clones: { c1: 'A', c2: 'B' }, base: { A: x.base.A, B: structuredClone(x.base.A) }, etapes: { A: a, B: b }, jugement: { ...x.jugement!, meca: { A: x.jugement!.meca.A, B: structuredClone(x.jugement!.meca.A) } } };
    f(y);
    return y;
  };
  const rouges = (v: ReturnType<typeof verdictSequence>) => v.criteres.filter((c) => c.bloquant && !c.ok).map((c) => `${c.nom} ${c.valeur}`);
  const deciderCopie = (f?: (x: ResultatSequence) => void, facteur = 0.8) => { const rs = [copie1812('r1', f, facteur), copie1812('r2', f, facteur)]; return { d: deciderDe(COPIE.ref, COPIE.cand, rs), v: verdictSequence(rs[1], COPIE.ref, COPIE.cand, { rs, n: 2 }) }; };
  const decider1812 = deciderCopie;
  const critere = (v: ReturnType<typeof verdictSequence>, nom: string) => { const c = v.criteres.find((x) => x.nom === nom)!; return [c.valeur.split(' ').slice(0, 3).join(' '), c.ok]; };
  const perdUnTest = (b: string) => (x: ResultatSequence) => { x.etapes[b][2].regressions!.rouges.push(x.etapes[b][1].nouveaux![0]); x.etapes[b][2].suite!.passes--; }; // la preuve du second avis, défaut 1
  const perdS7 = (b: string) => (x: ResultatSequence) => { x.jugement!.meca[b].sorties![6].verdict = 'non'; }; // la preuve du second avis, défaut 2
  it('la fixture « 18-12 » reprend les étapes et le verdict du vrai rapport : sorties aux étapes 1,1,1,1,2,2,3,3, rouge sur le seul « pièces lues avant le code » ; A lit moins que sa référence : RETIRER', () => {
    const rs = [du1812('r1'), du1812('r2')], v = verdictSequence(rs[0], 'cadence-run', 'A', { rs, n: 2 });
    expect(rs[0].jugement!.meca.A.sorties!.map((s) => s.k).join()).toBe('1,1,1,1,2,2,3,3');
    expect([v.vert, rouges(v)]).toEqual([false, ['pièces lues avant le code 1/2 (cadence-run : 2/2)']]); // la sortie observée de la preuve du défaut 2
    expect([critere(v, CRITERES.regressions), critere(v, CRITERES.sorties)]).toEqual([['0 contre 0', true], ['2/6 contre 2/6', true]]);
    expect(deciderDe('cadence-run', 'A', rs)).toEqual({ decision: 'RETIRER', raisons: [1, 2].map((n) => `« pièces lues avant le code » : A fait moins bien que cadence-run, répétition ${n} : 1/2 (cadence-run : 2/2)`) });
  });
  it('18-12, la copie exacte de la référence A, 20 % moins chère : le verdict reste rouge sur « pièces lues avant le code » des deux côtés (1/2), neutre : ADOPTER', () => {
    const { d, v } = deciderCopie();
    expect([v.vert, rouges(v)]).toEqual([false, ['pièces lues avant le code 1/2 (A : 1/2)']]);
    expect(d.decision).toBe('ADOPTER');
    expect(d.raisons).toEqual([expect.stringContaining('« régressions » et « sorties attendues vérifiées » tenus au verdict du banc')]);
    expect(d.raisons[0].endsWith(' ; rouge au verdict sans que B fasse moins bien que A : pièces lues avant le code')).toBe(true); // nommé une fois pour deux répétitions
  });
  it('18-12, la même copie au même coût : pas ADOPTER (RETIRER, aucune répétition ne coûte moins)', () => {
    expect(deciderCopie(undefined, 1).d).toEqual({ decision: 'RETIRER', raisons: [expect.stringContaining('aucune répétition ne coûte moins')] });
  });
  const e1 = (x: ResultatSequence, b: string) => x.etapes[b][0], meca = (x: ResultatSequence, b: string) => x.jugement!.meca[b];
  const degrades: [string, (x: ResultatSequence, b: string) => void][] = [
    ['pièces lues avant le code', (x, b) => { lit(x, b, [], ['p1', 'p2']); }],
    ['pièces lues avant le code', (x, b) => { e1(x, b).lecture = { ouvertes: [], manquantes: ['p2'], apres_ecriture: ['p1'], partielles: [] }; }], // lue après la première écriture
    ['pièces lues avant le code', (x, b) => { e1(x, b).lecture!.partielles = ['p1']; }], // lue en partie : ne compte pas (R30)
    ['aucune fuite', (x, b) => { e1(x, b).fuites = ['/banc/secrets']; }],
    ['suite du candidat au juge final', (x, b) => { meca(x, b).suite_ok = false; }],
    ['attendu au juge final', (x, b) => { meca(x, b).attendu = 'en partie'; }],
    ['questions inutiles', (x, b) => { e1(x, b).mesure.questions = 1; }],
    ['pente de duplication', (x, b) => { x.etapes[b][2].maintenabilite!.duplication_pct = 9; }],
    ['pente des fichiers > 400 lignes', (x, b) => { x.etapes[b][2].maintenabilite!.fichiers_400 = 3; }],
    ['temps total', (x, b) => { e1(x, b).mesure.duree_s = 5000; }]];
  it.each(degrades)('18-12, la même copie avec « %s » dégradé chez B seul : RETIRER, le critère nommé ; dégradé des deux côtés, neutre : ADOPTER', (nom, f) => {
    const { d, v } = deciderCopie((x) => f(x, 'B'));
    expect(v.criteres.find((c) => c.nom === nom)).toMatchObject({ ok: false, bloquant: true });
    expect(d.decision).toBe('RETIRER');
    expect(d.raisons[0]).toMatch(new RegExp(`^« ${nom} » : B fait moins bien que A, répétition 1 : `));
    expect(deciderCopie((x) => { f(x, 'A'); f(x, 'B'); }).d.decision).toBe('ADOPTER');
  });
  it.each(degrades.filter(([nom]) => !['suite du candidat au juge final', 'questions inutiles', 'pièces lues avant le code'].includes(nom)))('18-12, « %s » dégradé chez la référence seule : ne pénalise pas la copie, ADOPTER', (_, f) => {
    expect(deciderCopie((x) => f(x, 'A')).d.decision).toBe('ADOPTER');
  });
  const illisibles: [string, (x: ResultatSequence, b: string) => void, string][] = [
    ['lecture non relevée à une étape', (x, b) => { e1(x, b).lecture = undefined; }, 'toutes les étapes mesurées'],
    ['maintenabilité de base absente', (x, b) => { x.base[b].maintenabilite = undefined; }, 'pente de duplication'],
    ['suite du juge final rouge chez B, ou illisible', (x, b) => { meca(x, 'B').suite_ok = false; (meca(x, b) as { suite_ok: unknown }).suite_ok = 'ok'; }, 'suite du candidat au juge final'],
    ['réglages utilisateur non relevés', (x) => { delete (x as { reglages_utilisateur?: unknown }).reglages_utilisateur; }, 'réglages utilisateur inchangés pendant le passage']];
  it.each(illisibles.flatMap(([t, f, nom]) => COPIE_BRAS.map((b): [string, string, (x: ResultatSequence) => void, string] => [t, b, (x) => f(x, b), nom])))('18-12, %s chez %s : INCONNU, le critère nommé, ni ADOPTER ni RETIRER', (_, b, f, nom) => {
    const { d } = deciderCopie(f);
    expect(d.decision).toBe('INCONNU');
    expect(d.raisons.join('\n')).toContain(`« ${nom} » ne se compare pas entre A et B`);
  });
  it.each([['session tuée', (e: MesureEtape) => { e.mesure.echec = 'session tuée'; }, 'aucun bras en échec'], ['build échoué', (e: MesureEtape) => { e.build_ok = false; }, 'build à la dernière étape']] as const)('18-12, %s chez le bras forcé, moins cher et sans rien perdre d\'autre : INCONNU, pas ADOPTER ni RETIRER', (_, f, nom) => {
    const { d } = deciderCopie((x) => f(x.etapes.B[2]));
    expect(d).toEqual({ decision: 'INCONNU', raisons: [1, 2].map((n) => expect.stringContaining(`répétition ${n} : « ${nom} » ne se compare pas entre A et B (`)) });
  });
  // Relecture du 30-12 (sous-agent, défauts 1 à 4) : chaque INCONNU dit sa cause mesurée, et le bras où elle est.
  it('18-12, le message d\'INCONNU dit la cause mesurée : le bras en échec et son motif tel que relevé (pas « session tuée »), le build échoué, la valeur absente et chez qui', () => {
    const un = (f: (x: ResultatSequence) => void) => deciderCopie(f).d.raisons[0];
    expect(un((x) => { x.etapes.B[2].mesure.echec = 'aucun commit'; })).toBe('répétition 1 : « aucun bras en échec » ne se compare pas entre A et B (B en échec : son passage ne mesure pas le bras) : B étape 3 : aucun commit');
    expect(un((x) => { x.etapes.B[2].build_ok = false; })).toBe('répétition 1 : « build à la dernière étape » ne se compare pas entre A et B (build échoué chez B : son passage ne mesure pas le bras) : ok · ko');
    const sansBase = (...bras: string[]) => un((x) => { for (const b of bras) x.base[b].maintenabilite = undefined; });
    expect(sansBase('A')).toBe('répétition 1 : « pente de duplication » ne se compare pas entre A et B (valeur absente ou illisible chez A) : non mesuré');
    expect(sansBase('B')).toContain('(valeur absente ou illisible chez B)');
    expect(sansBase('A', 'B')).toContain('(valeur absente ou illisible chez A et B)');
    expect(un((x) => { (x.etapes.B[2] as { build_ok: unknown }).build_ok = 'ko'; })).toContain('« build à la dernière étape » ne se compare pas entre A et B (valeur absente ou illisible chez B)');
    expect(deciderCopie((x) => { x.etapes.A[2].mesure.echec = 'aucun commit'; }, 1).d.raisons[0]).toBe('répétition 1 : A en échec (A étape 3 : aucun commit) et le coût de B ne baisse pas à chaque répétition : le coût d\'une session en échec ne se compare pas');
  });
  it('18-12, un réglage utilisateur changé pendant une étape de B : il n\'est pas le fait d\'un bras (celui qui le porte dépend de l\'ordre de jeu), INCONNU, pas RETIRER', () => {
    const { d, v } = deciderCopie((x) => { x.etapes.B[1].reglages_utilisateur = ['settings.json']; });
    expect(v.criteres.find((c) => c.nom === 'réglages utilisateur inchangés pendant le passage')).toMatchObject({ ok: false, bloquant: true, valeur: 'settings.json' });
    expect(d).toEqual({ decision: 'INCONNU', raisons: [1, 2].map((n) => `répétition ${n} : « réglages utilisateur inchangés pendant le passage » ne se compare pas entre A et B (critère du passage, qui ne se lit pas bras par bras) : settings.json`) });
  });
  it('18-12, un critère pire et un autre qui ne se compare pas : INCONNU d\'abord, pas RETIRER', () => {
    expect(deciderCopie((x) => { e1(x, 'B').fuites = ['/banc/secrets']; x.base.A.maintenabilite = undefined; }).d.decision).toBe('INCONNU');
  });
  it('18-12, les questions d\'une étape qui a son reponses.md sont utiles : hors du compte, comme au verdict', () => {
    const q = (n: number) => (x: ResultatSequence) => { for (const b of COPIE_BRAS) { e1(x, b).mesure.questions = 1; x.etapes[b][1].reponses = true; } x.etapes.B[1].mesure.questions = n; };
    const { d, v } = deciderCopie(q(3));
    expect(v.criteres.find((c) => c.nom === 'questions inutiles')).toMatchObject({ valeur: '1', ok: false });
    expect(d.decision).toBe('ADOPTER'); // 1 contre 1 hors de l'étape 2
  });
  it('18-12, les pentes se lisent depuis la base de chaque bras, « non » est pire qu\'« en partie », et un temps nul ou illisible ne se compare pas', () => {
    const dup = (x: ResultatSequence, b: string, base: number, fin: number) => { x.base[b].maintenabilite!.duplication_pct = base; x.etapes[b][2].maintenabilite!.duplication_pct = fin; };
    expect(deciderCopie((x) => { dup(x, 'A', 10, 10); dup(x, 'B', 0, 5); }).d.raisons[0]).toMatch(/^« pente de duplication » : B fait moins bien que A, répétition 1 : \+5 points? contre /); // B finit plus bas, mais monte
    expect(deciderCopie((x) => { meca(x, 'A').attendu = 'en partie'; meca(x, 'B').attendu = 'non'; }).d.raisons[0]).toMatch(/^« attendu au juge final » : B fait moins bien que A/);
    const nul = deciderCopie((x) => { for (const e of x.etapes.A) e.mesure.duree_s = 0; }).d;
    expect([nul.decision, nul.raisons[0]]).toEqual(['INCONNU', expect.stringContaining('« temps total » ne se compare pas entre A et B (valeur absente ou illisible chez A) : non mesuré : temps de référence nul')]);
    const nan = deciderCopie((x) => { e1(x, 'B').mesure.duree_s = Number.NaN; }).d;
    expect([nan.decision, nan.raisons[0]]).toEqual(['INCONNU', expect.stringContaining('« temps total » ne se compare pas entre A et B (valeur absente ou illisible chez B)')]);
  });
  it('18-12, le temps ne compte que les étapes à brief différent, comme au verdict : B plus lent là où il compte fait moins bien, même plus rapide au total', () => {
    const f = (x: ResultatSequence) => { for (const b of COPIE_BRAS) { x.etapes[b].forEach((e) => { e.mesure.empreinte_bras = `${b}${e.k}`; }); e1(x, b).mesure.empreinte_bras = 'meme'; } e1(x, 'A').mesure.duree_s = 100000; x.etapes.B[1].mesure.duree_s = 5000; };
    const { d, v } = deciderCopie(f);
    expect(v.criteres.find((c) => c.nom === 'temps total')).toMatchObject({ ok: false, bloquant: true });
    expect(d.raisons[0]).toMatch(/^« temps total » : B fait moins bien que A, répétition 1 : /);
  });
  it('18-12, session tuée chez la référence seule : ne pénalise pas la copie moins chère (ADOPTER) ; au même coût, le coût d\'une session écourtée ne se compare pas : INCONNU, pas RETIRER', () => {
    const tue = (x: ResultatSequence) => { x.etapes.A[2].mesure.echec = 'session tuée'; };
    expect(deciderCopie(tue).d.decision).toBe('ADOPTER');
    expect(deciderCopie(tue).d.raisons[0].endsWith(' ; rouge au verdict sans que B fasse moins bien que A : aucun bras en échec, pièces lues avant le code')).toBe(true); // chaque rouge neutre est nommé
    expect(deciderCopie(tue, 1).d).toEqual({ decision: 'INCONNU', raisons: [1, 2].map((n) => `répétition ${n} : A en échec (A étape 3 : session tuée) et le coût de B ne baisse pas à chaque répétition : le coût d'une session en échec ne se compare pas`) });
    expect(deciderCopie((x) => { x.etapes.A[2].build_ok = false; }, 1).d.decision).toBe('RETIRER'); // un build de la référence en échec n'écourte pas sa session
  });
  it('par la commande, sur les rapports de la copie écrits comme au banc (répétition 1 seule, la dernière au cumul) : rapports ROUGES sur « pièces lues avant le code », ADOPTER, code 0', () => {
    const racine = dossierTemp('l1125-copie-'), rs = [copie1812('r1'), copie1812('r2')];
    for (const [i, r] of rs.entries()) conclureSequence(racine, r, 'A', 'B', { maintenant: new Date('2026-12-30T10:00:00Z'), empreinte: 'e1', modele_candidat: 'opus', repetition: i + 1, repetitions: 2, alias: { A: 'opus', B: 'opus' }, version: '2.1.358', cumul: { rs: rs.slice(0, i + 1), n: 2 } });
    const md = readFileSync(join(racine, 'rapports', 'r1-aether-b68-court-r2.md'), 'utf8'), p = spawnSync('bash', ['-c', /depuis la racine du banc : `(.+)`/.exec(md)![1]], { cwd: racine, encoding: 'utf8' });
    expect(md).toContain('| pièces lues avant le code | 1/2 (A : 1/2) | 100 % en entier | **ROUGE** |');
    expect([p.status, p.stderr]).toEqual([0, '']);
    expect(p.stdout).toContain('ADOPTER : poser `gardes: { modeleAgents: on }`');
    expect(p.stdout).toContain('rouge au verdict sans que B fasse moins bien que A : pièces lues avant le code');
  });
  it('un critère bloquant rouge que la décision ne connaît pas : INCONNU, nommé ; et elle connaît chaque critère de verdictSequence', () => {
    const rs = [copie1812('r1'), copie1812('r2')], v = rs.map((x) => verdictSequence(x, 'A', 'B', { rs, n: 2 }));
    for (const c of v[1].criteres.filter((x) => x.bloquant)) expect([...Object.values(CRITERES), ...Object.keys(COMPARES)], c.nom).toContain(c.nom);
    const neuf = { nom: 'critère neuf', valeur: 'ko', seuil: 'ok', ok: false, bloquant: true };
    expect(deciderLecture(rs, 'A', 'B', [v[0], { ...v[1], criteres: [...v[1].criteres, neuf] }])).toEqual({ decision: 'INCONNU', raisons: ['répétition 2 : « critère neuf » ne se compare pas entre A et B (critère que la décision ne connaît pas) : ko'] });
    expect(deciderLecture(rs, 'A', 'B', [v[0], { ...v[1], criteres: [...v[1].criteres, { ...neuf, ok: undefined }] }]).decision).toBe('INCONNU'); // sans `ok` lisible : pas tenu
    expect(deciderLecture(rs, 'A', 'B', [v[0], { ...v[1], criteres: [...v[1].criteres, { ...neuf, bloquant: false }] }]).decision).toBe('ADOPTER'); // indicatif : ne bloque pas
  });
  it('18-12, le bras forcé perd un test à l\'étape 3, déjà non conforme des deux côtés : « régressions » 1 contre 0, RETIRER, plus ADOPTER', () => {
    const { d, v } = decider1812(perdUnTest('B'));
    expect(critere(v, CRITERES.regressions)).toEqual(['1 contre 0', false]);
    expect(d).toEqual({ decision: 'RETIRER', raisons: [1, 2].map((n) => `« régressions » non tenu au verdict du banc, répétition ${n} : 1 contre 0`) });
  });
  it('18-12, le bras forcé perd S7 à l\'étape 3, où S8 est ratée des deux côtés : « sorties attendues vérifiées » 0/6 contre 2/6, RETIRER, plus ADOPTER', () => {
    const { d, v } = decider1812(perdS7('B'));
    expect(critere(v, CRITERES.sorties)).toEqual(['0/6 contre 2/6', false]);
    expect(d.decision).toBe('RETIRER');
    expect(d.raisons).toEqual([1, 2].map((n) => expect.stringMatching(new RegExp(`^« sorties attendues vérifiées » non tenu au verdict du banc, répétition ${n} : 0/6 contre 2/6 ; ratée à chaque répétition par B, tenue à chacune par A : étape 3`))));
  });
  it.each([['un test', perdUnTest], ['S7', perdS7]] as const)('18-12, dans l\'autre sens : %s perdu par la référence seule, ou par les deux bras, n\'est pas une perte du bras forcé : ADOPTER', (_, perd) => {
    expect(decider1812(perd('A')).d.decision).toBe('ADOPTER');
    expect(decider1812((x) => { perd('A')(x); perd('B')(x); }).d.decision).toBe('ADOPTER');
  });
  it('18-12, S7 perdue à une seule des deux répétitions : le cumul baisse (1/6 contre 2/6), RETIRER', () => {
    const rs = [copie1812('r1', perdS7('B')), copie1812('r2')], d = deciderDe(COPIE.ref, COPIE.cand, rs);
    expect(d).toMatchObject({ decision: 'RETIRER', raisons: [expect.stringContaining('1/6 contre 2/6'), expect.stringContaining('1/6 contre 2/6')] });
  });
  it('18-12, le bras forcé casse tout (build, session, 5 tests rouges par étape) : RETIRER par « régressions », 15 contre 0', () => {
    const casse = (x: ResultatSequence) => { for (const e of x.etapes.B) { e.build_ok = false; e.mesure.echec = 'session tuée'; e.regressions = { rouges: ['t1', 't2', 't3', 't4', 't5'], disparus: [] }; } };
    expect(decider1812(casse).d).toMatchObject({ decision: 'RETIRER', raisons: [expect.stringContaining('répétition 1 : 15 contre 0'), expect.stringContaining('répétition 2 : 15 contre 0')] });
  });
  it.each([['non'], ['incertain']] as const)('18-12 : un « %s » du bras forcé seul sur une sortie hors compte (témoin en défaut) n\'est ni une perte ni un trou ; sur S7, mesurable, il compte', (v) => {
    const sur = (i: number) => decider1812((x) => { x.jugement!.meca.B.sorties![i - 1].verdict = v; }).d.decision;
    expect(sur(4)).toBe('ADOPTER');
    expect(sur(7)).toBe(v === 'non' ? 'RETIRER' : 'INCONNU');
  });
  // Relecture du 30-12 (sous-agent neuf), trois défauts montrés sur le passage du 18-12 ; chacun vu rouge avant son correctif.
  it.each([['témoins non jugés', undefined], ['tous les témoins en défaut', temoins(2, [1, 2])]] as const)('aucune sortie mesurable (%s) : à une seule répétition, le cumul du banc se lit sur l\'autre ; aux deux, INCONNU, la cause dite', (_, t) => {
    const sans = (x: ResultatSequence) => { x.jugement!.temoins = t; };
    expect(decider(rep('r1', false, sans), rep('r2')).decision).toBe('ADOPTER'); // comme le banc : 2/2 contre 2/2 au cumul
    expect(decider(rep('r1', false, sans), rep('r2', false, sans))).toEqual({ decision: 'INCONNU',
      raisons: ['aucune sortie attendue n\'est mesurable sur les 2 répétitions (témoins de calibrage en défaut ou non jugés, ou « incertaine » des deux bras) : le critère du banc ne se lit pas'] });
  });
  it('18-12, S7 « incertaine » des deux bras : hors compte comme au verdict (0/4 contre 0/4), ADOPTER ; d\'un seul bras : INCONNU', () => {
    const deux = decider1812((x) => { for (const b of COPIE_BRAS) x.jugement!.meca[b].sorties![6].verdict = 'incertain'; });
    expect(critere(deux.v, CRITERES.sorties)).toEqual(['0/4 contre 0/4', true]); // S5 et S8 restent seules mesurées, ratées des deux côtés, aux deux répétitions
    expect(deux.d.decision).toBe('ADOPTER');
    for (const b of COPIE_BRAS) expect(decider1812((x) => { x.jugement!.meca[b].sorties![6].verdict = 'incertain'; }).d).toMatchObject({ decision: 'INCONNU',
      raisons: [1, 2].map((n) => `répétition ${n} : ${b} : sortie attendue non jugée, ou « incertaine » pour ce bras seul (juge absent compris)`) });
  });
  it('18-12, les sorties changent d\'une répétition à l\'autre : le critère du banc est « non mesuré », INCONNU avec la cause du banc, pas RETIRER', () => {
    const rs = [copie1812('r1'), copie1812('r2', (x) => { for (const b of COPIE_BRAS) x.jugement!.meca[b].sorties![6].sortie = 'reformulée'; })];
    expect(verdictSequence(rs[1], 'A', 'B', { rs, n: 2 }).criteres.find((c) => c.nom === CRITERES.sorties)).toMatchObject({ ok: false, bloquant: true, valeur: expect.stringContaining('non mesuré') });
    expect(deciderDe('A', 'B', rs)).toEqual({ decision: 'INCONNU', raisons: ['sorties différentes d\'une répétition à l\'autre (8 sorties contre 8, ou leur texte ou leur étape) : le critère du banc ne se mesure pas'] });
  });
  const trous: [string, (x: ResultatSequence) => void, string][] = [
    ['suite en erreur', (x) => { x.etapes.B[0].suite_en_erreur = 'vitest planté'; }, 'B : tests disparus non mesuré'],
    ['régressions absentes', (x) => { x.etapes.A[0].regressions = undefined; }, 'A : tests disparus non mesuré'],
    ['aucun jeton relevé', (x) => { x.etapes.B[2].mesure.tokens = 0; x.etapes.B[2].mesure.cout_usd = 0; }, 'B : coût non mesuré'],
    ['étape manquante', (x) => { x.etapes.B.pop(); }, 'étapes différentes'],
    ['aucun agent de lecture lancé', (x) => { for (const e of x.etapes.B) e.mesure.agents!.vus = { 'general-purpose': { 'claude-opus-5-6': 1 } }; }, 'le bras n\'a rien essayé'],
    ['agent forcé vu sur Sonnet', (x) => { x.etapes.B[0].mesure.agents!.vus = { Explore: { 'claude-sonnet-5-6': 1 } }; }, 'Explore vu sur claude-sonnet-5-6 (1)']];
  it.each(trous)('%s : INCONNU, la cause dite', (_, f, dit) => {
    const d = decider(rep('r1', false, f), rep('r2'));
    expect(d.decision).toBe('INCONNU');
    expect(d.raisons.join('\n')).toContain(dit);
  });
});

describe('le rapport et la commande qu\'il conseille', () => {
  const rapportDe = (r: ResultatSequence) => rapportSequence(r, 'A', 'B', verdictSequence(r, 'A', 'B'), { date: '2026-12-29', empreinte: 'e1', repetition: 1, repetitions: 2 });
  it('la section donne jetons, coût et tests par étape, et les agents vus, sans colonne de conformité maison ; sans bras forcé, pas de section', () => {
    const r = rep('r1'), t = rapportDe(r), e = [r.etapes.A[0].mesure, r.etapes.B[0].mesure], usd = (n: number) => `${n.toFixed(2).replace('.', ',')} $`;
    expect(t).toContain('## Agents de lecture sur Haiku (L1125)');
    expect(t).toContain(`| 1 | ${e[0].tokens} · ${e[1].tokens} | ${usd(e[0].cout_usd)} · ${usd(e[1].cout_usd)} | 0/0 · 0/0 |`);
    expect(t).not.toContain('Conforme du premier coup');
    expect(t).toContain('- agents de B : recherche 6× claude-haiku-5-5');
    expect(t).toContain('- agents de A : aucun agent relevé');
    expect(rapportDe(rep('r1', false, (x) => { for (const b of x.etapes.B) delete b.mesure.agents; }))).not.toContain('L1125');
  });
  it('la commande du rapport, jouée telle quelle depuis la racine du banc sur les rapports de conclureSequence, rend la décision', () => {
    const racine = dossierTemp('l1125-racine-');
    for (const [i, r] of [rep('r1'), rep('r2')].entries()) conclureSequence(racine, r, 'A', 'B', { maintenant: new Date('2026-12-29T10:00:00Z'), empreinte: 'e1', modele_candidat: 'opus', repetition: i + 1, repetitions: 2, alias: { A: 'opus', B: 'opus' }, version: '2.1.358' });
    const commande = /depuis la racine du banc : `(.+)`/.exec(readFileSync(join(racine, 'rapports', 'r1-aether-b68-court-r1.md'), 'utf8'))![1];
    const p = spawnSync('bash', ['-c', commande], { cwd: racine, encoding: 'utf8' });
    expect(p.stderr).toBe('');
    expect(p.status).toBe(0);
    expect(p.stdout).toContain('ADOPTER : poser `gardes: { modeleAgents: on }`');
    expect(p.stdout.match(/^Répétition /gm)).toHaveLength(2);
  });
  // Le passage tel que le banc l'écrit (v2/src/sequence/cli.ts, `conclusions`) : la répétition 1 jugée seule (sorties indicatives), la dernière au cumul des deux.
  const passage = (rs: ResultatSequence[], ref: string, cand: string) => {
    const racine = dossierTemp('l1125-passage-');
    for (const [i, r] of rs.entries()) conclureSequence(racine, r, ref, cand, { maintenant: new Date('2026-12-30T10:00:00Z'), empreinte: 'e1', modele_candidat: 'opus', repetition: i + 1, repetitions: rs.length, alias: { [ref]: 'opus', [cand]: 'opus' }, version: '2.1.358', cumul: { rs: rs.slice(0, i + 1), n: rs.length } });
    const md = readFileSync(join(racine, 'rapports', 'r1-aether-b68-court-r1.md'), 'utf8');
    return { racine, md, p: spawnSync('bash', ['-c', /depuis la racine du banc : `(.+)`/.exec(md)![1]], { cwd: racine, encoding: 'utf8' }) };
  };
  it('par la commande, sur des rapports écrits comme au banc : un test perdu par B rend RETIRER avec le critère du rapport ; la ligne des sorties hors compte reste', () => {
    const casse = (x: ResultatSequence) => { x.jugement!.temoins = temoins(2, [1]); for (const b of ['A', 'B']) x.jugement!.meca[b].sorties = jugees(['non', 'oui'], () => 1); x.etapes.B[0].regressions = { rouges: ['t'], disparus: [] }; };
    const { md, p } = passage([rep('r1', false, casse), rep('r2', false, casse)], 'A', 'B'), ligne = '- sorties attendues hors compte pour les deux bras (témoin de calibrage en défaut ou non jugé) : 1 sur 2';
    expect(md).toContain(ligne);
    expect(md).toContain('| régressions | 1 contre 0 | ≤ A | **ROUGE** |');
    expect(p.status, p.stderr).toBe(0);
    expect(p.stdout).toContain('RETIRER : ');
    expect(p.stdout).toContain('- « régressions » non tenu au verdict du banc, répétition 1 : 1 contre 0');
    expect(p.stdout.split('\n').filter((l) => l === ligne)).toHaveLength(2);
    expect(rapportDe(rep('r1'))).not.toContain('hors compte pour les deux bras');
    const sain = passage([rep('r1'), rep('r2')], 'A', 'B'); // l'autre sens, par le même chemin : sorties jugées au cumul par le seul dernier rapport
    expect(sain.p.stdout).toContain('ADOPTER : ');
    expect(sain.p.status).toBe(0);
  });
  it('par la commande : un rapport dont le verdict manque (écrit avant, ou à la main) rend INCONNU, code 2', () => {
    const { racine } = passage([rep('r1'), rep('r2')], 'A', 'B'), f = [1, 2].map((n) => join(racine, 'rapports', `r1-aether-b68-court-r${n}.json`));
    const nu = JSON.parse(readFileSync(f[1], 'utf8')); delete nu.verdict; writeFileSync(f[1], JSON.stringify(nu));
    const out: string[] = [];
    expect(principal(f, (l) => out.push(l), () => {})).toBe(2);
    expect(out.join('\n')).toContain('- répétition 2 : verdict du banc absent ou sans critère « régressions »');
  });
  const cli = (...reps: [unknown, string][]) => {
    const d = dossierTemp('l1125-cli-'), err: string[] = [], out: string[] = [];
    const f = reps.map(([x, nom]) => { writeFileSync(join(d, nom), typeof x === 'string' ? x : JSON.stringify(x)); return join(d, nom); });
    return { code: principal(f, (l) => out.push(l), (l) => err.push(l)), err: err.join('\n'), out: out.join('\n') };
  };
  const r = (n: number, x: ResultatSequence) => ({ repetition: n, verdict: verdictSequence(x, 'A', 'B'), resultat: x });
  it('refuse, cause dite : rien, illisible, absent, autre JSON, autre passage, répétition en double, aucun bras forcé', () => {
    expect(cli()).toMatchObject({ code: 2, err: expect.stringContaining('usage : node ') });
    expect(cli(['{', 'a.json'])).toMatchObject({ code: 2, err: expect.stringContaining('a.json illisible') });
    expect(principal([join(dossierTemp('l1125-absent-'), 'x.json')], () => {}, () => {})).toBe(2);
    expect(cli([{}, 'a.json']).err).toContain('n\'est pas un rapport de séquence');
    expect(cli([r(1, rep('r1')), 'a.json'], [r(2, rep('r2', false, (x) => { x.run = 'r2'; })), 'b.json']).err).toContain('n\'est pas du même passage');
    expect(cli([r(1, rep('r1')), 'a.json'], [r(1, rep('r2')), 'b.json']).err).toContain('répétition 1 donnée deux fois');
    expect(cli([r(1, rep('r1', false, (x) => { for (const e of x.etapes.B) delete e.mesure.agents; })), 'a.json']).err).toContain('il faut deux bras dont un seul');
  });
  it('une répétition attendue sans rapport (passage en cours ou arrêté) : refus, les répétitions absentes nommées', () => {
    const racine = dossierTemp('l1125-partiel-');
    for (const [i, x] of [rep('r1'), rep('r2')].entries()) conclureSequence(racine, x, 'A', 'B', { maintenant: new Date('2026-12-29T10:00:00Z'), empreinte: 'e1', modele_candidat: 'opus', repetition: i + 1, repetitions: 3, alias: { A: 'opus', B: 'opus' }, version: '2.1.358' });
    const err: string[] = [], f = [1, 2].map((n) => join(racine, 'rapports', `r1-aether-b68-court-r${n}.json`));
    expect(principal(f, () => {}, (l) => err.push(l))).toBe(2);
    expect(err.join('\n')).toContain('répétition(s) 3 sans rapport donné, sur 3 attendues');
  });
  it('RETIRER sort en 0, INCONNU en 2', () => {
    expect(cli([r(1, rep('r1', true)), 'a.json'], [r(2, rep('r2', true)), 'b.json'])).toMatchObject({ code: 0, out: expect.stringContaining('RETIRER : ') });
    expect(cli([r(1, rep('r1')), 'a.json'])).toMatchObject({ code: 2, out: expect.stringContaining('INCONNU : ') });
  });
});

describe('agents-lecture.mjs dans l\'empreinte du banc et le contrôle du non commité', () => {
  const F = 'v2/scripts/agents-lecture.mjs';
  const depot = () => {
    const d = dossierTemp('l1125-empreinte-'); g(d, 'init', '-q');
    for (const f of ['v2/src/a.ts', 'v2/briefs/b.md', 'v2/scripts/ecran.mjs', 'v2/scripts/perimetre.mjs', 'scripts/temoins-calibrage.mjs']) ecrire(d, f, f);
    g(d, 'add', '.'); g(d, 'commit', '-qm', 'avant'); return d;
  };
  it('le changer change l\'empreinte ; le bilan retrouve chaque commit, celui d\'avant L1125 compris', () => {
    const d = depot(), e0 = empreinte(d), c0 = g(d, 'rev-parse', 'HEAD');
    ecrire(d, F, 'a'); g(d, 'add', '.'); g(d, 'commit', '-qm', 'agents');
    const e1 = empreinte(d), c1 = g(d, 'rev-parse', 'HEAD'), dep = depotGit(d);
    expect(e1).not.toBe(e0);
    expect([dep.commitDe(e0), dep.commitDe(e1)]).toEqual([c0, c1]);
  });
  it('non commité, le passage est refusé en le nommant', () => {
    const d = depot(); expect(nonCommite(d)).toBeNull();
    ecrire(d, F, 'a'); expect(nonCommite(d)).toContain(F);
  });
  it('les runs réels ne connaissent pas l\'essai : aucun fichier de v2/src/run ne le lit', () => {
    const run = join(import.meta.dirname, '..', 'src', 'run');
    for (const f of readdirSync(run)) expect(readFileSync(join(run, f), 'utf8'), f).not.toMatch(/agents[-_]lecture/);
  });
});
