// Les dépendances Python de la porte distante (L1351) : les fichiers qui les déclarent, et la .venv dont l'interpréteur n'existe pas sur l'hôte.
// Une .venv ne contient pas Python : `bin/python` est un lien vers l'interpréteur de la machine qui l'a créée (celui d'uv, de pyenv, du système).

import { basename, posix } from 'node:path';

const FICHIERS = ['pyproject.toml', 'setup.py', 'setup.cfg', 'pipfile', 'pdm.lock', 'environment.yml', 'environment.yaml', '.python-version'];

/** Les noms d'usage : `requirements-dev.txt`, `requirements3.txt`, `requirements-dev.lock`, `pylock.toml`. */
const FORMES = [/^([^/]*[-_.])?(requirements|constraints)\d*([-_.][^/]*)?\.(txt|in|lock)$/, /^pylock(\.[^/]+)?\.toml$/];

/** Un fichier qui déclare des dépendances Python (casse ignorée), tout fichier de liste sous `requirements/` ou `constraints/` compris. */
export function declarePython(f: string): boolean {
  const nom = basename(f).toLowerCase();
  return FICHIERS.includes(nom) || FORMES.some((r) => r.test(nom)) || /(^|\/)(requirements|constraints)\/.*\.(txt|in|lock)$/i.test(f);
}

/** `-r x`, `-cx`, `--requirement=x`, `--constraint "x y"` (pip, uv) : l'option, puis le chemin qui la suit. */
const OPTION = /(?<![^\s"'])(?:-[rc]|--requirement[= \t]|--constraint[= \t])[ \t]*/g;
const CHEMIN = /^(?:"([^"\n]+)"|'([^'\n]+)'|([^\s"';&|]+))/;

/** `file: a.txt, b.txt` (setup.cfg) et `file = ["a.txt"]` (pyproject.toml) : les listes que setuptools lit. */
const DIRECTIVE = /\bfile[ \t]*[:=][ \t]*(\[[^\]]*\]|[^\n}]+)/g;

/** Les chemins que le texte du fichier `f` cite, tels qu'écrits, commentaires ôtés. */
function citations(f: string, texte: string): string[] {
  const utile = texte.replace(/\\\r?\n/g, '').replace(/(^|\s)#.*$/gm, '');
  if (!/(^|\/)(setup\.cfg|pyproject\.toml)$/i.test(f)) {
    // Le chemin est lu sans être consommé : dans `bash -c "pip install -r x"`, x est cité aussi.
    return [...utile.matchAll(OPTION)].flatMap((m) => CHEMIN.exec(utile.slice(m.index + m[0].length))?.slice(1).find(Boolean) ?? []);
  }
  return [...utile.matchAll(DIRECTIVE)].flatMap((m) => m[1]!.split(/[\s,"'[\]]+/)).filter((c) => /\.(txt|in|lock)$/i.test(c));
}

/**
 * Les fichiers du sha que citent les fichiers `declares` et la commande `install`, de proche en proche et quel que soit leur nom (L1351). Un chemin
 * cité est relatif au fichier qui le cite, comme pip le lit ; à la racine pour la commande. `lire` rend le texte d'un fichier du sha, null s'il n'y
 * est pas ; une adresse, un chemin absolu ou hors du dépôt n'en est pas un.
 */
export function fichiersCites(declares: string[], install: string | undefined, lire: (f: string) => string | null): string[] {
  const vus = new Set<string>();
  const suivre = (depuis: string, texte: string): void => {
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

const MARQUE = 'VENV-MORTE\t';

/**
 * Script `sh` : une ligne par .venv dont l'interpréteur (ou le dossier, quand il est lui-même un lien) n'est pas joignable sur l'hôte. Les .venv sont
 * cherchées sous chaque chemin de la liste `paths` posé dans le worktree `wt` (un lien relatif n'a son sens qu'à sa place). La ligne porte le lien,
 * le chemin au bout de la chaîne, puis le dossier fermé à ce compte quand c'est lui qui empêche de savoir si l'interpréteur existe.
 */
export const scriptVenvMortes = (wt: string, paths: string): string =>
  `(cd ${wt} && while IFS= read -r p; do ` +
  `find "./$p" -name node_modules -prune -o -name .venv -print -prune -o -name pyvenv.cfg -print 2>/dev/null; done < ${paths} | while IFS= read -r v; do ` +
  `v="\${v#./}"; v="\${v%/pyvenv.cfg}"; for l in "$v" "$v/bin/python" "$v/bin/python3"; do f=$l; if [ -L "$f" ] && [ ! -e "$f" ]; then ` +
  `n=0; while [ -L "$f" ] && [ $n -lt 40 ]; do n=$((n + 1)); c=$(readlink "$f"); case "$c" in /*) f=$c;; *) f=$(dirname "$f")/$c;; esac; done; ` +
  `d=$(dirname "$f"); while [ ! -e "$d" ] && [ "$d" != / ] && [ "$d" != . ]; do d=$(dirname "$d"); done; if [ -x "$d" ]; then d=; fi; ` +
  `printf '${MARQUE.replace('\t', '\\t')}%s\\t%s\\t%s\\n' "$l" "$f" "$d"; break; fi; done; done)`;

/** La cause dite à l'humain, lue dans la sortie de `scriptVenvMortes` ; null quand toutes les .venv ont leur interpréteur. */
export function causeVenvMortes(output: string, host: string, install: boolean): string | null {
  const mortes = output.split('\n').filter((l) => l.startsWith(MARQUE)).map((l) => l.slice(MARQUE.length).split('\t'));
  if (!mortes.length) return null;
  const dites = mortes.map(([lien, cible, ferme]) => `${lien} vise ${cible}, ${ferme ? `illisible par ce compte (dossier ${ferme} fermé)` : 'absent de cet hôte'}`);
  const remede = install
    ? 'posée ainsi par porte.gate.install'
    : 'déclarer porte.gate.install dans cadence.yaml pour l\'installer sur l\'hôte, et lancer ses outils par .venv/bin/python -m <outil>';
  return `.venv inutilisable sur ${host} : ${dites.join(' ; ')} ; ${remede}`;
}
