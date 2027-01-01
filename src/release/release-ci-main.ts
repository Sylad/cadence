// L1305 (D-131, D-135) : `cadence release` ne publie que du code dont la CI de la branche est verte. Remplace la garde du banc complet (L842), que
// aucune 3.x n'a passée verte. Le « commit de code » est HEAD, ou le commit d'avant que HEAD recouvre sans changer de code (commits de version ou de
// plan seuls : scripts/contenu-code.mjs) ; un octet de code qui diffère, et le run ne vaut plus. Rouge, en cours, annulée, absente ou injoignable
// sont des refus distincts, chacun avec la commande qui le lève. On ne lit que des champs fixes de gh (status, conclusion, headSha, headBranch).
import { parse } from 'yaml';
import { fileAt, tryGit } from '../git.js';
import { GhAbsent } from '../gh.js';
import { isObject } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';
import { garderRevues, refusRevues } from './release-revues.js';
import { ecartDeCode } from '../../scripts/contenu-code.mjs';

/** `gh` joué dans le dépôt (src/gh.ts), ou celui d'un test ; `plan` : le chemin du plan dans le dépôt, null sans plan. */
export interface GardeCI { gh: (args: string[]) => string; plan: () => string | null }

export interface Run {
  headSha: string; headBranch: string; status: string; conclusion: string; createdAt: string; startedAt?: string; databaseId: number; attempt?: number;
}
interface Constat { etat: 'verte' | 'rouge' | 'en cours' | 'annulée' | 'absente'; sha: string; run?: Run; douteux?: boolean }

const DOSSIER = '.github/workflows';
/** Runs lus d'un coup, et commits remontés au plus : assez pour une rafale de commits de plan. */
const LIMITE = 100;
const VOIR_GIT = 'la cause : git log -1';

/** Un motif de branche de GitHub : `*` sans « / », `**` tout. */
const motif = (m: string): RegExp =>
  new RegExp(`^${m.split(/(\*\*|\*|\?)/).map((x) => ({ '**': '.*', '*': '[^/]*', '?': '[^/]' })[x] ?? x.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('')}$`);
const liste = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);

/** La section `on` d'un workflow ; « on » lu en YAML 1.1 devient la clé true. */
const evenements = (doc: unknown): unknown => (isObject(doc) ? doc.on ?? doc.true : undefined);

/** Ce workflow part-il à chaque push de `branche` ? Un filtre `paths` n'est pas évaluable ici : son run peut manquer sans défaut, il n'est pas exigé. */
function partAuPush(doc: unknown, branche: string): boolean {
  const on = evenements(doc);
  if (!isObject(on)) return liste(on).includes('push');
  if (!('push' in on)) return false;
  const push = isObject(on.push) ? on.push : {};
  if (push.paths != null || push['paths-ignore'] != null) return false;
  if (push['branches-ignore'] != null) return !liste(push['branches-ignore']).some((m) => motif(m).test(branche));
  if (push.branches == null) return push.tags == null && push['tags-ignore'] == null;
  // le dernier motif qui correspond décide ; `!motif` exclut
  return liste(push.branches).reduce((ok, m) => (m.startsWith('!') ? ok && !motif(m.slice(1)).test(branche) : ok || motif(m).test(branche)), false);
}

/** Les workflows du commit `ref` (HEAD par défaut, jamais l'arbre de travail) qui partent au push de `branche`, par nom de fichier. */
export function workflowsDeBranche(root: string, branche: string, ref = 'HEAD'): string[] {
  const lus = tryGit(root, ['ls-tree', '--name-only', ref, `${DOSSIER}/`]);
  if (lus === null) throw new RafError(`release : ${ref} illisible (git ls-tree en échec) ; ${VOIR_GIT}`); // une panne ne dit pas « aucun workflow »
  const noms = lus.split('\n').filter((f) => /\.ya?ml$/.test(f));
  return noms.filter((f) => {
    try {
      return partAuPush(parse(fileAt(root, ref, f) ?? ''), branche);
    } catch (e) {
      throw new RafError(`release : ${f} illisible : ${(e as Error).message.split('\n')[0]} ; corriger ce fichier et le commiter, puis relancer la release`);
    }
  }).map((f) => f.slice(DOSSIER.length + 1));
}

