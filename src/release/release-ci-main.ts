// L1305 (D-131, D-135) : `cadence release` ne publie que du code dont la CI de la branche est verte. Remplace la garde du banc complet (L842), que
// aucune 3.x n'a passée verte. Le « commit de code » est HEAD, ou le commit d'avant que HEAD recouvre sans changer de code (commits de version ou de
// plan seuls : scripts/contenu-code.mjs) ; un octet de code qui diffère, et le run ne vaut plus. Rouge, en cours, annulée, absente ou injoignable
// sont des refus distincts, chacun avec la commande qui le lève. On ne lit que des champs fixes de gh (status, conclusion, headSha, headBranch).
import { parse } from 'yaml';
import { currentBranch, fileAt, tryGit } from '../git.js';
import { isObject } from '../config/yaml-keys.js';
import { RafError } from '../plan/plan.js';
import { garderRevues, refusRevues } from './release-revues.js';
import { ecartDeCode } from '../../scripts/contenu-code.mjs';

/** `gh` joué dans le dépôt (src/gh.ts), ou celui d'un test ; `plan` : le chemin du plan dans le dépôt, null sans plan. */
export interface GardeCI { gh: (args: string[]) => string; plan: () => string | null }

interface Run { headSha: string; headBranch: string; status: string; conclusion: string; createdAt: string; databaseId: number }
interface Constat { etat: 'verte' | 'rouge' | 'en cours' | 'annulée' | 'absente'; sha: string; run?: Run }

const DOSSIER = '.github/workflows';
/** Runs lus d'un coup, et commits remontés au plus : assez pour une rafale de commits de plan. */
const LIMITE = 100;

/** Un motif de branche de GitHub : `*` sans « / », `**` tout. */
const motif = (m: string): RegExp =>
  new RegExp(`^${m.split(/(\*\*|\*|\?)/).map((x) => ({ '**': '.*', '*': '[^/]*', '?': '[^/]' })[x] ?? x.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('')}$`);
const liste = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);

/** Ce workflow part-il à chaque push de `branche` ? Un filtre `paths` n'est pas évaluable ici : son run peut manquer sans défaut, il n'est pas exigé. */
function partAuPush(doc: unknown, branche: string): boolean {
  if (!isObject(doc)) return false;
  const on = doc.on ?? doc.true; // « on » lu en YAML 1.1 devient la clé true
  if (!isObject(on)) return liste(on).includes('push');
  if (!('push' in on)) return false;
  const push = isObject(on.push) ? on.push : {};
  if (push.paths != null || push['paths-ignore'] != null) return false;
  if (push['branches-ignore'] != null) return !liste(push['branches-ignore']).some((m) => motif(m).test(branche));
  if (push.branches == null) return push.tags == null && push['tags-ignore'] == null;
  // le dernier motif qui correspond décide ; `!motif` exclut
  return liste(push.branches).reduce((ok, m) => (m.startsWith('!') ? ok && !motif(m.slice(1)).test(branche) : ok || motif(m).test(branche)), false);
}

/** Les workflows du commit HEAD (pas de l'arbre de travail) qui partent au push de `branche`, par nom de fichier. */
export function workflowsDeBranche(root: string, branche: string): string[] {
  const lus = tryGit(root, ['ls-tree', '--name-only', 'HEAD', `${DOSSIER}/`]);
  if (lus === null) throw new Error('HEAD illisible (git ls-tree en échec)'); // une panne ne dit pas « aucun workflow »
  const noms = lus.split('\n').filter((f) => /\.ya?ml$/.test(f));
  return noms.filter((f) => {
    try {
      return partAuPush(parse(fileAt(root, 'HEAD', f) ?? ''), branche);
    } catch (e) {
      throw new RafError(`release : ${f} illisible : ${(e as Error).message.split('\n')[0]} ; corriger ce fichier et le commiter, puis relancer la release`);
    }
  }).map((f) => f.slice(DOSSIER.length + 1));
}

/** HEAD, puis ses premiers parents tant que leur contenu de code est celui de HEAD. */
function memesCodes(root: string, plan: string | undefined): string[] {
  const shas = (tryGit(root, ['rev-list', '--first-parent', `--max-count=${LIMITE}`, 'HEAD']) ?? '').split('\n').filter(Boolean);
  if (!shas.length) throw new Error('HEAD illisible (git rev-list en échec)');
  const fin = shas.findIndex((s, i) => i > 0 && ecartDeCode(root, s, shas[0]!, plan) !== null);
  return fin < 0 ? shas : shas.slice(0, fin);
}

/**
 * Les runs d'un workflow, par sha. Les filtres de l'API (`--branch`, `--commit`) rendent parfois 0 run alors qu'ils existent (L1028) : on lit la
 * branche, puis tout le workflow, puis le commit, et on filtre soi-même sur headSha et headBranch. Chaque liste n'est lue qu'une fois.
 */
