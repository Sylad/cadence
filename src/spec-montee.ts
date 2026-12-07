import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { critereNegatifManquant } from './spec.js';

// Chemin de montée du critère négatif (D-27, L759) : une fiche d'avant la règle est avertie, une fiche neuve est refusée.

/**
 * Le jour où la règle du critère négatif est entrée en vigueur (L759). Une fiche dont le premier commit est d'un jour antérieur est
 * « d'avant la règle » ; une fiche commitée ce jour-là ou après, ou pas encore commitée, est neuve.
 */
export const SEUIL_CRITERE_NEGATIF = '2026-12-07';

const git = (cwd: string, args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Les commits où l'historique d'un clone superficiel s'arrête (fichier `shallow` du dépôt) ; vide dans un clone complet. */
function bordsSuperficiels(top: string): Set<string> {
  const f = resolve(top, git(top, ['rev-parse', '--git-path', 'shallow']));
  return existsSync(f) ? new Set(readFileSync(f, 'utf8').split('\n').filter(Boolean)) : new Set();
}

/**
 * La date de la fiche `path` (chemin absolu) : le jour (AAAA-MM-JJ, date d'auteur, que rebase et cherry-pick gardent) de son premier
 * commit en remontant HEAD, renommages suivis. `null` : jamais commitée, ou hors dépôt git. `'inconnu'` : le premier commit trouvé est
 * le bord d'un clone superficiel (CI en profondeur 1), la vraie date n'est pas lisible.
 */
export function datePremierCommit(path: string): string | null {
  try {
    const dir = dirname(path);
    const rel = git(dir, ['ls-files', '--full-name', '--', path]);
    if (!rel) return null;
    const top = git(dir, ['rev-parse', '--show-toplevel']);
    const lignes = git(top, ['log', '--follow', '--format=%H %aI', '--', rel]).split('\n').filter(Boolean);
    const premier = lignes.at(-1);
    if (!premier) return null;
    const [sha, date] = premier.split(' ') as [string, string];
    return bordsSuperficiels(top).has(sha) ? 'inconnu' : date.slice(0, 10);
  } catch {
    return null;
  }
}

/**
 * Vrai quand la fiche `path` (chemin absolu) relève du chemin de montée : son premier commit est d'avant `SEUIL_CRITERE_NEGATIF` (ou d'une
 * date illisible dans un clone superficiel) ET sa version commitée (HEAD) n'a pas de critère négatif. Une fiche neuve — pas encore
 * commitée, hors dépôt, ou commitée le jour du seuil ou après — est refusée sans critère négatif ; une fiche dont la version commitée en a
 * un aussi : la règle ne se perd pas une fois posée.
 */
export function ficheAvantCritereNegatif(path: string, seuil: string = SEUIL_CRITERE_NEGATIF): boolean {
  const date = datePremierCommit(path);
  if (date === null || (date !== 'inconnu' && date >= seuil)) return false;
  try {
    const dir = dirname(path);
    const rel = git(dir, ['ls-files', '--full-name', '--', path]);
    const top = git(dir, ['rev-parse', '--show-toplevel']);
    return critereNegatifManquant(parse(git(top, ['show', `HEAD:${rel}`]))) !== null;
  } catch {
    return false;
  }
}
