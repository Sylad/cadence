// L1019, étape 1 : les passes « porte rouge » de cadence run classées par cause réelle (docs/etudes/passes-sans-commit-2026-12-02.md).
// Les passes sont celles que `cadence corrections` compte (run fini qui cite un lot, une passe par correction après porte rouge, clé run:<id>/porte-<n>).
// La cause et l'issue (commit ou non) viennent d'un classement relu à la main, un fichier JSON clé → { cause, commit, aussi?, note? } ; une passe absente
// du classement est « à classer ». L'issue lue est recoupée : le compte de commits de L842 quand l'état l'a, sinon un sha cité par la session et présent dans son dépôt.
//   node scripts/passes-sans-commit.mjs [--runs <dossier .cadence-run>] [--classement <fichier JSON>] [--json]
// Sans --runs : le .cadence-run voisin du dépôt principal du script, quel que soit le dossier courant ; aucun état trouvé = erreur, code 2.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireEtats } from './passes-porte-rouge.mjs';

/** Les causes, dans l'ordre du tableau. */
export const CAUSES = {
  charge: 'délai ou durée dépassés sous la charge de la suite et des autres runs',
  'plantage-natif': 'node ou un outil tué (V8, SIGSEGV, signal), non reproduit',
  'copie-jetable': 'fichier ignoré absent ou périmé dans la copie du run (dist, node_modules, .termes-prives)',
  machine: 'outil ou ressource de la machine (version de Node, SDK absent, plafond de processus)',
  'defaut-lot': 'vrai défaut du travail du lot (code, test, doc, budget, analyse, fichier généré)',
  'defaut-depot': 'défaut du dépôt hors du lot (course, fichier généré périmé par un autre commit, règle)',
  'non-reproduit': 'rouge non reproduit, cause non trouvée',
};
const ISSUES = ['code', 'hors-code', 'vide', 'aucun'];
/** Les fins de run que `cadence corrections` compte (STATUS de src/perf-runs.ts). */
const FINIS = new Set(['integre', 'porte-rouge', 'sans-commit', 'conflit', 'sans-porte', 'refus-integration', 'environnement-perime', 'plafond-cout', 'echec']);

/** Les passes « porte rouge » des états, comme cadence corrections les compte. */
export function passesDesEtats(etats) {
  return etats.filter((e) => e.lot && (FINIS.has(e.etat) || e.clos)).flatMap((e) => (e.corrections ?? []).map((c, i) => ({ cle: `run:${e.id}/porte-${i + 1}`, repo: e.repo, lot: e.lot, correction: c })));
}

