// L1354 (D-154, absorbe L1269) : une publication joue la suite entière une seule fois, sur GitHub. La preuve est celle que `cadence release` exige déjà
// (release-ci-main.ts : CI verte sur ce code, scripts/contenu-code.mjs), plus une condition : un de ces runs a joué la suite, lu dans le champ
// `conclusion` de son étape (gh run view --json jobs). Une CI verte dont l'étape `npm test` est sautée, ou qui n'en a pas, ne prouve rien de la suite.
// Lue par la répétition (release-ci.ts) et par la porte du commit de version (src/verify/verify-gate.ts). Sans preuve, la suite est jouée.
import { parse } from 'yaml';
import { isObject } from '../config/yaml-keys.js';
import { fileAt, tryGit } from '../git.js';
import { memeSuite } from '../verify/suite-verdict.js';
import { ecartDeCode } from '../../scripts/contenu-code.mjs';
import type { WorkflowCI } from './release-ci.js';
import { constatDe, constater, exiges, injoignable, lecteur, memesCodes, type GardeCI, type Run } from './release-ci-main.js';
import { appelle, sansSuite } from './release-ci-verdict.js';

/** `run` : le run GitHub qui a joué la suite, verte ; `suite` : le corps du script npm `test` à ce contenu. */
type Preuve = { run: number; suite: string } | { raison: string };
type Json = Record<string, unknown>;
interface EtapeDeSuite { job: string; etape: string }

/** La ligne de la répétition et de la porte. */
const ligne = (run: number): string => `suite non rejouée : verte sur GitHub, run ${run}`;

const paquetAu = (root: string, ref: string): Json => {
  try {
    const p: unknown = JSON.parse(fileAt(root, ref, 'package.json') ?? '');
    return isObject(p) ? p : {};
  } catch {
    return {};
  }
};

/** Une étape (ou un job) dont le rouge peut ne pas rougir le run, ou jouée ailleurs qu'à la racine : elle ne prouve rien. */
const incertain = (o: Json): boolean => ['continue-on-error', 'working-directory', 'shell', 'defaults'].some((k) => o[k] != null);

/** Un script `run` fait seulement de commandes npm, enchaînées par `&&` ou une par ligne, dont une appelle la suite. */
function joueLaSuite(run: string, scripts: Record<string, string>): boolean {
  const lignes = run.split('\n').map((l) => l.trim()).filter(Boolean);
  return lignes.every((l) => /^npm /.test(l) && !/[|;\\]|(^|[^&])&([^&]|$)/.test(l)) && lignes.some((l) => appelle(l, scripts));
}

/** Les étapes d'un workflow qui jouent la suite, sous les noms que GitHub leur donne (« Run <première ligne> » sans `name:`). */
function etapesDeLaSuite(texte: string, scripts: Record<string, string>): EtapeDeSuite[] {
  const doc: unknown = parse(texte);
  if (!isObject(doc) || incertain(doc) || !isObject(doc.jobs)) return [];
  return Object.entries(doc.jobs).flatMap(([cle, j]) => {
    if (!isObject(j) || incertain(j) || !Array.isArray(j.steps)) return [];
    return j.steps.filter(isObject).filter((s) => typeof s.run === 'string' && !incertain(s) && joueLaSuite(s.run, scripts))
      .map((s) => ({ job: String(j.name ?? cle), etape: String(s.name ?? `Run ${(s.run as string).trim().split('\n')[0]}`) }));
  });
}

/** Ce run a-t-il joué, verte, une de ces étapes ? Un job à matrice porte ses valeurs entre parenthèses : « tests (24) ». */
function aJoue(gh: GardeCI['gh'], run: Run, etapes: EtapeDeSuite[]): boolean {
  let jobs: unknown;
  try {
    jobs = (JSON.parse(gh(['run', 'view', String(run.databaseId), '--json', 'jobs'])) as Json).jobs;
    if (!Array.isArray(jobs)) throw new Error('réponse de gh run view illisible');
  } catch (e) {
    throw injoignable(e);
  }
  return jobs.filter(isObject).some((j) => etapes.some(({ job, etape }) => (j.name === job || String(j.name).startsWith(`${job} (`))
    && Array.isArray(j.steps) && j.steps.some((s: unknown) => isObject(s) && s.name === etape && s.conclusion === 'success')));
}

