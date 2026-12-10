// Le diff d'un cas du golden master depuis sa base, et l'index quand ni l'arbre ni HEAD ne le disent (L1043 et sa revue) : tout ce que git
// montre infidèlement (binaire, octet invalide, cible de lien, filtre, textconv) porte l'empreinte de son contenu normalisé. Utilisé par etatGit
// (scripts/golden-master.mjs).
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { empreinteIndex } from './golden-master-arbre.mjs';
import { binaireNormalise, contenuNormalise, empreinte, entreeDe, lienVu, nomVisible, rendu } from './golden-master-rendu.mjs';

const git = (cwd, env, ...args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const noms = (cwd, env, ...args) => git(cwd, env, ...args, '-z').split('\0').filter(Boolean);

/**
 * Ce que le diff ne dit pas fidèlement d'un fichier changé (L1043, second avis), dit par une empreinte de son contenu normalisé : un binaire pour
 * git (octet nul, ou `binary` de .gitattributes : « texte désormais », que le diff ne montre pas) et un texte qui n'est pas de l'UTF-8 valide (le
 * diff, lu en UTF-8, rend chaque octet invalide par le même caractère de remplacement). Un texte UTF-8 diffé est fidèle : rien de plus.
 */
function infidele(f, binaireGit, entree, norm) {
  const nom = nomVisible(f);
  if (!entree) return binaireGit ? [`--- binaire : ${nom} (retiré)`] : [];
  if (entree.lien !== undefined) {
    if (entree.lienBrut) return [`--- ${binaireGit ? 'binaire' : 'non UTF-8'} : ${nom} (${lienVu(entree, norm)})`];
    return binaireGit ? [`--- binaire : ${nom} (${lienVu(entree)})`] : [];
  }
  if (entree.brut) return [`--- ${binaireGit ? 'binaire' : 'non UTF-8'} : ${nom} (${binaireNormalise(entree, norm)})`];
  if (!binaireGit) return [];
  const texte = Buffer.from(norm.texte(entree.texte), 'utf8');
  return [`--- binaire : ${nom} (texte désormais, ${texte.length} octets, empreinte ${empreinte(texte)})`];
}

/** Ce qu'il y a sur disque au chemin d'un fichier suivi : son entrée, ou rien s'il est absent ou devenu un dossier (revue L1043 : pas de EISDIR). */
function surDisque(cwd, f) {
  let entree;
  try {
    entree = entreeDe(join(cwd, f));
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return undefined;
    throw e;
  }
  return entree.dossier ? undefined : entree;
}

/** Le diff de git tel quel : ni textconv ni pilote externe (revue L1043 : un textconv qui ne montre que la première ligne cachait la suite). */
const DIFF_BRUT = ['diff', '--no-textconv', '--no-ext-diff'];

/**
 * Les fichiers suivis que git filtre (clean de .gitattributes, fins de ligne) : le diff et le status les voient filtrés, et deux contenus sur
 * disque différents peuvent s'y confondre (revue L1043). Chacun est dit par l'empreinte de son contenu normalisé sur disque ; un fichier que le
 * filtre ne change pas n'a pas de ligne.
 */
function filtres(cwd, env, norm) {
  const suivis = [...new Set(noms(cwd, env, 'ls-files'))].filter((f) => {
    try {
      return lstatSync(join(cwd, f)).isFile();
    } catch {
      return false;
    }
  });
  if (suivis.length === 0) return [];
  const hacher = (...options) => git(cwd, env, 'hash-object', ...options, '--', ...suivis).split('\n');
  const [filtre, brut] = [hacher(), hacher('--no-filters')];
  return suivis.flatMap((f, i) => {
    if (filtre[i] === brut[i]) return [];
    const contenu = contenuNormalise(readFileSync(join(cwd, f)), norm);
    return [`--- sur disque : ${nomVisible(f)} (filtré par git, ${contenu.length} octets, empreinte ${empreinte(contenu)})`];
  });
}

/**
 * Le diff depuis `base` (commité ou non, rendu), suivi de ce qu'il ne dit pas fidèlement (infidele, filtres) ; l'index (diff depuis `base` et
 * empreinte), seulement quand il diffère de l'arbre de travail ET de HEAD. `empreintes` : le cache des blobs d'etatGit.
 */
export function diffEtIndex(cwd, env, base, norm, empreintes) {
  // Les ids de blob d'en-tête (`index a..b`) : `<sha>`, toujours. Celui d'un fichier non indexé n'est pas un objet du dépôt, et il change avec
  // le contenu brut (L1043) ; le corps du diff dit le contenu, normalisé, et un binaire est dit plus bas par sa taille et son empreinte.
  const masquer = (d) => d.replace(/^index [0-9a-f]+\.\.[0-9a-f]+/gm, 'index <sha>..<sha>');
  const diff = masquer(git(cwd, env, ...DIFF_BRUT, base, '--', '.'));
  const binaires = git(cwd, env, ...DIFF_BRUT, '--numstat', '--no-renames', '-z', base, '--', '.').split('\0').filter(Boolean).flatMap((l) => {
    const binaireGit = l.startsWith('-\t-\t');
    const f = l.split('\t').slice(2).join('\t');
    return infidele(f, binaireGit, surDisque(cwd, f), norm);
  });
  const sousLeDiff = [...binaires, ...filtres(cwd, env, norm)];
  // L'index, quand ni l'arbre de travail ni HEAD ne le disent (revue L1043) : sans cette section, il est l'un des deux (le status dit lequel).
  const differe = (...a) => git(cwd, env, ...DIFF_BRUT, '--name-only', '-z', ...a, '--', '.') !== '';
  const index = differe() && differe('--cached', 'HEAD')
    ? `${rendu(masquer(git(cwd, env, ...DIFF_BRUT, '--cached', base, '--', '.')))}\ncontenu : ${empreinteIndex(cwd, env, norm, empreintes)}`
    : '';
  return { diff: [diff && rendu(diff), ...sousLeDiff].filter(Boolean).join('\n'), index };
}
