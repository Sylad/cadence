import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { join, posix } from 'node:path';
import { parse } from 'yaml';
import { citedRefs } from '../plan/link.js';
import type { Ref } from '../plan/plan.js';
import { estNegative } from '../spec.js';
import { ficheAvantCritereNegatif, SEUIL_CRITERE_NEGATIF } from '../spec-montee.js';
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

/**
 * D-27 : un jeu de tests d'acceptation porte au moins un critère négatif — le test d'une règle `negatif: true` de la fiche
 * (ce qui ne doit PAS arriver) parmi les règles que le lot doit ; sinon `cadence spec green` refuse de le passer au vert.
 * La raison pour laquelle l'acceptation `json` (chemin relatif au dépôt) n'a pas de critère négatif, ou null quand elle en a un.
 * Les règles du lot sont celles de `reglesDuLotPourBrief` (clé « regles », sinon ses commits sur une fiche partagée, sinon toute la fiche) ;
 * il en faut une `negatif: true` dont un test prévu (« Rn — … ») figure, tel quel, dans l'un des fichiers listés.
 * `montee` : la fiche n'a aucune règle `negatif: true` et son premier commit est d'avant `SEUIL_CRITERE_NEGATIF` (`ficheAvantCritereNegatif`) — une fiche
 * d'avant la règle, que le lead signale sans refuser (chemin de montée). Une fiche neuve sans règle `negatif: true` est refusée.
 */
export function sansCritereNegatif(repo: string, json: string, a: Acceptation, partage: Partage): { message: string; montee: boolean } | null {
  let doc: unknown;
  try {
    doc = parse(readFileSync(join(repo, a.fiche), 'utf8'));
  } catch {
    return { message: `${json} : fiche ${a.fiche} illisible, son critère négatif ne peut pas être vérifié`, montee: false };
  }
  const brutes: unknown = (doc as { regles?: unknown } | null)?.regles;
  const regles = (Array.isArray(brutes) ? brutes : []).filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r));
  if (!regles.some(estNegative)) {
    return ficheAvantCritereNegatif(join(repo, a.fiche))
      ? { message: `${json} : la fiche ${a.fiche} n'a aucune règle « negatif: true » (fiche commitée avant le ${SEUIL_CRITERE_NEGATIF}, d'avant le critère négatif)`, montee: true }
      : { message: `${json} : la fiche ${a.fiche} n'a aucune règle « negatif: true » — fiche neuve (commitée le ${SEUIL_CRITERE_NEGATIF} ou après, ou pas encore commitée) : une règle « negatif: true » dit ce qui ne doit PAS arriver`, montee: false };
  }
  const siennes = reglesDuLotPourBrief({ repo, lot: a.lot, fiche: a.fiche, acceptation: json, partage });
  const dues = siennes ? regles.filter((r) => siennes.has(String(r.id))) : regles;
  const negatives = dues.filter(estNegative);
  const portee = siennes ? `règles du lot : ${[...siennes].join(', ')}` : 'toute la fiche';
  if (!negatives.length) return { message: `${json} : aucun critère négatif parmi les règles que le lot doit (${portee}) — une règle « negatif: true » de ${a.fiche} dit ce qui ne doit PAS arriver, et son test va dans l'acceptation`, montee: false };
  const noms = negatives.flatMap((r) => (Array.isArray(r.tests) ? r.tests : [])).filter((t): t is string => typeof t === 'string' && t !== '');
  const textes = a.fichiers.map((f) => {
    try {
      return readFileSync(join(repo, f), 'utf8');
    } catch {
      return '';
    }
  });
  if (noms.some((n) => textes.some((t) => t.includes(n)))) return null;
  return { message: `${json} : aucun test d'un critère négatif dans les fichiers listés (attendu l'un de : ${noms.map((n) => `« ${n} »`).join(', ')})`, montee: false };
}
