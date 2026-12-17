// L1112 : le gel du projet pendant `cadence release`. Vécu 08-12 : la porte de la 3.1.1 non probante, HEAD bougé par une intégration automatique
// pendant la publication. Le gel est le fichier `.cadence/gel-<projet>` du dossier parent du dépôt (le titre du lot, mot pour mot le geste manuel
// du 08-12) : c'est lui que lit l'intégrateur hors de cadence (`integrer-revu.sh` du dossier parent, `[ -e "$R/.cadence/gel-$p" ]`), et le même
// fichier pour tous les worktrees du dépôt. Sans `.cadence/` dans le dossier parent (un dépôt seul), il va sous `<git-common-dir>/cadence/`.
// `cadence release` (sans --dry-run) y écrit { version, branche, pid, label, since, maj } ; tant qu'il tient :
// - le moteur n'intègre rien dans ce dépôt (moteur-integration.ts : « ATTENTE … », intégré au passage qui suit) ;
// - l'avance rapide d'un cadence run sur la branche gelée est refusée par le hook reference-transaction (ref-guard.ts) : le run finit en
//   refus-integration, sa branche gardée, et `cadence run --reponse <id> "intègre"` l'intègre une fois la release poussée ;
// - l'intégrateur du dossier parent n'intègre rien (il ne lit que l'existence du fichier).
// Le lead, lui, n'est pas gelé : c'est lui qui joue les étapes (commit de version, tag, porte, push).
// Il cesse de tenir quand le tag v<version> est sur le remote (lu par ls-remote, le même objet que le tag local, son commit dans une branche
// distante), ou GEL_TTL_MS après sa dernière écriture ; le lecteur qui le voit fini retire alors le fichier (l'intégrateur, qui ne lit que son
// existence, reprend). Une release refusée avant d'écrire le retire. Un fichier qui n'est pas un gel de cadence (posé à la main, `touch`) tient
// jusqu'à ce qu'on le retire : cadence ne l'écrase ni ne le retire.
// Course avec le moteur (même règle que L1109) : chacun pose sa marque PUIS lit celle de l'autre — la release son gel avant la marque d'intégration
// du moteur (`integrationVivante`), le moteur sa marque avant le gel ; quel que soit l'ordre, l'un voit l'autre et recule.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gitCommonDir, tryGit } from '../git.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

/** Sans écriture nouvelle pendant 6 h, le gel ne tient plus (la même durée que la marque de publication, tenue.ts). */
export const GEL_TTL_MS = 6 * 3600_000;

/** Le ls-remote qui dit si le tag est publié : au-delà, le tag est tenu pour non poussé (le gel tient, le passage suivant relit). */
const LS_REMOTE_MS = 15_000;

export interface Gel {
  version: string;
  /** La branche de la release, celle que le push enverra ; vide en tête détachée (rien n'est gelé côté branche). */
  branche: string;
  /** Le processus qui l'a écrit en dernier (`cadence release` ou `--suite`) : un refus ne retire que son propre gel. */
  pid: number;
  label: string;
  since: string;
  maj: string;
}

/** Un gel vu : celui de cadence (`gel`), ou un fichier posé à la main (`gel: null`), qui tient jusqu'à son retrait. */
interface GelVu {
  fichier: string;
  gel: Gel | null;
}

const estDossier = (d: string): boolean => {
  try {
    return statSync(d).isDirectory();
  } catch {
    return false;
  }
};

/**
 * `<dossier parent>/.cadence/gel-<projet>` (projet : le dossier du dépôt principal, celui qui porte `.git`, quel que soit le worktree), quand le
 * dossier parent a un `.cadence/` ; sinon `<git-common-dir>/cadence/gel-<projet>`. Lève hors dépôt.
 */
export function fichierGel(repo: string): string {
  const common = gitCommonDir(repo);
  if (basename(common) === '.git') {
    const principal = dirname(common);
    const parent = join(dirname(principal), '.cadence');
    if (estDossier(parent)) return join(parent, `gel-${basename(principal)}`);
    return join(common, 'cadence', `gel-${basename(principal)}`);
  }
  return join(common, 'cadence', `gel-${basename(common).replace(/\.git$/, '')}`);
}

function lire(brut: string): Gel | null {
  try {
    const g = JSON.parse(brut) as Gel;
    return [g.version, g.branche, g.label, g.since, g.maj].every((x) => typeof x === 'string') && Number.isInteger(g.pid) ? g : null;
  } catch {
    return null;
  }
}

/** Le fichier du gel et son contenu brut, qu'il tienne encore ou non ; null sans fichier (hors dépôt compris). */
function gelBrut(repo: string): { f: string; brut: string; g: Gel | null } | null {
  let f: string;
  try {
    f = fichierGel(repo);
  } catch {
    return null;
  }
  if (!existsSync(f)) return null;
  let brut: string;
  try {
    brut = readFileSync(f, 'utf8');
  } catch {
    return { f, brut: '', g: null };
  }
  return { f, brut, g: lire(brut) };
}

