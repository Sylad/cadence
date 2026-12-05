import { verdictFor, type GateVerdict } from '../porte/gate-verdict.js';
import { changedFiles, tryGit } from '../git.js';
import { isRequestFile, planSideAt, type PlanSideRefs } from '../plan/plan-side.js';
import { isMigrateCommit } from '../migrate/migrate-verdict.js';

const ZERO = /^0+$/;

/** La variable qui passe outre le verdict de la porte au push. */
export const UNGATED_ENV = 'CADENCE_PUSH_UNGATED';

/** Combien de commits de plan empilés on remonte au plus ; au-delà, le sha n'a pas de verdict (la porte se rejoue). */
const PLAN_HOPS = 50;

/**
 * Le verdict de la porte pour `sha`, ou, quand `sha` ne change que le plan (`planFile`) et n'a qu'un parent, celui de son parent, de proche en proche (un
 * commit de `raf done` sur un sha à porte verte ne fait pas rejouer la suite complète). Son propre verdict, s'il en a un, prime. `side` (`porte.gate.readsPlan`
 * absent) : un commit dont chaque fichier est un fichier du plan (`planSideAt` : le plan, `.cadence/**`, les sorties de `plan.onWrite`) hérite aussi ; sans
 * lui, seul un commit qui ne change que `planFile` et des documents du registre des demandes (`.cadence/demandes/*.json`). Les sorties de `plan.onWrite` sont
 * lues au commit traversé ET au sha dont le verdict est repris, jamais dans l'arbre courant : une sortie que la configuration jugée ne déclarait pas n'hérite
 * pas de son verdict. Un commit de `cadence migrate` (`isMigrateCommit` : il porte tous les fichiers qu'un même migrate a écrits et eux seuls, porte
 * résolue inchangée, chacun passé exactement du blob d'avant au blob d'après ; un commit partiel n'hérite pas) hérite lui aussi (L1031). Une fusion (deux parents), un commit racine, un commit qui touche
 * autre chose que le plan ou un commit sans fichier n'héritent de rien.
 */
function planVerdict(root: string, sha: string, planFile: string, side?: PlanSideRefs): GateVerdict | null {
  const planOnly = (files: string[], rev: string) => (side
    ? files.length > 0 && files.every(planSideAt(root, rev, side))
    : files.length > 0 && files.every((f) => f === planFile || isRequestFile(f)));
  const crossed: string[][] = [];
  let at = sha;
  for (let hop = 0; hop <= PLAN_HOPS; hop++) {
    const verdict = verdictFor(root, at);
    if (verdict) return crossed.every((files) => planOnly(files, at)) ? verdict : null;
    const parents = (tryGit(root, ['rev-list', '--parents', '-n1', at]) ?? '').trim().split(/\s+/).slice(1);
    const files = parents.length === 1 ? changedFiles(root, at) : [];
    if (planOnly(files, at)) crossed.push(files);
    else if (parents.length !== 1 || !isMigrateCommit(root, at, parents[0]!)) return null;
    at = parents[0]!;
  }
  return null;
}

/**
 * Les sha locaux des branches (`refs/heads/`) que pousse l'entrée standard du hook pre-push, dans l'ordre : une suppression, un sha illisible et une réf
 * hors `refs/heads/` (un tag) n'en sont pas.
 */
export function pushedBranchShas(input: string): string[] {
  const shas: string[] = [];
  for (const entry of input.split('\n')) {
    const [ref, local, remoteRef] = entry.trim().split(/\s+/);
    if (!ref || !local || ZERO.test(local) || !/^[0-9a-f]{7,64}$/.test(local)) continue;
    if ((remoteRef || ref).startsWith('refs/heads/')) shas.push(local);
  }
  return shas;
}

/**
 * Le refus d'un push dont le sha de tête n'a pas de verdict vert de `cadence verify --gate` : pour chaque ligne de
 * l'entrée standard du hook pre-push, le sha local d'une branche (`refs/heads/`) doit avoir son dernier verdict à 0
 * dans l'état partagé du dépôt. Absent ou rouge, le refus nomme le sha, dit lequel des deux et donne la commande qui
 * rend le verdict (`cadence verify --gate --sha <sha>`) ; il rappelle la variable qui passe outre. Une suppression de
 * branche, un sha illisible et une réf hors `refs/heads/` (un tag : son sha est celui de l'objet tag, pas d'un commit à
 * vérifier) passent. Sans porte déclarée (`gate` faux) rien n'est exigé. Un commit qui ne change que le plan
 * (`planFile`, relatif à la racine du dépôt) et le registre des demandes reprend le verdict de son parent
 * (`planVerdict`) ; avec `side`, tout commit de plan seul au sens de `planSideAt`.
 */
export function gateRefusal(root: string, gate: boolean, input: string, planFile: string, side?: PlanSideRefs): string | null {
  if (!gate) return null;
  for (const local of pushedBranchShas(input)) {
    const verdict = planVerdict(root, local, planFile, side);
    if (verdict?.code === 0) continue;
    const short = local.slice(0, 7);
    const state = verdict ? `sa porte est rouge (verdict du ${verdict.at.slice(0, 10)})` : 'aucun verdict de la porte pour ce sha';
    return `push refusé — ${short} : ${state} ; la rejouer : cadence verify --gate --sha ${short} (vert, le push passe) ; ${UNGATED_ENV}=1 git push … pour passer outre`;
  }
  return null;
}
