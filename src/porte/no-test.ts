import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PorteRefusee, porteRefuseeTexte, readPorteConfig, type PorteConfig } from './porte-config.js';

/**
 * Un projet sans `porte.test` : `probable` est la commande que ses fichiers laissent deviner, ou null. `refus` : la porte n'est pas lue du tout
 * (ancien nom `orchestrate:`, `PorteRefusee`), la raison.
 */
export interface NoTestGate {
  probable: string | null;
  refus?: string;
}

/** Le script que `npm init` écrit quand on ne dit rien : il échoue toujours, ce n'est pas une suite. */
const NPM_PLACEHOLDER = /no test specified/i;

/** La commande de test que le dépôt laisse deviner : `scripts.test` de package.json, pytest de pyproject.toml, pom.xml ; null sinon. */
function probableTestCommand(repo: string): string | null {
  const pkg = join(repo, 'package.json');
  if (existsSync(pkg)) {
    try {
      const test = (JSON.parse(readFileSync(pkg, 'utf8')) as { scripts?: { test?: unknown } }).scripts?.test;
      if (typeof test === 'string' && test.trim() && !NPM_PLACEHOLDER.test(test)) return 'npm test';
    } catch {
      // un package.json illisible ne donne aucune commande
    }
  }
  const py = join(repo, 'pyproject.toml');
  if (existsSync(py) && /pytest/i.test(readFileSync(py, 'utf8'))) return 'pytest';
  if (existsSync(join(repo, 'pom.xml'))) return 'mvn test';
  return null;
}

/**
 * Le projet n'a pas de `porte.test` : ce qu'on en dit, ou null quand il en a un. Un cadence.yaml illisible ne se
 * signale pas ici (il a déjà sa propre erreur) ; une porte refusée pour son ancien nom `orchestrate:`, si (`refus`) : aucune suite ne sera lancée.
 */
export function noTestGate(repo: string): NoTestGate | null {
  let test: PorteConfig['test'];
  try {
    test = readPorteConfig(join(repo, 'cadence.yaml')).test;
  } catch (e) {
    return e instanceof PorteRefusee ? { probable: null, refus: e.refus } : null;
  }
  return test ? null : { probable: probableTestCommand(repo) };
}

/** La phrase du signalement, sans le nom du projet. */
export function noTestText(g: NoTestGate): string {
  if (g.refus) return porteRefuseeTexte(g.refus);
  const probable = g.probable ? ` · commande probable : ${g.probable} (à déclarer en porte.test)` : '';
  return `porte de tests absente : porte.test n'est pas déclaré, ni cadence run ni verify --gate ne lanceront la suite${probable}`;
}
