// L928 : la porte que `cadence verify --gate --sha X` rejoue est celle du cadence.yaml de X, pas celle de l'arbre courant. Vécu 27-11 (canopy-map) :
// la porte de HEAD appelait scripts/ci-skipped_test.sh, absent à 3db3f71 ; verify --gate --sha 3db3f71 rendait un faux rouge « not found »
// (contournement d'alors : git checkout --detach 3db3f71). La porte, `verify:` et `run.memoryMax` sont lus du fichier de X.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RafError } from '../plan/plan-types.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

const echec = (r: ReturnType<typeof spawnSync>): string => String(r.stderr ?? '').trim() || r.error?.message || `code ${r.status}`;

/** Le texte du cadence.yaml de `sha`, null s'il n'y est pas ; un arbre ou un blob illisible (clone partiel) lève, jamais « absent ». */
export function texteAuSha(top: string, sha: string): string | null {
  const git = (...args: string[]) => gitSpawnSync(args, { cwd: top, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const short = sha.slice(0, 7);
  const present = git('ls-tree', '-z', sha, '--', 'cadence.yaml');
  if (present.error || present.status !== 0) throw new RafError(`verify --gate : l'arbre de ${short} est illisible (git ls-tree : ${echec(present)})`);
  if (present.stdout === '') return null;
  const blob = git('show', `${sha}:cadence.yaml`);
  if (blob.error || blob.status !== 0) throw new RafError(`verify --gate : cadence.yaml de ${short} illisible (git show : ${echec(blob)})`);
  return blob.stdout;
}

/** `lire` sur une copie jetable de `texte`, retirée avant de rendre ; un refus qui nomme la copie la nomme `nom`. */
export function lireCopie<T>(texte: string, nom: string, lire: (fichier: string, nom: string) => T): T {
  const dossier = mkdtempSync(join(tmpdir(), 'cadence-porte-au-sha-'));
  const fichier = join(dossier, 'cadence.yaml');
  try {
    writeFileSync(fichier, texte);
    return lire(fichier, nom);
  } catch (e) {
    if (e instanceof Error) e.message = e.message.split(fichier).join(nom);
    throw e;
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

/**
 * Lit le cadence.yaml de `sha` (à la racine `top` du dépôt) par `lire(fichier, nom)` : `fichier` est une copie jetable du blob, `nom` ce que les
 * messages disent (« cadence.yaml de 3db3f71 »). Une ligne est écrite quand la porte lue n'est pas celle de l'arbre courant : le fichier du sha diffère
 * de celui de l'arbre (modifié, commité après, absent de l'arbre), ou il est absent au sha (le dépôt n'avait pas encore de cadence.yaml) et le fichier
 * de l'arbre est lu, dit.
 */
export function lireConfigAuSha<T>(top: string, sha: string, out: (line: string) => void, lire: (fichier: string, nom: string) => T): T {
  const short = sha.slice(0, 7);
  const arbre = join(top, 'cadence.yaml');
  const texte = texteAuSha(top, sha);
  if (texte === null) {
    out(`verify --gate ${short} : cadence.yaml absent de ${short} — porte lue dans l'arbre courant (${arbre})`);
    return lire(arbre, arbre);
  }
  const lu = lireCopie(texte, `cadence.yaml de ${short}`, lire);
  if (!existsSync(arbre) || readFileSync(arbre, 'utf8') !== texte) {
    out(`verify --gate ${short} : porte lue dans le cadence.yaml de ${short}, qui diffère de celui de l'arbre courant`);
  }
  return lu;
}
