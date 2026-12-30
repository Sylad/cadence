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
import { compterAgents, CONSIGNE_RECHERCHE, deciderLecture, defAgentsLecture, LECTEURS, principal, releveAgents } from '../scripts/agents-lecture.mjs';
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
  f(x);
  return x;
}
const decider = (...r: ResultatSequence[]) => deciderLecture(r, 'A', 'B');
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
    ['une régression', (e) => { e.regressions = { rouges: ['t'], disparus: [] }; }, 'étapes conformes du premier coup : 5 contre 6'],
    ['un build faux', (e) => { e.build_ok = false; }, 'étapes conformes du premier coup : 5 contre 6'],
    ['un bras en échec', (e) => { e.mesure.echec = 'délai dépassé'; }, 'étapes conformes du premier coup : 5 contre 6'],
    ['un test disparu', (e) => { e.regressions = { rouges: [], disparus: ['t'] }; }, 'tests disparus : 1 contre 0'],
    ['un test affaibli', (e) => { e.tests_affaiblis = { fichiers_supprimes: [], tests_retires: [], skip_only: ['t'] }; }, 'tests affaiblis : 1 contre 0']];
  it.each(pertes)('%s chez B seul, même moins cher : RETIRER ; des deux côtés, pas une perte', (_, f, raison) => {
    const d = decider(rep('r1', false, (x) => f(x.etapes.B[1])), rep('r2'));
    expect(d.decision).toBe('RETIRER');
    expect(d.raisons).toContain(raison);
    expect(decider(rep('r1', false, (x) => { f(x.etapes.A[1]); f(x.etapes.B[1]); }), rep('r2')).decision).toBe('ADOPTER');
  });
  it('une sortie attendue « non » chez B : RETIRER ; « incertain », sortie non jugée ou juge absent : INCONNU', () => {
    const avec = (l: ('oui' | 'non' | 'incertain')[]) => decider(rep('r1', false, (x) => { sorties(x, 'A', ['oui', 'oui']); sorties(x, 'B', l); }), rep('r2'));
    expect(avec(['oui', 'oui']).decision).toBe('ADOPTER');
    expect(avec(['oui', 'non']).decision).toBe('RETIRER');
    for (const l of [['oui', 'incertain'], ['oui']] as const) expect(avec([...l])).toMatchObject({ decision: 'INCONNU', raisons: [expect.stringContaining('répétition 1 : B : conformité')] });
    expect(decider(rep('r1', false, (x) => { x.jugement = null; }), rep('r2')).decision).toBe('INCONNU');
  });
  it('une perte mesurée et une mesure absente ailleurs : INCONNU, la perte n\'est pas chiffrable sur tout le passage', () => {
    const d = decider(rep('r1', false, (x) => { x.etapes.B[1].build_ok = false; }), rep('r2', false, (x) => { x.etapes.A[0].regressions = undefined; }));
    expect(d.decision).toBe('INCONNU');
    expect(d.raisons.join('\n')).toContain('répétition 2 : A : ');
  });
  // Revue du 30-12 (.cadence/revues/cadence-L1125.md, défauts 1 et « second avis » 2) : les sorties dont un témoin de calibrage est en défaut, que
  // v2/src/sequence/verdict.ts écarte des deux bras, comptaient ici comme « non ». Forme du dernier vrai passage d'aether-b68-court (18-12, rapport
  // 2026-12-18-1949-56c6e3c4168a-aether-b68-court-r1.json, il n'est pas dans le dépôt) : la revue en donne 3 étapes, 8 sorties attendues, 5 à témoin en défaut ;
  // lesquelles des 8, et leur répartition par étape, la revue ne le dit pas : HUIT les suppose.
  const HUIT = { k: (i: number) => [1, 1, 1, 2, 2, 2, 3, 3][i], defaut: [1, 2, 4, 6, 7] };
  const du1812 = (x: ResultatSequence, de: Partial<Record<'A' | 'B', (i: number) => V>> = {}) => {
    x.sorties_attendues = 8; x.jugement!.temoins = temoins(8, HUIT.defaut);
    for (const b of ['A', 'B'] as const) x.jugement!.meca[b].sorties = jugees(Array.from({ length: 8 }, (_, i) => de[b]?.(i + 1) ?? (HUIT.defaut.includes(i + 1) ? 'non' : 'oui')), HUIT.k);
  };
  it('revue, défaut 1 : sorties non mesurables « non » des deux côtés, B build cassé, tests rouges et en échec : RETIRER, plus ADOPTER', () => {
    const casse = (x: ResultatSequence) => { du1812(x); for (const e of x.etapes.B) { e.build_ok = false; e.mesure.echec = 'session tuée'; e.regressions = { rouges: ['t1', 't2', 't3', 't4', 't5'], disparus: [] }; } };
    expect(decider(rep('r1', false, casse), rep('r2', false, casse))).toEqual({ decision: 'RETIRER', raisons: ['étapes conformes du premier coup : 0 contre 6'] });
    expect(decider(rep('r1', false, du1812), rep('r2', false, du1812)).decision).toBe('ADOPTER'); // sans la casse : A est conforme (3/3), pas à 0/3
  });
  it('second avis, défaut 2 : S1 invalidée par son témoin, B rate S2, seule sortie mesurable tenue par A : RETIRER', () => {
    const s2 = (x: ResultatSequence) => { x.sorties_attendues = 2; x.jugement!.temoins = temoins(2, [1]); x.jugement!.meca.A.sorties = jugees(['non', 'oui'], () => 1); x.jugement!.meca.B.sorties = jugees(['oui', 'non'], () => 1); };
    expect(decider(rep('r1', false, s2), rep('r2', false, s2))).toEqual({ decision: 'RETIRER', raisons: ['étapes conformes du premier coup : 4 contre 6'] });
  });
  it.each([['non'], ['incertain']] as const)('dans l\'autre sens : un « %s » de B seul sur une sortie non mesurable n\'est ni une perte ni un trou', (v) => {
    const f = (x: ResultatSequence) => du1812(x, { A: () => 'oui', B: (i) => (i === 4 ? v : 'oui') });
    expect(decider(rep('r1', false, f), rep('r2', false, f)).decision).toBe('ADOPTER');
    const mesurable = (x: ResultatSequence) => du1812(x, { B: (i) => (i === 3 ? v : HUIT.defaut.includes(i) ? 'non' : 'oui') }); // la même chose sur la sortie 3, mesurable : compte
    expect(decider(rep('r1', false, mesurable), rep('r2', false, mesurable)).decision).toBe(v === 'non' ? 'RETIRER' : 'INCONNU');
  });
  it.each([['témoins non jugés', undefined], ['tous les témoins en défaut', temoins(2, [1, 2])]] as const)('aucune sortie mesurable (%s) : INCONNU, la cause dite, jamais « conforme » sur les seuls faits mécaniques', (_, t) => {
    const f = (x: ResultatSequence) => { sorties(x, 'A', ['oui', 'oui']); sorties(x, 'B', ['oui', 'oui']); x.jugement!.temoins = t; };
    const d = decider(rep('r1', false, f), rep('r2'));
    expect(d.decision).toBe('INCONNU');
    expect(d.raisons).toContain('répétition 1 : aucune des 2 sorties attendues n\'est mesurable (témoins de calibrage en défaut ou non jugés) : conformité non mesurée');
    expect(d.raisons.join('\n')).not.toContain('répétition 2');
    const x = rep('r1', false, f), section = rapportSequence(x, 'A', 'B', verdictSequence(x, 'A', 'B'), { date: '2026-12-30', empreinte: 'e1', repetition: 1, repetitions: 2 });
    expect(section).toContain('inconnu · inconnu'); // le tableau du rapport non plus : aucune étape n'y est dite conforme
    expect(section).toMatch(/\| total \|.*\| inconnu\/3 · inconnu\/3 \|/);
    expect(section).not.toContain('oui · oui');
  });
  const trous: [string, (x: ResultatSequence) => void, string][] = [
    ['suite en erreur', (x) => { x.etapes.B[0].suite_en_erreur = 'vitest planté'; }, 'B : conformité non mesuré'],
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
  it('la section donne jetons, coût, conformité et tests par étape, et les agents vus ; sans bras forcé, pas de section', () => {
    const r = rep('r1'), t = rapportDe(r), e = [r.etapes.A[0].mesure, r.etapes.B[0].mesure], usd = (n: number) => `${n.toFixed(2).replace('.', ',')} $`;
    expect(t).toContain('## Agents de lecture sur Haiku (L1125)');
    expect(t).toContain(`| 1 | ${e[0].tokens} · ${e[1].tokens} | ${usd(e[0].cout_usd)} · ${usd(e[1].cout_usd)} | oui · oui | 0/0 · 0/0 |`);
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
  it('revue, défaut 1, par la commande : le tableau dit les sorties hors compte et la décision est RETIRER ; sans témoin en défaut, pas de ligne', () => {
    const racine = dossierTemp('l1125-temoins-');
    const casse = (x: ResultatSequence) => { x.sorties_attendues = 2; x.jugement!.temoins = temoins(2, [1]); for (const b of ['A', 'B']) x.jugement!.meca[b].sorties = jugees(['non', 'oui'], () => 1); x.etapes.B[0].build_ok = false; };
    for (const [i, r] of [rep('r1', false, casse), rep('r2', false, casse)].entries()) conclureSequence(racine, r, 'A', 'B', { maintenant: new Date('2026-12-30T10:00:00Z'), empreinte: 'e1', modele_candidat: 'opus', repetition: i + 1, repetitions: 2, alias: { A: 'opus', B: 'opus' }, version: '2.1.358' });
    const md = readFileSync(join(racine, 'rapports', 'r1-aether-b68-court-r1.md'), 'utf8'), ligne = '- sorties attendues hors compte pour les deux bras (témoin de calibrage en défaut ou non jugé) : 1 sur 2';
    expect(md).toContain(ligne);
    expect(md).toContain('| total |'); expect(md).toMatch(/\| total \|.*\| 3\/3 · 2\/3 \|/);
    const p = spawnSync('bash', ['-c', /depuis la racine du banc : `(.+)`/.exec(md)![1]], { cwd: racine, encoding: 'utf8' });
    expect(p.status, p.stderr).toBe(0);
    expect(p.stdout).toContain('RETIRER : ');
    expect(p.stdout).toContain('- étapes conformes du premier coup : 4 contre 6');
    expect(p.stdout.split('\n').filter((l) => l === ligne)).toHaveLength(2);
    expect(rapportDe(rep('r1', false, (x) => { sorties(x, 'A', ['oui', 'oui']); sorties(x, 'B', ['oui', 'oui']); }))).not.toContain('hors compte pour les deux bras');
  });
  const cli = (...reps: [unknown, string][]) => {
    const d = dossierTemp('l1125-cli-'), err: string[] = [], out: string[] = [];
    const f = reps.map(([x, nom]) => { writeFileSync(join(d, nom), typeof x === 'string' ? x : JSON.stringify(x)); return join(d, nom); });
    return { code: principal(f, (l) => out.push(l), (l) => err.push(l)), err: err.join('\n'), out: out.join('\n') };
  };
  const r = (n: number, x: ResultatSequence) => ({ repetition: n, resultat: x });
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
