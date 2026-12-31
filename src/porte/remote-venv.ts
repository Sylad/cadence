// Les dépendances Python de la porte distante (L1351) : les fichiers qui les déclarent, et la .venv dont l'interpréteur n'existe pas sur l'hôte.
// Une .venv ne contient pas Python : `bin/python` est un lien vers l'interpréteur de la machine qui l'a créée (celui d'uv, de pyenv, du système).

import { basename, dirname } from 'node:path';

const FICHIERS = ['pyproject.toml', 'setup.py', 'setup.cfg', 'Pipfile'];

/** Un fichier qui déclare des dépendances Python : requirements et constraints sous leurs noms d'usage (`requirements-dev.txt`, `requirements/base.txt`) compris. */
export const declarePython = (f: string): boolean =>
  FICHIERS.includes(basename(f)) || /^(.*[-_.])?(requirements|constraints)([-_.].*)?\.(txt|in)$/.test(basename(f)) ||
  (basename(dirname(f)) === 'requirements' && /\.(txt|in)$/.test(f));

const MARQUE = 'VENV-MORTE\t';

/**
 * Script `sh` : pour chaque chemin de la liste `paths` (un par ligne) posé dans le worktree `wt`, une ligne par .venv dont l'interpréteur (ou le
 * dossier, quand il est lui-même un lien) mène à un chemin absent de l'hôte : le lien, puis le chemin absent au bout de la chaîne. Lu dans le
 * worktree : un lien relatif n'a son sens qu'à sa place.
 */
export const scriptVenvMortes = (wt: string, paths: string): string =>
  `while IFS= read -r p; do for l in "$p" "$p/bin/python" "$p/bin/python3"; do f=${wt}/"$l"; ` +
  `if { [ "$(basename "$p")" = .venv ] || [ -f ${wt}/"$p/pyvenv.cfg" ]; } && [ -L "$f" ] && [ ! -e "$f" ]; then ` +
  `n=0; while [ -L "$f" ] && [ $n -lt 40 ]; do n=$((n + 1)); c=$(readlink "$f"); case "$c" in /*) f=$c;; *) f=$(dirname "$f")/$c;; esac; done; ` +
  `printf '${MARQUE.replace('\t', '\\t')}%s\\t%s\\n' "$l" "$f"; break; fi; done; done < ${paths}`;

/** La cause dite à l'humain, lue dans la sortie de `scriptVenvMortes` ; null quand toutes les .venv ont leur interpréteur. */
export function causeVenvMortes(output: string, host: string, install: boolean): string | null {
  const mortes = output.split('\n').filter((l) => l.startsWith(MARQUE)).map((l) => l.slice(MARQUE.length).split('\t'));
  if (!mortes.length) return null;
  const remede = install ? 'posée ainsi par porte.gate.install' : 'déclarer porte.gate.install dans cadence.yaml pour l\'installer sur l\'hôte';
  return `.venv inutilisable sur ${host} : ${mortes.map(([lien, cible]) => `${lien} vise ${cible}`).join(', ')}, absent de cet hôte ; ${remede}`;
}