const SHA = /`([0-9a-f]{7,40})`|commit (?:vide )?`?([0-9a-f]{7,40})\b/g;
const RIEN = /rien (?:modifié|changé|corrigé)[^.]*(?:ni )?commité|rien commité|pas fait de (?:nouveau )?commit|aucun nouveau commit/i;

const shaPresent = (repo, sha) => {
  try { execFileSync('git', ['-C', repo, 'cat-file', '-e', `${sha}^{commit}`], { stdio: 'ignore' }); return true; } catch { return false; }
};

/** Ce que l'état dit des commits de la passe : `oui`, `non` ou `?` ; `present` vérifie un sha dans un dépôt (git, remplaçable en test). */
export function commitLu(p, present = shaPresent) {
  const c = p.correction;
  if (typeof c.commits === 'number') return c.commits > 0 ? 'oui' : 'non';
  const m = c.message ?? '';
  if (RIEN.test(m)) return 'non';
  const shas = [...m.matchAll(SHA)].map((x) => x[1] ?? x[2]);
  return shas.some((s) => present(p.repo, s)) ? 'oui' : '?';
}

const part = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : '—');

/** Le tableau cause → passes, les issues, les écarts entre l'issue classée et l'issue lue, et les passes à classer. */
export function compter(passes, classement, present) {
  const parCause = {}, parIssue = {}, ecarts = [], aClasser = [];
  for (const p of passes) {
    const k = classement[p.cle];
    if (!k) { aClasser.push(p.cle); continue; }
    const c = (parCause[k.cause] ??= { passes: 0, sansCommit: 0, exemples: [] });
    c.passes++;
    if (k.commit !== 'code') c.sansCommit++;
    if (c.exemples.length < 3) c.exemples.push(`${p.cle} (${p.lot})`);
    parIssue[k.commit] = (parIssue[k.commit] ?? 0) + 1;
    const lu = commitLu(p, present);
    if (lu !== '?' && (lu === 'oui') !== (k.commit !== 'aucun')) ecarts.push(`${p.cle} : classée ${k.commit}, état lu ${lu}`);
  }
  return { passes: passes.length, parCause, parIssue, ecarts, aClasser };
}

export function rendre(r) {
  const classees = r.passes - r.aClasser.length;
  const sans = Object.values(r.parCause).reduce((n, c) => n + c.sansCommit, 0);
  const lignes = Object.keys(CAUSES).filter((c) => r.parCause[c]).map((c) => {
    const x = r.parCause[c];
    return `| ${c} | ${x.passes} | ${part(x.passes, classees)} | ${x.sansCommit} | ${part(x.sansCommit, sans)} | ${x.exemples.join(' ; ')} |`;
  });
  return [`${r.passes} passes « porte rouge », ${classees} classées, ${r.aClasser.length} à classer.`, '',
    '| cause | passes | part | sans commit de code | part des sans commit | exemples |', '|---|---:|---:|---:|---:|---|', ...lignes, '',
    `Issue : ${ISSUES.map((i) => `${i} ${r.parIssue[i] ?? 0}`).join(', ')}.`,
    `Écarts entre l'issue classée et l'état lu : ${r.ecarts.length}${r.ecarts.length ? `\n${r.ecarts.join('\n')}` : ''}`,
    ...(r.aClasser.length ? [`À classer :\n${r.aClasser.join('\n')}`] : [])].join('\n');
}

/**
 * Le dossier des états par défaut (revue de L1019 : plus celui du dossier courant) : le `.cadence-run` voisin du dépôt principal qui contient `ici` (le dossier du
 * script), là où `cadence run` écrit (`dossierRuns`, v2/src/run/run.ts) — le même depuis ce dépôt ou depuis le worktree d'un run ; hors git, voisin du dossier parent de `ici`.
 */
export function dossierParDefaut(ici) {
  let principal = resolve(ici, '..');
  try { principal = dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ici, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { /* pas un dépôt git */ }
  return join(dirname(principal), '.cadence-run');
}

/** Les états du dossier ; aucun (dossier absent, aucun état lisible) est une erreur qui nomme le dossier, jamais « 0 passes ». */
function etatsDe(dossier) {
  const etats = lireEtats(dossier);
  if (etats.length) return etats;
  throw new Error(`aucun état de cadence run dans ${dossier} (${existsSync(dossier) ? 'aucun état de run lisible' : 'dossier absent'}) — donner le dossier .cadence-run des états : --runs <dossier>`);
}

function principal(argv) {
  const ici = dirname(fileURLToPath(import.meta.url));
  const o = { runs: dossierParDefaut(ici), classement: join(ici, '..', 'docs', 'etudes', 'passes-sans-commit-2026-12-02.json') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') o.json = true;
    else if (argv[i] === '--runs' || argv[i] === '--classement') o[argv[i].slice(2)] = argv[++i];
    else throw new Error(`option inconnue : ${argv[i]} (attendu : --runs <dossier>, --classement <fichier>, --json)`);
  }
  const r = compter(passesDesEtats(etatsDe(resolve(o.runs))), JSON.parse(readFileSync(resolve(o.classement), 'utf8')));
  return o.json ? JSON.stringify(r, null, 2) : rendre(r);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(principal(process.argv.slice(2))); } catch (err) { console.error(`passes-sans-commit : ${err.message}`); process.exit(2); }
}
