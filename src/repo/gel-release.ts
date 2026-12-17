// L1112 : le gel du projet pendant `cadence release`. Vécu 08-12 : la porte de la 3.1.1 non probante, HEAD bougé par une intégration automatique
// pendant la publication. `cadence release` (sans --dry-run) pose `<git-common-dir>/cadence/gel-<projet>.json` = { version, branche, pid, since,
// maj } : le même fichier pour tous les worktrees du dépôt, hors de l'arbre (ni dans git status, ni commitable). Tant qu'il tient :
// - le moteur n'intègre rien dans ce dépôt (moteur-integration.ts : « ATTENTE … », intégré au passage qui suit) ;
// - l'avance rapide d'un cadence run sur la branche gelée est refusée par le hook reference-transaction (ref-guard.ts) : le run finit en
//   refus-integration, sa branche gardée, et `cadence run --reponse <id> "intègre"` l'intègre une fois la release poussée.
// Le lead, lui, n'est pas gelé : c'est lui qui joue les étapes (commit de version, tag, porte, push).
// Il cesse de tenir quand le tag v<version> est dans une branche distante (le push est fait), ou GEL_TTL_MS après sa dernière écriture (une
// release abandonnée ne gèle pas le dépôt pour toujours) ; une release refusée avant d'écrire le retire. Le retirer à la main le lève aussi.
// Course avec le moteur (même règle que L1109) : chacun pose sa marque PUIS lit celle de l'autre — la release son gel avant la marque d'intégration
// du moteur (`integrationVivante`), le moteur sa marque avant le gel ; quel que soit l'ordre, l'un voit l'autre et recule.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gitCommonDir } from '../git.js';
import { tagPousse } from './tenue.js';

/** Sans écriture nouvelle pendant 6 h, le gel ne tient plus (la même durée que la marque de publication, tenue.ts). */
export const GEL_TTL_MS = 6 * 3600_000;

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

/** Le nom du projet tel que tous les worktrees le lisent : le dossier du dépôt principal (celui qui porte `.git`). */
function projetDe(common: string): string {
  const b = basename(common);
  return b === '.git' ? basename(dirname(common)) : b.replace(/\.git$/, '');
}

/** `<git-common-dir>/cadence/gel-<projet>.json` ; lève hors dépôt. */
export function fichierGel(repo: string): string {
  const common = gitCommonDir(repo);
  return join(common, 'cadence', `gel-${projetDe(common)}.json`);
}

function lire(f: string): Gel | null {
  try {
    const g = JSON.parse(readFileSync(f, 'utf8')) as Gel;
    return [g.version, g.branche, g.label, g.since, g.maj].every((x) => typeof x === 'string') && Number.isInteger(g.pid) ? g : null;
  } catch {
    return null;
  }
}

/** Le gel du fichier, qu'il tienne encore ou non ; null sans fichier lisible (hors dépôt compris). */
function gelBrut(repo: string): { f: string; g: Gel } | null {
  let f: string;
  try {
    f = fichierGel(repo);
  } catch {
    return null;
  }
  const g = existsSync(f) ? lire(f) : null;
  return g ? { f, g } : null;
}

/**
 * Le gel qui tient `repo` à `now`, avec son fichier ; null sans gel, échu (GEL_TTL_MS après sa dernière écriture) ou levé par le push du tag
 * v<version>. Lecture seule : un gel échu reste sur le disque, la release suivante l'écrase.
 */
export function gelActif(repo: string, now: Date): { fichier: string; gel: Gel } | null {
  const b = gelBrut(repo);
  if (!b) return null;
  const maj = Date.parse(b.g.maj);
  if (!Number.isFinite(maj) || now.getTime() - maj > GEL_TTL_MS) return null;
  return tagPousse(repo, b.g.version) ? null : { fichier: b.f, gel: b.g };
}

/**
 * Pose ou rafraîchit le gel de la release `version` sur `branche` pour ce processus ; `since` est gardé tant que la même version reste gelée.
 * Rend son fichier. Écrit par renommage : un lecteur (le hook, le moteur) ne lit jamais un fichier à moitié écrit.
 */
export function poserGel(repo: string, version: string, branche: string, now: Date): string {
  const f = fichierGel(repo);
  const avant = gelActif(repo, now);
  const since = avant && avant.gel.version === version ? avant.gel.since : now.toISOString();
  mkdirSync(dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version, branche, pid: process.pid, label: `cadence release ${version}`, since, maj: now.toISOString() } satisfies Gel));
  renameSync(tmp, f);
  return f;
}

/**
 * Retire le gel s'il est encore celui de ce processus pour `version` (un autre `cadence release` a pu le réécrire entre-temps : son gel reste ;
 * entre la lecture et le retrait il reste une fenêtre de l'ordre de la milliseconde, deux releases du même dépôt à la fois n'étant pas un usage).
 * `toutProcessus` : celui de `version`, quel que soit son auteur (la fin d'une publication poussée par --suite).
 */
export function leverGel(repo: string, version: string, toutProcessus = false): void {
  const b = gelBrut(repo);
  if (b && b.g.version === version && (toutProcessus || b.g.pid === process.pid)) rmSync(b.f, { force: true });
}

/** « cadence release 3.1.2 (depuis 14:02 UTC) » : qui gèle, pour les lignes du moteur et du hook. */
export const gelTexte = (g: Gel): string => `${g.label} (depuis ${g.since.slice(11, 16)} UTC)`;