/**
 * Le tag v<version> est-il publié ? Son commit dans une branche distante (lecture locale ; sinon rien n'est demandé au réseau), puis le remote de
 * cette branche porte `refs/tags/v<version>` sur le même objet que le tag local (ls-remote). Tag local absent, autre objet sous le même nom,
 * réseau en panne ou trop lent : non (le gel tient, à tort plutôt qu'au risque de laisser bouger HEAD).
 */
export function tagPublie(repo: string, version: string): boolean {
  const ref = `refs/tags/v${version}`;
  const local = tryGit(repo, ['rev-parse', '-q', '--verify', ref]);
  if (!local) return false;
  const branches = tryGit(repo, ['for-each-ref', '--contains', ref, '--format=%(refname)', 'refs/remotes']);
  if (!branches) return false;
  const remotes = (tryGit(repo, ['remote']) ?? '').split('\n').filter(Boolean);
  const porteurs = remotes.filter((r) => branches.split('\n').some((b) => b.startsWith(`refs/remotes/${r}/`)));
  return porteurs.some((r) => {
    const x = gitSpawnSync(['ls-remote', '--tags', r, ref], {
      cwd: repo, encoding: 'utf8', timeout: LS_REMOTE_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    if (x.status !== 0) return false;
    return String(x.stdout).split('\n').some((l) => l.split('\t')[0] === local && l.split('\t')[1] === ref);
  });
}

/** Retire `f` s'il porte encore `brut` (un gel posé entre la lecture et le retrait reste ; la fenêtre est celle d'une lecture de fichier). */
export function retirerSiInchange(f: string, brut: string): void {
  try {
    if (readFileSync(f, 'utf8') === brut) rmSync(f, { force: true });
  } catch {
    // déjà retiré
  }
}

/**
 * Le gel qui tient `repo` à `now`, avec son fichier ; null sans gel. Un gel de cadence échu (GEL_TTL_MS après sa dernière écriture) ou levé par la
 * publication du tag v<version> ne tient plus : son fichier est retiré (l'intégrateur du dossier parent, qui ne lit que l'existence, reprend). Un
 * fichier posé à la main (pas un gel de cadence) tient (`gel: null`).
 */
export function gelActif(repo: string, now: Date): GelVu | null {
  const b = gelBrut(repo);
  if (!b) return null;
  if (!b.g) return { fichier: b.f, gel: null };
  const maj = Date.parse(b.g.maj);
  const fini = !Number.isFinite(maj) || now.getTime() - maj > GEL_TTL_MS || tagPublie(repo, b.g.version);
  if (!fini) return { fichier: b.f, gel: b.g };
  retirerSiInchange(b.f, b.brut);
  return null;
}

/**
 * Pose ou rafraîchit le gel de la release `version` sur `branche` pour ce processus ; `since` est gardé tant que la même version reste gelée.
 * Un gel posé à la main est laissé tel quel (il gèle déjà ; cadence ne le retirera pas). Rend le fichier. Écrit par renommage : un lecteur (le
 * hook, le moteur, l'intégrateur) ne lit jamais un fichier à moitié écrit.
 */
export function poserGel(repo: string, version: string, branche: string, now: Date): string {
  const f = fichierGel(repo);
  const avant = gelActif(repo, now);
  if (avant && !avant.gel) return f;
  const since = avant?.gel && avant.gel.version === version ? avant.gel.since : now.toISOString();
  mkdirSync(dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version, branche, pid: process.pid, label: `cadence release ${version}`, since, maj: now.toISOString() } satisfies Gel));
  renameSync(tmp, f);
  return f;
}

/**
 * Retire le gel de cadence s'il est encore celui de ce processus pour `version` (un autre `cadence release` a pu le réécrire entre-temps : son gel
 * reste). `toutProcessus` : celui de `version`, quel que soit son auteur (la fin d'une publication poussée par --suite). Un gel posé à la main
 * n'est jamais retiré.
 */
export function leverGel(repo: string, version: string, toutProcessus = false): void {
  const b = gelBrut(repo);
  if (b?.g && b.g.version === version && (toutProcessus || b.g.pid === process.pid)) retirerSiInchange(b.f, b.brut);
}

/** « cadence release 3.1.2 (depuis 14:02 UTC) », ou « un gel posé à la main » : qui gèle, pour les lignes du moteur et du hook. */
export const gelTexte = (g: Gel | null): string => (g ? `${g.label} (depuis ${g.since.slice(11, 16)} UTC)` : 'un gel posé à la main');
