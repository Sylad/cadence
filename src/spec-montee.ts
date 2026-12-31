import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { critereNegatifManquant } from './spec.js';
import { exigencesEcran } from './spec-ecran.js';
import { cleTrouvee, type Formulation, formulationsDouteuses, phraseTrouvee } from './spec-formulations.js';
import { gitSync } from '../scripts/git-tampon.mjs';

// Chemin de montée du critère négatif (D-27, L759) : une fiche d'avant la règle est avertie, une fiche neuve est refusée.

/**
 * Le jour où la règle du critère négatif est entrée en vigueur (L759). Une fiche dont le premier commit est d'un jour antérieur est
 * « d'avant la règle » ; une fiche commitée ce jour-là ou après, ou pas encore commitée, est neuve.
 */
export const SEUIL_CRITERE_NEGATIF = '2026-12-07';

const git = (cwd: string, args: string[]): string => gitSync(args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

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
 * Le texte de la version commitée (HEAD) de la fiche `path` (chemin absolu) quand elle est d'avant une règle entrée en vigueur le jour `seuil` :
 * son premier commit est antérieur, ou d'une date illisible dans un clone superficiel. `null` pour une fiche neuve : pas encore commitée, hors
 * dépôt, ou commitée ce jour-là ou après.
 */
export function versionDAvant(path: string, seuil: string): string | null {
  const date = datePremierCommit(path);
  if (date === null || (date !== 'inconnu' && date >= seuil)) return null;
  try {
    const dir = dirname(path);
    const rel = git(dir, ['ls-files', '--full-name', '--', path]);
    return git(git(dir, ['rev-parse', '--show-toplevel']), ['show', `HEAD:${rel}`]);
  } catch {
    return null;
  }
}
const lu = (texte: string): unknown => { try { return parse(texte); } catch { return null; } };

/**
 * Vrai quand la fiche `path` relève du chemin de montée du critère négatif : d'avant `SEUIL_CRITERE_NEGATIF` ET sans critère négatif dans sa
 * version commitée. Une fiche dont la version commitée en a un est refusée sans lui : la règle ne se perd pas une fois posée.
 */
export function ficheAvantCritereNegatif(path: string, seuil: string = SEUIL_CRITERE_NEGATIF): boolean {
  const avant = versionDAvant(path, seuil);
  return avant !== null && critereNegatifManquant(lu(avant)) !== null;
}

/** Le jour où les exigences de la fiche prête sont entrées en vigueur (L1327) : même lecture que `SEUIL_CRITERE_NEGATIF`. */
export const SEUIL_SPEC_PRETE = '2027-01-01';

/**
 * Ce que la fiche `path` (texte `source`, document `doc`) doit encore dire pour être codée sans question : `refus` pour une fiche neuve ; sur une
 * fiche d'avant la règle, `avertissements` pour une clé que sa version commitée n'avait déjà pas et pour une formulation qui y était déjà.
 */
export function ecartsSpecPrete(path: string, source: string, doc: unknown, formulations?: readonly Formulation[], seuil: string = SEUIL_SPEC_PRETE): { refus: string[]; avertissements: string[] } {
  const exigences = exigencesEcran(doc), trouvees = formulationsDouteuses(source, formulations);
  const avant = exigences.length || trouvees.length ? versionDAvant(path, seuil) : null;
  const absentes = new Set(avant === null ? [] : exigencesEcran(lu(avant)).filter((e) => e.absente).map((e) => e.cle));
  const dejaLa = new Set(avant === null ? [] : formulationsDouteuses(avant, formulations).map(cleTrouvee));
  const jugees = [
    ...exigences.map((e) => ({ message: e.message, ancien: e.absente && absentes.has(e.cle) })),
    ...trouvees.map((t) => ({ message: phraseTrouvee(t), ancien: dejaLa.has(cleTrouvee(t)) })),
  ];
  const de = (ancien: boolean): string[] => jugees.filter((j) => j.ancien === ancien).map((j) => j.message);
  return { refus: de(false), avertissements: de(true) };
}