/** Le run qui a joué la suite sur ce contenu, du commit le plus récent au plus ancien ; un run rouge ou douteux en chemin arrête la recherche. */
function runDeLaSuite(gh: GardeCI['gh'], shas: string[], runsDe: (sha: string) => Run[], etapes: EtapeDeSuite[]): number | null {
  for (const sha of shas) {
    const c = constatDe(sha, runsDe(sha));
    if (c.etat === 'rouge' || c.douteux) return null;
    if (c.etat === 'verte' && aJoue(gh, c.run!, etapes)) return c.run!.databaseId;
  }
  return null;
}

/** Chaque workflow exigé est vert sur ce code, et l'un d'eux a joué la suite ; lève sur une panne. */
function chercher(root: string, ref: string, garde: GardeCI): Preuve {
  const scripts = paquetAu(root, ref).scripts as Record<string, string> | undefined;
  if (typeof scripts?.test !== 'string') return { raison: 'package.json n\'a pas de script test' };
  const { courante, liste } = exiges(root, ref);
  if (!liste.length) return { raison: `aucun workflow ne part à chaque envoi de ${courante}` };
  const shas = memesCodes(root, garde.plan() ?? undefined, ref);
  let run: number | null = null;
  const cherchees: EtapeDeSuite[] = [];
  for (const w of liste) {
    const runsDe = lecteur(garde.gh, w.f, w.b);
    const c = constater(shas, runsDe);
    if (c.etat !== 'verte') return { raison: `CI de ${w.b} ${c.etat} sur ${c.sha.slice(0, 7)} : ${w.f}${c.run ? ` (run ${c.run.databaseId})` : ''}` };
    const etapes = etapesDeLaSuite(fileAt(root, ref, `.github/workflows/${w.f}`) ?? '', scripts);
    cherchees.push(...etapes);
    if (run === null && etapes.length) run = runDeLaSuite(garde.gh, shas, runsDe, etapes);
  }
  if (run !== null) return { run, suite: scripts.test };
  return { raison: `la CI est verte, mais ${cherchees.length
    ? `aucun de ses runs sur ce code ne montre verte l'étape ${cherchees.map((e) => `« ${e.etape} » du job « ${e.job} »`).join(', ni ')}`
    : 'aucune étape de ses workflows ne se lit comme npm test seul à la racine (sans option, continue-on-error, working-directory ni shell)'}` };
}

/** La suite est-elle verte sur GitHub pour le code de `ref` ? Toute panne et tout doute rendent la raison, jamais une preuve. */
function suiteSurGitHub(root: string, ref: string, garde: GardeCI): Preuve {
  try {
    return chercher(root, ref, garde);
  } catch (e) {
    return { raison: (e as Error).message.split('\n')[0]!.replace(/^release : /, '').replace(/, puis relancer la release$/, '') };
  }
}

/**
 * Les workflows sans la suite : chaque commande de la racine qui l'appelle (`npm run prepublishOnly`, `npm test`) est remplacée par le reste de ce qu'elle
 * joue (`sansSuite`) ; tout autre pas est gardé tel quel. Null quand une de ces commandes ne se découpe pas.
 */
function sansLaSuite(clone: string, workflows: WorkflowCI[], run: number): WorkflowCI[] | null {
  const scripts = (paquetAu(clone, 'HEAD').scripts ?? {}) as Record<string, string>;
  const texte = (c: string[][]) => c.map((a) => a.join(' ')).join(' && ');
  let decoupe = true;
  const etape = (e: WorkflowCI['etapes'][number]): typeof e => {
    if (!e.commandes || e.dossier) return e;
    const restes = e.commandes.map((c) => (appelle(c.join(' '), scripts) ? sansSuite(c.join(' '), scripts) : [c]));
    if (restes.includes(null)) decoupe = false;
    const reste = restes.flatMap((r) => r ?? []);
    if (!reste.length) return { nom: e.nom, sautee: `suite verte sur GitHub, run ${run}` };
    return { ...e, nom: e.nom.replace(texte(e.commandes), () => texte(reste)), commandes: reste };
  };
  const rendus = workflows.map((w) => ({ ...w, etapes: w.etapes.map(etape) }));
  return decoupe ? rendus : null;
}

/** Ce que joue la répétition quand GitHub a joué la suite : `run` le dit, `workflows` est le reste. */
export interface SansSuite { run: number; workflows: WorkflowCI[] }

/** La preuve pour le commit de version du clone, cherchée chez le lead sur son commit de départ ; dite, comme son absence. Null : la suite est à jouer. */
export function preuveDuClone(root: string, clone: string, { ci, workflows }: { ci: GardeCI; workflows: WorkflowCI[] }, out: (l: string) => void): SansSuite | null {
  const depart = tryGit(clone, ['rev-parse', '-q', '--verify', 'HEAD^']);
  const ecart = depart ? ecartDeCode(clone, depart, 'HEAD', ci.plan() ?? undefined) : 'commit de départ illisible';
  const p = ecart === null ? suiteSurGitHub(root, depart!, ci) : { raison: `le commit de version change du code (${ecart})` };
  const reste = 'run' in p ? sansLaSuite(clone, workflows, p.run) : null;
  if ('run' in p && reste) {
    out(ligne(p.run));
    return { run: p.run, workflows: reste };
  }
  out(`suite jouée ici : ${'run' in p ? 'le script npm qui l\'appelle (prepublishOnly) ne se découpe pas en commandes « a && b »' : p.raison}`);
  return null;
}

/** Le commit d'une version à publier : il porte le tag v<version> de son package.json, ou il ne change que la version de son seul parent. */
function commitDeVersion(root: string, sha: string, plan: string | undefined): boolean {
  const { version } = paquetAu(root, sha);
  if (typeof version !== 'string') return false;
  if (tryGit(root, ['rev-parse', '-q', '--verify', `refs/tags/v${version}^{commit}`]) === sha) return true;
  const parents = (tryGit(root, ['show', '-s', '--format=%P', sha, '--']) ?? '').split(' ').filter(Boolean);
  return parents.length === 1 && paquetAu(root, parents[0]!).version !== version && ecartDeCode(root, parents[0]!, sha, plan) === null;
}

/**
 * La porte du commit de version sans la suite que GitHub a jouée verte sur ce code : le build seul, dit en une ligne. Tout autre commit (lot, livraison)
 * garde ses étapes, sans rien demander à GitHub. `relire`, à appeler avant de noter le vert : la raison pour laquelle la preuve ne vaut plus, ou null.
 */
export function sansSuiteVerteSurGitHub<E extends { name: string; gate: unknown }>(
  { repo, sha, ci, out }: { repo: string; sha: string; ci?: GardeCI; out: (l: string) => void }, etapes: E[],
): { etapes: E[]; relire: () => string | null } {
  const tout = { etapes, relire: () => null };
  const tests = etapes.find((e) => e.name === 'tests');
  if (!ci || !tests || typeof tests.gate !== 'string') return tout;
  const porte = tests.gate;
  try {
    if (!commitDeVersion(repo, sha, ci.plan() ?? undefined)) return tout;
  } catch {
    return tout; // plan ou config illisibles : la porte entière, comme sans preuve
  }
  const lire = (): Preuve => {
    const p = suiteSurGitHub(repo, sha, ci);
    return 'run' in p && !memeSuite(porte, p.suite) ? { raison: 'porte.test ne joue pas le script npm test' } : p;
  };
  const p = lire();
  out(`verify --gate ${sha.slice(0, 7)} : ${'run' in p ? ligne(p.run) : `suite jouée ici : ${p.raison}`}`);
  if (!('run' in p)) return tout;
  return {
    etapes: etapes.filter((e) => e !== tests),
    relire: () => {
      const r = lire();
      return 'run' in r ? null : r.raison;
    },
  };
}
