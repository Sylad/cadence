// L1239 : les liens symboliques d'une dépendance qui mènent hors du dépôt (`file:../voisin`, `link:`), gardés vivants dans le worktree d'un cadence run.
// Leur chemin relatif, juste depuis l'arbre principal, pointe dans le vide depuis ../.cadence-run/<worktree> : même règle que copyDeps de verify --gate
// (src/porte/worktree.ts). Partagé par scripts/copie-run.mjs (la copie) et scripts/environnement-porte.mjs (npm ci, qui repose le lien relatif du
// verrou). JavaScript sans dépendance ; sa déclaration est liens-sortants.d.mts.
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

/** Vrai si `p` est hors de `base` (deux vrais chemins). */
export const sort = (base, p) => { const r = relative(base, p); return r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r); };
const vraiChemin = (p) => { try { return realpathSync(p); } catch { return null; } };
/** Les liens symboliques sous `d`, sans en suivre aucun (`profondeur` : niveaux lus au plus). */
const liensSous = (d, profondeur) => spawnSync('find', [d, ...(profondeur ? ['-maxdepth', String(profondeur)] : []), '-type', 'l', '-print0'], { encoding: 'utf8', maxBuffer: 1 << 28 })
  .stdout.split('\0').filter(Boolean);
/** Le lien `copie` refait vers `cible`, absolu ; le nom est retiré d'abord : un lien lié en dur (`cp -al`) à l'arbre principal n'y est pas changé. */
const refaire = (copie, cible) => { unlinkSync(copie); symlinkSync(cible, copie); };

/**
 * Dans `copie`, copie du dossier de vrai chemin `de`, les liens dont la cible sort de `frontiere` et que la copie ne suit plus vers elle sont refaits
 * vers cette cible vivante. Un lien interne (espace de travail) et un lien déjà mort dans l'original sont laissés tels quels.
 */
export function refaireLiensSortants(frontiere, de, copie) {
  for (const lien of liensSous(de)) {
    const cible = vraiChemin(lien), la = join(copie, relative(de, lien));
    if (cible && sort(frontiere, cible) && vraiChemin(la) !== cible) refaire(la, cible);
  }
}

/** Les paquets du lockfile caché d'un node_modules, écrit par npm ; {} absent ou illisible. */
const paquets = (nm) => { try { return JSON.parse(readFileSync(join(nm, '.package-lock.json'), 'utf8')).packages ?? {}; } catch { return {}; } };

/**
 * Après un npm ci réussi : un lien de `nm` (premier niveau, portée comprise) qui pointe dans le vide reprend la cible vivante qu'il a dans le premier
 * des node_modules `sources` qui la connaît (celui d'avant, puis celui de l'arbre principal : la session a pu rejouer npm ci ou retirer le sien), si le
 * verrou installé y nomme la même (`resolved` des lockfiles cachés) ; une dépendance passée à un autre voisin ne garde pas le premier. L1355 : une cible
 * qui ne sort pas de `frontiere` (la racine de l'arbre principal) n'est jamais reprise, le lien reste mort : le dossier de travail devrait la porter, et le
 * lot a pu la supprimer. Rend ces cibles telles que le verrou les nomme (relatives à son dossier).
 */
export function garderLiensVivants(sources, nm, frontiere) {
  const morts = liensSous(nm, 2).filter((l) => !vraiChemin(l));
  if (!morts.length) return [];
  const avants = sources.map((d) => ({ d, noms: paquets(d) })), apres = paquets(nm), depot = vraiChemin(frontiere) ?? frontiere, internes = [];
  for (const lien of morts) {
    const nom = relative(nm, lien), cle = `node_modules/${nom.split(sep).join('/')}`, voulu = apres[cle]?.resolved;
    const cible = voulu && avants.filter((a) => a.noms[cle]?.resolved === voulu).map((a) => vraiChemin(join(a.d, nom))).find(Boolean);
    if (cible && sort(depot, cible)) refaire(lien, cible);
    else if (cible) internes.push(voulu);
  }
  return internes;
}
