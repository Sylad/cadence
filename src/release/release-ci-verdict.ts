// L1305 : le rejeu de la CI de publication joué une seule fois par contenu ; son vert, noté par src/verify/suite-verdict.ts, vaut pour la vraie release
// qui suit l'essai à blanc, et pour la porte du commit de version.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleDuCommit, noterSuiteVerte, suiteVerte } from '../verify/suite-verdict.js';

/** Les scripts npm qu'une commande appelle à coup sûr : `npm test`, `npm run x`, et ceux de leur corps quand il n'est fait que de `a && b`. */
export function appelle(commande: string, scripts: Record<string, string>, vus: string[] = []): boolean {
  return commande.split('&&').some((c) => {
    const nom = /^\s*npm (?:run(?:-script)? )?([\w:.-]+)(?: --if-present)?\s*$/.exec(c)?.[1];
    if (nom === 'test' || nom === 't') return true;
    const corps = nom && /\brun/.test(c) && !vus.includes(nom) ? scripts[nom] : undefined;
    return corps !== undefined && !/[|;\n]|(^|[^&])&([^&]|$)/.test(corps) && appelle(corps, scripts, [...vus, nom!]);
  });
}

/** Une commande npm sans rien pour le shell : jouable par son argv. */
const SIMPLE = /^npm [\w@%+=:,./\s-]+$/;
/** Un morceau dont l'effet se perdrait dans le suivant (`cd`, `export`, une affectation seule), ou un échappement. */
const ETAT = [/^(cd|export|set|source|\.)\s/, /^\w+=\S*$/, /[`\\]/];

/** Un morceau entier et sans état ; sinon le `&&` qui le borne était entre guillemets ou parenthèses, ou le suivant en dépend. */
const seul = (c: string): boolean => !ETAT.some((re) => re.test(c)) && c.split('"').length % 2 === 1 && c.split("'").length % 2 === 1
  && c.split('(').length === c.split(')').length;

/** Le script npm qu'appelle un morceau, avec ses `pre` et `post`, dans l'ordre où npm les joue ; aucun pour la suite elle-même. */
function scriptsDe(morceau: string): string[] {
  const nom = /^npm run(?:-script)? ([\w:.-]+)/.exec(morceau)?.[1];
  return !nom || nom === 'test' || nom === 't' ? [] : [`pre${nom}`, nom, `post${nom}`];
}

/**
 * Ce que joue une commande qui appelle la suite, la suite en moins (L1354) : `npm run prepublishOnly` = `npm run typecheck && npm test` rend
 * `npm run typecheck`, les scripts `pre` et `post` compris. Un contrôle que la CI de la branche ne joue peut-être pas n'est donc jamais perdu.
 * Les autres morceaux passent par `npm exec -c`, qui leur donne le shell et le PATH d'un script npm. Null : un corps qu'on ne sait pas découper.
 */
export function sansSuite(commande: string, scripts: Record<string, string>): string[][] | null {
  const morceaux = commande.split('&&').map((m) => m.trim()).filter(Boolean);
  if (!morceaux.every(seul)) return null;
  const restes = morceaux.flatMap((c): (string[][] | null)[] => {
    if (appelle(c, scripts)) return scriptsDe(c).map((s) => sansSuite(scripts[s] ?? '', scripts));
    return [[SIMPLE.test(c) ? c.split(/\s+/) : ['npm', 'exec', '-c', c]]];
  });
  return restes.includes(null) ? null : restes.flatMap((r) => r ?? []);
}

/** Le corps du script `test` du clone si une étape jouée à sa racine l'a appelé, sinon null. */
export function suiteJouee(clone: string, etapes: { commandes?: string[][]; dossier?: string }[]): string | null {
  const { scripts = {} } = JSON.parse(readFileSync(join(clone, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
  const jouee = etapes.some((e) => !e.dossier && e.commandes?.some((c) => appelle(c.join(' '), scripts)));
  return jouee && typeof scripts.test === 'string' ? scripts.test : null;
}

/** Un rejeu ; `preuve` (L1354) : le run GitHub qui y remplace la suite, null quand elle est à jouer ; `jouer` reçoit ce run. */
interface Rejeu<P> { etapes: Parameters<typeof suiteJouee>[1]; preuve: () => P | null; jouer: (ci: P | null) => void }

/**
 * Joue le rejeu, sauf si ce contenu a déjà été rejoué vert ; note le vert. Un verdict qu'on ne peut pas noter se dit, sans refuser la release.
 * Un rejeu vert noté sans la suite, sur la preuve d'un run GitHub (L1354), ne vaut plus quand cette preuve manque : la suite est alors jouée.
 */
export function uneSeuleFois<P extends { run: number }>(root: string, clone: string, { etapes, preuve, jouer }: Rejeu<P>, out: (l: string) => void): void {
  const cle = cleDuCommit(clone, 'HEAD'); // lue avant le rejeu : le contenu jugé est celui du clone neuf
  const deja = suiteVerte(root, cle);
  const ci = deja && deja.ci === undefined ? null : preuve();
  if (deja && (deja.ci === undefined || ci !== null)) return out(`CI de publication non rejouée : déjà verte sur ce même contenu, en clone neuf (${deja.at}, node ${deja.node})`);
  jouer(ci);
  try {
    if (cle) noterSuiteVerte(root, { cle, suite: ci === null ? suiteJouee(clone, etapes) : null, node: process.version, at: new Date().toISOString(), ...(ci === null ? {} : { ci: ci.run }) });
  } catch (e) {
    out(`  verdict de la suite non noté (${(e as Error).message}) : la porte la rejouera`);
  }
}
