// Revue L1109, défaut 2 : l'intégration du moteur (cherry-pick, tests ciblés, commit du plan) et une porte jouée en place dans le même arbre.
// Le moteur ne cherchait la porte qu'une fois, avant le report ; une porte partie pendant le report voyait HEAD bouger par un commit de programme
// (que la garde laisse passer) et finissait non probante. Chacun pose sa marque PUIS cherche celle de l'autre : le moteur sa marque d'intégration
// (`<git-common-dir>/cadence/integration/<pid>.json`) avant `gateInPlace`, la porte sa tenue (`holdRepo`) avant `integrationHere`. Quel que soit
// l'ordre des deux départs, l'un voit l'autre (au pire les deux, et chacun recule : la porte ne joue pas, le moteur attend le passage suivant).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitCommonDir } from '../git.js';
import { holderAlive } from '../porte/lock.js';
import { processStart } from '../proc.js';
import { ancestry } from './ref-guard.js';
import { holdRepo } from './repo-held.js';

interface Integration { pid: number; start?: string; label: string; since: string }
const dirOf = (repo: string) => join(gitCommonDir(repo), 'cadence', 'integration');

/** Marque l'intégration du moteur en cours dans `repo` pour ce processus ; rend la fonction qui la retire. Illisible : aucune marque (l'état d'avant). */
export function markIntegration(repo: string, label: string): () => void {
  let file: string;
  try {
    const dir = dirOf(repo);
    mkdirSync(dir, { recursive: true });
    file = join(dir, `${process.pid}.json`);
    const m: Integration = { pid: process.pid, start: processStart(process.pid) ?? undefined, label, since: new Date().toISOString() };
    writeFileSync(file, JSON.stringify(m));
  } catch {
    return () => {};
  }
  return () => rmSync(file, { force: true });
}

/**
 * L'intégration du moteur vivante dans `repo`, ou null ; une marque laissée par un mort ne compte pas, ni celle d'un processus de `mine` (les
 * ancêtres de l'appelant : les tests ciblés que le moteur joue lui-même en place pendant son report).
 */
function integrationHere(repo: string, mine: number[]): Integration | null {
  let dir: string;
  try {
    dir = dirOf(repo);
  } catch {
    return null;
  }
  if (!existsSync(dir)) return null;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    let m: Integration;
    try {
      m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Integration;
    } catch {
      continue;
    }
    if (!mine.includes(Number(m.pid)) && holderAlive(Number(m.pid), m.start)) return m;
  }
  return null;
}

/**
 * L1112 : l'intégration du moteur vivante dans `repo` vue d'un autre processus que lui (`cadence release`, qui vient de poser son gel), ou null ;
 * ancêtres illisibles : null (la règle de la porte en place).
 */
export function integrationVivante(repo: string): Integration | null {
  const mine = ancestry();
  return mine ? integrationHere(repo, mine) : null;
}

/**
 * La tenue d'une porte jouée en place (`holdRepo`), posée avant de lire la marque du moteur : rend la fonction qui la libère, après avoir dit que la
 * porte joue dans l'arbre principal et vérifié ses dépendances (`ready`, qui dit ce qui manque). Rend null, la tenue déjà rendue, quand le moteur
 * intègre dans cet arbre (dit pourquoi rien n'est joué) ou que les dépendances ne sont pas prêtes. Ancêtres illisibles : la marque n'est pas lue.
 */
export function holdInPlaceGate(repo: string, short: string, out: (l: string) => void, ready: (cwd: string) => boolean): (() => void) | null {
  const unhold = holdRepo(repo, 'porte', `cadence verify --gate ${short}`);
  const mine = ancestry();
  const m = mine ? integrationHere(repo, mine) : null;
  if (m) {
    out(`verify --gate ${short} : ${m.label} (pid ${m.pid}, depuis ${m.since}) dans l'arbre principal ${repo} — HEAD peut y bouger, rien n'est joué ; `
      + 'la rejouer quand il a fini (quelques minutes, tests ciblés compris)');
  } else {
    out(`verify --gate ${short} : porte jouée dans l'arbre principal ${repo} (propre, au sha)`);
    if (ready(repo)) return unhold;
  }
  unhold();
  return null;
}