function lecteur(gh: GardeCI['gh'], fichier: string, branche: string): (sha: string) => Run | undefined {
  const lues = new Map<string, Run[]>();
  const lire = (...filtre: string[]): Run[] => {
    const cle = filtre.join(' ');
    if (!lues.has(cle)) {
      const brut: unknown = JSON.parse(gh(['run', 'list', '--workflow', fichier, ...filtre, '--limit', String(LIMITE), '--json', 'headSha,headBranch,status,conclusion,createdAt,databaseId']));
      if (!Array.isArray(brut)) throw new Error('réponse de gh run list illisible');
      lues.set(cle, brut as Run[]);
    }
    return lues.get(cle)!;
  };
  return (sha) => {
    for (const filtre of [['--branch', branche], [], ['--commit', sha]]) {
      const [r] = lire(...filtre).filter((x) => x.headSha === sha && x.headBranch === branche).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (r) return r;
    }
    return undefined;
  };
}

function constatDe(sha: string, run: Run | undefined): Constat {
  if (!run) return { etat: 'absente', sha };
  if (run.status !== 'completed') return { etat: 'en cours', sha, run };
  if (run.conclusion === 'success') return { etat: 'verte', sha, run };
  // annulé par le push suivant (concurrency), sauté ou neutre : le run ne dit rien du code
  return { etat: ['cancelled', 'skipped', 'neutral'].includes(run.conclusion) ? 'annulée' : 'rouge', sha, run };
}

/** Le run concluant le plus récent décide ; sans aucun, le premier état qui n'est pas une absence, sinon l'absence sur HEAD. */
function constater(shas: string[], runDe: (sha: string) => Run | undefined): Constat {
  let reste: Constat | undefined;
  for (const sha of shas) {
    const c = constatDe(sha, runDe(sha));
    if (c.etat === 'verte' || c.etat === 'rouge') return c;
    if (!reste || (reste.etat === 'absente' && c.etat !== 'absente')) reste = c;
  }
  return reste!;
}

function remede(c: Constat, fichier: string, branche: string): string {
  const id = c.run?.databaseId;
  if (c.etat === 'rouge') return `lire l'échec : gh run view ${id} --log-failed ; corriger, pousser, puis relancer la release une fois la CI verte`;
  if (c.etat === 'en cours') return `attendre sa fin : gh run watch ${id}, puis relancer la release`;
  if (c.etat === 'annulée') return `la rejouer : gh run rerun ${id}, puis relancer la release une fois verte`;
  return `pousser le commit s'il ne l'est pas (git push origin ${branche}), sinon lancer la CI (gh workflow run ${fichier} --ref ${branche}), puis relancer la release une fois verte`;
}

/** Lève quand la CI de la branche n'est pas verte sur le code de HEAD ; rend la ligne qui dit sur quel run la release s'appuie. */
function exigerCI(root: string, garde: GardeCI, version: string): string {
  const non = `release : ${version} non publiée`;
  let fautif: { c: Constat; f: string } | undefined;
  const verts: string[] = [];
  let branche: string;
  try {
    branche = currentBranch(root) ?? 'main';
    const fichiers = workflowsDeBranche(root, branche);
    if (!fichiers.length) return `CI de ${branche} : aucun workflow de ${DOSSIER} ne part au push de cette branche, rien à exiger`;
    const shas = memesCodes(root, garde.plan() ?? undefined);
    for (const f of fichiers) {
      const c = constater(shas, lecteur(garde.gh, f, branche));
      if (c.etat !== 'verte') { fautif = { c, f }; break; }
      verts.push(`${f} (run ${c.run!.databaseId}, commit ${c.sha.slice(0, 7)}${c.sha === shas[0] ? '' : ', même contenu de code que HEAD'})`);
    }
  } catch (e) {
    if (e instanceof RafError) throw e; // la cause est locale (un workflow illisible) : ni l'accès ni gh n'y sont pour rien
    throw new RafError(`${non} — CI injoignable ou illisible : ${(e as Error).message.split('\n')[0]} ; vérifier l'accès (gh auth status), puis relancer la release`);
  }
  if (fautif) {
    const { c, f } = fautif;
    const conclusion = c.run?.conclusion ? ` (${c.run.conclusion}, run ${c.run.databaseId})` : c.run ? ` (${c.run.status}, run ${c.run.databaseId})` : '';
    throw new RafError(`${non} — CI de ${branche} ${c.etat} sur ${c.sha.slice(0, 7)} : ${f}${conclusion} ; ${remede(c, f, branche)}`);
  }
  return `CI de ${branche} verte : ${verts.join(', ')}`;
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
