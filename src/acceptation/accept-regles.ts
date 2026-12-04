import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join, posix } from 'node:path';
import { parse } from 'yaml';
import { citedRefs } from '../plan/link.js';
import type { Ref } from '../plan/plan.js';
import { listAcceptations, parseAcceptation, type Acceptation } from './accept.js';

// Les règles dont un lot doit les tests sur une fiche partagée par plusieurs lots (fiche accept-regles-du-lot, issue #25).

/** Ce que `reglesDuLotPourBrief` a besoin de savoir pour juger une fiche partagée : `dir` = `config.spec.dir` (où chercher les acceptations voisines), `refsOf`
 * = `plan.refs` (lire les lots cités par un commit). */
interface Partage {
  dir: string;
  refsOf: (text: string) => Ref[];
}

type Regle = { id?: unknown; tests?: unknown };

/** Le lot jugé : le chemin de son acceptation (`path`, vide sans acceptation), son id et sa fiche. */
interface Jugement {
  repo: string;
  path: string;
  lot: string;
  fiche: string;
}

const git = (repo: string, ...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

const gitOk = (repo: string, ...args: string[]): boolean => {
  try {
    execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

/** L'acceptation lue au HEAD, ou null si elle y est illisible (R12). */
function auHead(repo: string, path: string): Acceptation | null {
  try {
    const a = parseAcceptation(git(repo, 'show', `HEAD:${path}`));
    return typeof a === 'string' ? null : a;
  } catch {
    return null;
  }
}

/** Vrai quand une autre acceptation lisible au HEAD de `dir`, d'un autre lot, vise la même fiche (R8, chemins normalisés) : la fiche est partagée. */
function partagee(j: Jugement, dir: string): boolean {
  return listAcceptations(j.repo, dir)
    .filter((p) => p !== j.path)
    .map((p) => auHead(j.repo, p))
    .some((o) => o !== null && o.lot !== j.lot && posix.normalize(o.fiche) === posix.normalize(j.fiche));
}

/** Les règles d'une fiche à une révision, par id ; vide quand la fiche n'y existe pas. Lève si elle y est illisible. */
function reglesA(repo: string, rev: string, fiche: string): Map<string, unknown> {
  if (!gitOk(repo, 'cat-file', '-e', `${rev}:${fiche}`)) return new Map();
  const doc = parse(git(repo, 'show', `${rev}:${fiche}`)) as { regles?: Regle[] } | null;
  return new Map((doc?.regles ?? []).flatMap((r): [string, unknown][] => (typeof r?.id === 'string' ? [[r.id, r]] : [])));
}

/** Les commits de sujet `spec` ou `docs` qui citent le lot (`citedRefs`) et ont touché la fiche (R2) ; les `test(<lot>)` et autres types ne comptent pas. */
function commitsDuLot(j: Omit<Jugement, 'path'>, refsOf: Partage['refsOf']): string[] {
  const out: string[] = [];
  for (const entree of git(j.repo, 'log', '--format=%H%x1f%s%x1f%b%x1e', '--', j.fiche).split('\x1e')) {
    const [sha, subject = '', body = ''] = entree.trim().split('\x1f');
    if (sha && /^(spec|docs)(\([^)]*\))?!?\s*:/.test(subject) && citedRefs({ sha, day: '', subject, body }, refsOf).some((r) => r.lot === j.lot)) out.push(sha);
  }
  return out;
}

/**
 * Les règles du lot sur une fiche partagée, sans liste déclarée (R3) : celles qu'ajoutent ou modifient (objet YAML
 * différent, mise en forme indifférente) ses commits. Null (toutes les règles) quand aucun commit du lot ne touche une
 * règle, ou que l'historique est illisible (R5, R6).
 */
function reglesDuLot(j: Omit<Jugement, 'path'>, refsOf: Partage['refsOf']): Set<string> | null {
  const touchees = new Set<string>();
  try {
    for (const sha of commitsDuLot(j, refsOf)) {
      const avant = reglesA(j.repo, `${sha}^`, j.fiche);
      for (const [id, r] of reglesA(j.repo, sha, j.fiche)) if (!isDeepStrictEqual(avant.get(id), r)) touchees.add(id);
    }
  } catch {
    return null;
  }
  return touchees.size ? touchees : null;
}

/** L'acceptation du lot lue dans l'arbre de travail, ou null si elle est absente ou illisible. */
function lue(repo: string, path: string): Acceptation | null {
  try {
    const a = parseAcceptation(readFileSync(join(repo, path), 'utf8'));
    return typeof a === 'string' ? null : a;
  } catch {
    return null;
  }
}

/**
 * Les règles du lot pour les briefs en aval (issue #27) : la clé « regles » de son acceptation si elle est une liste non vide d'ids, sinon, sur une fiche
 * que d'autres lots visent aussi, celles que ses commits `spec`/`docs` touchent ; null (toutes les règles) sinon. Jamais d'écart : un brief
 * garde toutes les règles plutôt que d'en perdre.
 */
export function reglesDuLotPourBrief(o: { repo: string; lot: string; fiche: string; acceptation?: string; partage: Partage }): Set<string> | null {
  const j: Jugement = { repo: o.repo, path: o.acceptation ?? '', lot: o.lot, fiche: o.fiche };
  const a = o.acceptation ? lue(o.repo, o.acceptation) : null;
  if (Array.isArray(a?.regles) && a.regles.length > 0 && a.regles.every((i) => typeof i === 'string' && i)) return new Set(a.regles as string[]);
  return partagee(j, o.partage.dir) ? reglesDuLot(j, o.partage.refsOf) : null;
}
