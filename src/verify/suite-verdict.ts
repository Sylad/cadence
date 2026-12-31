// L1305 (D-131, D-135) : la suite entière n'est jouée qu'une fois en local par publication, dans le clone neuf sans identifiants de `cadence release`.
// Son verdict vert est noté dans `<git-common-dir>/cadence/suite-verdicts.json`, par contenu : le parent et l'arbre du commit de version. L'essai à
// blanc, la vraie release et le commit du lead ont le même parent et le même arbre ; un octet changé, ou un autre commit de départ, et le verdict
// ne vaut plus. Seul un vert est noté : un rouge se rejoue toujours.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tryGit } from '../git.js';

const FICHIER = 'suite-verdicts.json';
const GARDES = 50;

/**
 * `suite` : le corps du script npm `test` que le rejeu a joué, null s'il ne l'a pas joué (rejeu sans suite). `ci` (L1354) : le run GitHub qui avait
 * joué la suite à la place du rejeu ; la preuve est relue à chaque usage, ce verdict ne vaut rien sans elle.
 */
interface VerdictSuite { cle: string; suite: string | null; node: string; at: string; ci?: number }

/** Le contenu d'un commit à un seul parent : `<parent>:<arbre>` ; null sinon, ou si git ne répond pas. */
export function cleDuCommit(depot: string, sha: string): string | null {
  const [arbre, parents] = (tryGit(depot, ['show', '-s', '--format=%T%n%P', `${sha}^{commit}`, '--']) ?? '').split('\n');
  return arbre && parents && !parents.includes(' ') ? `${parents}:${arbre}` : null;
}

function fichier(depot: string): string {
  const commun = tryGit(depot, ['rev-parse', '--git-common-dir']);
  if (!commun) throw new Error('git rev-parse --git-common-dir en échec');
  return join(resolve(depot, commun), 'cadence', FICHIER);
}

/** Les verdicts notés ; un fichier absent ou illisible vaut « aucun verdict » : la suite est jouée. */
function lire(depot: string): VerdictSuite[] {
  try {
    const f = fichier(depot);
    const brut: unknown = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
    return Array.isArray(brut) ? brut.filter((v) => typeof v?.cle === 'string' && typeof v.node === 'string' && typeof v.at === 'string') : [];
  } catch {
    return [];
  }
}

/** Note un verdict vert ; écriture atomique, les `GARDES` plus récents gardés. */
export function noterSuiteVerte(depot: string, v: VerdictSuite): void {
  const f = fichier(depot);
  mkdirSync(join(f, '..'), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify([...lire(depot).filter((x) => x.cle !== v.cle), v].slice(-GARDES), null, 2)}\n`);
  renameSync(tmp, f);
}

/** Le verdict vert de ce contenu sous cette version de node, ou null. */
export function suiteVerte(depot: string, cle: string | null, node = process.version): VerdictSuite | null {
  return (cle && lire(depot).find((v) => v.cle === cle && v.node === node)) || null;
}

/** `porte.test` joue-t-elle la suite que le script npm `test` joue ? Écrite autrement, on ne sait pas : elle est jouée. */
export const memeSuite = (porte: string, suite: string): boolean =>
  [suite, `npx ${suite}`, 'npm test', 'npm run test'].includes(porte.trim());

/** Les étapes de la porte au sha, sans la suite quand le clone neuf de `cadence release` l'a déjà jouée, verte, sur ce même contenu ; dit en une ligne. */
export function sansSuiteDejaVerte<E extends { name: string; gate: unknown }>(depot: string, sha: string, etapes: E[], out: (l: string) => void): E[] {
  const tests = etapes.find((e) => e.name === 'tests');
  if (!tests || typeof tests.gate !== 'string') return etapes;
  const v = suiteVerte(depot, cleDuCommit(depot, sha));
  if (!v || v.suite === null || !memeSuite(tests.gate, v.suite)) return etapes;
  out(`verify --gate ${sha.slice(0, 7)} : tests non rejoués — la suite entière (${v.suite}) est déjà verte sur ce même contenu, en clone neuf par cadence release (${v.at}, node ${v.node})`);
  return etapes.filter((e) => e !== tests);
}
