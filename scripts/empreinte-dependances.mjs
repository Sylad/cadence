// L'empreinte des dépendances d'un sha : ce dont le changement demande une nouvelle installation. Sortie de src/porte/remote-gate.ts et
// src/porte/remote-venv.ts (L1377) : le cache de l'hôte et la préparation d'une copie sur cette machine (scripts/preparation-copie.mjs) lisent la même.
// JavaScript sans dépendance, comme git-tampon.mjs ; sa déclaration est empreinte-dependances.d.mts.
import { createHash } from 'node:crypto';
import { basename, posix } from 'node:path';
import { gitSpawnSync, gitSync } from './git-tampon.mjs';

/** Les lockfiles que l'empreinte couvre, à tout niveau du dépôt (R18). */
const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'Cargo.lock', 'go.sum'];
export const estLockfile = (f) => LOCKFILES.includes(basename(f));

const FICHIERS = ['pyproject.toml', 'setup.py', 'setup.cfg', 'pipfile', 'pdm.lock', 'environment.yml', 'environment.yaml', '.python-version'];

/** Les noms d'usage : `requirements-dev.txt`, `requirements3.txt`, `requirements-dev.lock`, `pylock.toml`. */
const FORMES = [/^([^/]*[-_.])?(requirements|constraints)\d*([-_.][^/]*)?\.(txt|in|lock)$/, /^pylock(\.[^/]+)?\.toml$/];

/** Un fichier qui déclare des dépendances Python (casse ignorée), tout fichier de liste sous `requirements/` ou `constraints/` compris. */
function declarePython(f) {
  const nom = basename(f).toLowerCase();
  return FICHIERS.includes(nom) || FORMES.some((r) => r.test(nom)) || /(^|\/)(requirements|constraints)\/.*\.(txt|in|lock)$/i.test(f);
}

/** `-r x`, `-cx`, `--requirement=x`, `--constraint "x y"` (pip, uv) : l'option, puis le chemin qui la suit. */
const OPTION = /(?<![^\s"'])(?:-[rc]|--requirement[= \t]|--constraint[= \t])[ \t]*/g;
const CHEMIN = /^(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"';&|]+))/;

/** `file: a.txt, b.txt` (setup.cfg) et `file = ["a.txt"]` (pyproject.toml) : les listes que setuptools lit. */
const DIRECTIVE = /\bfile[ \t]*[:=][ \t]*(\[[^\]]*\]|[^\n}]+)/g;

/** Les chemins que le texte du fichier `f` cite, tels qu'écrits, commentaires ôtés. */
function citations(f, texte) {
  const utile = texte.replace(/\\\r?\n/g, '').replace(/(^|\s)#.*$/gm, '');
  if (!/(^|\/)(setup\.cfg|pyproject\.toml)$/i.test(f)) {
    // Le chemin est lu sans être consommé : dans `bash -c "pip install -r x"`, x est cité aussi.
    return [...utile.matchAll(OPTION)].flatMap((m) => CHEMIN.exec(utile.slice(m.index + m[0].length))?.slice(1).find(Boolean) ?? []);
  }
  return [...utile.matchAll(DIRECTIVE)].flatMap((m) => m[1].split(/[\s,"'[\]]+/)).filter((c) => /\.(txt|in|lock)$/i.test(c));
}

/**
 * Les fichiers du sha que citent les fichiers `declares` et la commande `install`, de proche en proche et quel que soit leur nom (L1351). Un chemin
 * cité est relatif au fichier qui le cite, comme pip le lit ; à la racine pour la commande. `lire` rend le texte d'un fichier du sha, null s'il n'y
 * est pas ; une adresse, un chemin absolu ou hors du dépôt n'en est pas un.
 */
function fichiersCites(declares, install, lire) {
  const vus = new Set();
  const suivre = (depuis, texte) => {
    for (const c of citations(depuis, texte)) {
      const f = posix.join(posix.dirname(depuis), c);
      if (posix.isAbsolute(c) || c.includes('://') || f === '..' || f.startsWith('../') || vus.has(f)) continue;
      const contenu = lire(f);
      if (contenu === null) continue;
      vus.add(f);
      suivre(f, contenu);
    }
  };
  suivre('', install ?? '');
  for (const f of declares) suivre(f, lire(f) ?? '');
  return [...vus];
}

/** Le fichier `f` au sha, liens symboliques suivis ; null quand le sha ne l'a pas, ou quand le lien mène hors du dépôt (ou nulle part). */
function blobAuSha(repo, sha, f) {
  const { stdout } = gitSpawnSync(['cat-file', '--batch', '--follow-symlinks'], { cwd: repo, maxBuffer: 1 << 28, input: `${sha}:${f}\n` });
  const fin = stdout.indexOf('\n');
  const taille = / blob (\d+)$/.exec(stdout.subarray(0, fin).toString())?.[1];
  return taille ? stdout.subarray(fin + 1, fin + 1 + Number(taille)) : null;
}

/** Le contenu du fichier `f` au sha ; un lien qui mène hors du dépôt (ou nulle part) rend son propre texte. */
export const contenuAuSha = (repo, sha, f) =>
  blobAuSha(repo, sha, f) ?? gitSpawnSync(['show', `${sha}:${f}`], { cwd: repo, maxBuffer: 1 << 28 }).stdout;

/**
 * Empreinte des lockfiles et des fichiers de dépendances Python du sha (R3, R18), des fichiers que ceux-ci ou `install` citent, et de la commande
 * `install` qui les installe (L1351) ; null quand le sha n'a aucun de ces fichiers (pas de cache). `files` : leurs chemins dans le dépôt, triés.
 */
export function lockfileFingerprint(repo, sha, install) {
  const suivis = gitSync(['ls-tree', '-r', '--name-only', '-z', sha], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter(Boolean);
  const declares = suivis.filter((f) => (estLockfile(f) || declarePython(f)) && !f.split('/').includes('node_modules'));
  const lire = (f) => blobAuSha(repo, sha, f)?.toString() ?? (suivis.includes(f) ? '' : null);
  const files = [...new Set([...declares, ...fichiersCites(declares.filter(declarePython), install, lire)])].sort();
  if (!files.length) return null;
  const h = createHash('sha256');
  for (const f of files) {
    h.update(`${f}\0`);
    h.update(contenuAuSha(repo, sha, f));
    h.update('\0');
  }
  if (install) h.update(`gate.install\0${install}\0`);
  return { fp: h.digest('hex'), files };
}
