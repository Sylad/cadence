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

/** Le corps du script `test` du clone si une étape jouée à sa racine l'a appelé, sinon null. */
export function suiteJouee(clone: string, etapes: { commandes?: string[][]; dossier?: string }[]): string | null {
  const { scripts = {} } = JSON.parse(readFileSync(join(clone, 'package.json'), 'utf8')) as { scripts?: Record<string, string> };
  const jouee = etapes.some((e) => !e.dossier && e.commandes?.some((c) => appelle(c.join(' '), scripts)));
  return jouee && typeof scripts.test === 'string' ? scripts.test : null;
}

/** Un rejeu ; `preuve` (L1354) : le run GitHub qui y remplace la suite, null quand elle est à jouer ; `jouer` reçoit ce run. */
interface Rejeu { etapes: Parameters<typeof suiteJouee>[1]; preuve: () => number | null; jouer: (ci: number | null) => void }

/**
 * Joue le rejeu, sauf si ce contenu a déjà été rejoué vert ; note le vert. Un verdict qu'on ne peut pas noter se dit, sans refuser la release.
 * Un rejeu vert noté sans la suite, sur la preuve d'un run GitHub (L1354), ne vaut plus quand cette preuve manque : la suite est alors jouée.
 */
export function uneSeuleFois(root: string, clone: string, { etapes, preuve, jouer }: Rejeu, out: (l: string) => void): void {
  const cle = cleDuCommit(clone, 'HEAD'); // lue avant le rejeu : le contenu jugé est celui du clone neuf
  const deja = suiteVerte(root, cle);
  const ci = deja && deja.ci === undefined ? null : preuve();
  if (deja && (deja.ci === undefined || ci !== null)) return out(`CI de publication non rejouée : déjà verte sur ce même contenu, en clone neuf (${deja.at}, node ${deja.node})`);
  jouer(ci);
  try {
    if (cle) noterSuiteVerte(root, { cle, suite: ci === null ? suiteJouee(clone, etapes) : null, node: process.version, at: new Date().toISOString(), ...(ci === null ? {} : { ci }) });
  } catch (e) {
    out(`  verdict de la suite non noté (${(e as Error).message}) : la porte la rejouera`);
  }
}