/** La branche principale du dépôt distant (origin/HEAD) ; sans elle main, ou master quand lui seul existe. */
export function principale(root: string): string {
  const tete = tryGit(root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']);
  if (tete) return tete.replace(/^origin\//, '');
  const existe = (b: string) => ['heads', 'remotes/origin'].some((r) => tryGit(root, ['rev-parse', '-q', '--verify', `refs/${r}/${b}`]) !== null);
  return !existe('main') && existe('master') ? 'master' : 'main';
}

/**
 * Les workflows exigés, chacun avec la branche dont on lit les runs : ceux de la branche courante sur elle, et ceux de la branche principale sur elle,
 * même joués par les deux (un vert de diag/x ne dit rien du run de main). Sans les seconds, une release lancée depuis une branche passerait à côté.
 */
export function exiges(root: string, ref = 'HEAD'): { courante: string; liste: { f: string; b: string }[] } {
  const tronc = principale(root);
  const courante = tryGit(root, ['symbolic-ref', '-q', '--short', 'HEAD']) || tronc; // HEAD détachée : la branche principale
  const sur = (b: string) => workflowsDeBranche(root, b, ref).map((f) => ({ f, b }));
  return { courante, liste: [...sur(courante), ...(courante === tronc ? [] : sur(tronc))] };
}

/** `ref` (HEAD par défaut), puis ses premiers parents tant que leur contenu de code est le sien. */
export function memesCodes(root: string, plan: string | undefined, ref = 'HEAD'): string[] {
  const shas = (tryGit(root, ['rev-list', '--first-parent', `--max-count=${LIMITE}`, ref]) ?? '').split('\n').filter(Boolean);
  if (!shas.length) throw new RafError(`release : ${ref} illisible (git rev-list en échec) ; ${VOIR_GIT}`);
  const fin = shas.findIndex((s, i) => i > 0 && ecartDeCode(root, s, shas[0]!, plan) !== null);
  return fin < 0 ? shas : shas.slice(0, fin);
}

/** Une panne de gh, dite avec sa cause et ce qui la lève : l'installer quand il manque, l'accès sinon. */
export function injoignable(e: unknown): RafError {
  const quoi = e instanceof GhAbsent ? 'installer gh, puis gh auth login' : 'vérifier l\'accès (gh auth status)';
  return new RafError(`CI injoignable ou illisible : ${(e as Error).message.split('\n')[0]} ; ${quoi}, puis relancer la release`);
}

/** La date de la dernière tentative d'un run : `createdAt` reste celle de son premier essai quand on le relance. */
const tentative = (r: Run): string => ((r.startedAt ?? '') > r.createdAt ? r.startedAt! : r.createdAt);

/**
 * Les runs d'un workflow, par sha, le plus récent d'abord. Les filtres de l'API (`--branch`, `--commit`) rendent parfois 0 run alors qu'ils existent
 * (L1028) : on lit la branche, puis tout le workflow, puis le commit, et on filtre soi-même sur headSha et headBranch. Chaque liste n'est lue qu'une fois.
 */
export function lecteur(gh: GardeCI['gh'], fichier: string, branche: string): (sha: string) => Run[] {
  const lues = new Map<string, Run[]>();
  const lire = (...filtre: string[]): Run[] => {
    const cle = filtre.join(' ');
    if (!lues.has(cle)) {
      try {
        const champs = 'headSha,headBranch,status,conclusion,createdAt,startedAt,databaseId,attempt';
        const brut: unknown = JSON.parse(gh(['run', 'list', '--workflow', fichier, ...filtre, '--limit', String(LIMITE), '--json', champs]));
        if (!Array.isArray(brut)) throw new Error('réponse de gh run list illisible');
        lues.set(cle, brut as Run[]);
      } catch (e) {
        throw injoignable(e);
      }
    }
    return lues.get(cle)!;
  };
  return (sha) => {
    for (const filtre of [['--branch', branche], [], ['--commit', sha]]) {
      const runs = lire(...filtre).filter((x) => x.headSha === sha && x.headBranch === branche);
      if (runs.length) return runs.sort((a, b) => tentative(b).localeCompare(tentative(a)));
    }
    return [];
  };
}

/** Annulé par le push suivant (concurrency), sauté ou neutre : le run ne dit rien du code. */
const MUETTES = ['cancelled', 'skipped', 'neutral'];

/**
 * L'état d'un commit : le dernier de ses runs qui conclut. Un run rejoué (attempt > 1) sans conclusion a pu être rouge avant : `douteux` ; plus
 * récent qu'un vert, il l'emporte sur lui. Un vert par relance a pu ne rejouer qu'une partie de ses jobs : un run créé après son premier essai, rouge ou
 * douteux, l'emporte aussi (L1373).
 */
export function constatDe(sha: string, runs: Run[]): Constat {
  const fin = runs.findIndex((r) => r.status === 'completed' && !MUETTES.includes(r.conclusion));
  const conclu = runs[fin];
  const rejoue = runs.slice(0, fin < 0 ? runs.length : fin).find((r) => (r.attempt ?? 1) > 1);
  if (conclu && conclu.conclusion !== 'success') return { etat: 'rouge', sha, run: conclu };
  if (conclu && !rejoue) {
    const depuis = (conclu.attempt ?? 1) > 1 ? constatDe(sha, runs.slice(fin + 1).filter((r) => r.createdAt > conclu.createdAt)) : undefined;
    return depuis && (depuis.etat === 'rouge' || depuis.douteux) ? depuis : { etat: 'verte', sha, run: conclu };
  }
  const run = rejoue ?? runs[0];
  if (!run) return { etat: 'absente', sha };
  return { etat: run.status === 'completed' ? 'annulée' : 'en cours', sha, run, douteux: rejoue !== undefined };
}

/** Le commit le plus récent qui conclut (ou reste douteux) décide ; sans aucun, le premier état qui n'est pas une absence, sinon l'absence sur HEAD. */
export function constater(shas: string[], runsDe: (sha: string) => Run[]): Constat {
  let reste: Constat | undefined;
  for (const sha of shas) {
    const c = constatDe(sha, runsDe(sha));
    if (c.etat === 'verte' || c.etat === 'rouge' || c.douteux) return c;
    if (!reste || (reste.etat === 'absente' && c.etat !== 'absente')) reste = c;
  }
  return reste!;
}

/** Comment lancer la CI d'un commit déjà poussé : à la main si le workflow le permet (workflow_dispatch), sinon par un commit vide. */
function lancement(root: string, { f, b }: { f: string; b: string }, pousser: string): string {
  const on = evenements(parse(fileAt(root, 'HEAD', `${DOSSIER}/${f}`) ?? ''));
  const aLaMain = isObject(on) ? 'workflow_dispatch' in on : liste(on).includes('workflow_dispatch');
  return aLaMain ? `gh workflow run ${f} --ref ${b}` : `git commit --allow-empty -m "ci: relance" && ${pousser}`;
}

function remede(root: string, c: Constat, w: { f: string; b: string }, courante: string): string {
  const id = c.run?.databaseId;
  if (c.etat === 'rouge') return `lire l'échec : gh run view ${id} --log-failed ; corriger, pousser, puis relancer la release une fois la CI verte`;
  if (c.etat === 'en cours') return `attendre sa fin : gh run watch ${id}, puis relancer la release`;
  if (c.etat === 'annulée') return `la rejouer : gh run rerun ${id}, puis relancer la release une fois verte`;
  const pousser = `git push origin ${w.b === courante ? '' : 'HEAD:'}${w.b}`;
  return `pousser le commit s'il ne l'est pas (${pousser}), sinon lancer la CI (${lancement(root, w, pousser)}), puis relancer la release une fois verte`;
}

/** Lève quand la CI n'est pas verte sur le code de HEAD ; rend la ligne qui dit sur quel run la release s'appuie. */
function exigerCI(root: string, garde: GardeCI, version: string): string {
  const non = `release : ${version} non publiée`;
  const { courante, liste: requis } = exiges(root);
  if (!requis.length) return `CI de ${courante} : aucun workflow de ${DOSSIER} ne part au push de cette branche ni de la principale, rien à exiger`;
  const shas = memesCodes(root, garde.plan() ?? undefined);
  const verts = requis.map((w) => {
    let c: Constat;
    try {
      c = constater(shas, lecteur(garde.gh, w.f, w.b));
    } catch (e) {
      throw new RafError(`${non} — ${(e as Error).message}`);
    }
    if (c.etat !== 'verte') {
      const run = c.run ? ` (${c.run.conclusion || c.run.status}, run ${c.run.databaseId})` : '';
      throw new RafError(`${non} — CI de ${w.b} ${c.etat} sur ${c.sha.slice(0, 7)} : ${w.f}${run} ; ${remede(root, c, w, courante)}`);
    }
    return `${w.f} (run ${c.run!.databaseId}, commit ${c.sha.slice(0, 7)}${c.sha === shas[0] ? '' : ', même contenu de code que HEAD'})`;
  });
  return `CI de ${[...new Set(requis.map((w) => w.b))].join(' et ')} verte : ${verts.join(', ')}`;
}

/** Ce que les gardes lisent d'une release (Demande de release.ts) ; `ci` absente : la commande est jouée par un test, aucune CI n'est exigée. */
interface Publication { root: string; out: (l: string) => void; ci?: GardeCI; revues?: Parameters<typeof garderRevues>[1] }

/** Les deux conditions d'une publication : les lots relus (L1099) et la CI verte sur le code publié ; lève au premier manque, dit le run lu. */
export function garderPublication(d: Publication, version: string): void {
  garderRevues(d.root, d.revues, version);
  if (d.ci) d.out(exigerCI(d.root, d.ci, version));
}

/** Les mêmes, juste avant le push : le refus en texte (sans « release : »), null quand rien ne manque. */
export function refusPublication(d: Publication, version: string): string | null {
  const revues = refusRevues(d.root, d.revues, version);
  if (revues !== null || !d.ci) return revues;
  try {
    exigerCI(d.root, d.ci, version);
    return null;
  } catch (e) {
    return (e as Error).message.replace(/^release : /, '');
  }
}
