// Les fichiers suivis qu'une commande laisse autres que leur commit (L1377). porte.gate.install coupée avec son run : le garde (npm-ci-garde.mjs) note ce
// qu'elle a écrit quand elle s'arrête, et la reprise ne remet au commit que cela, jamais ce qui a été changé depuis.
// JavaScript sans dépendance, comme le garde qui l'importe.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';

/** Où la copie garde ses dépendances pendant l'installation : un dossier que git ignore de lui-même (son .gitignore), jamais commité par la session d'un run repris après une coupure. */
export const COTE = '.cadence-avant-install';
const NOTE = 'ecrits.json';

/** Les fichiers suivis de `racine` qui ne sont plus ceux de son commit. */
export const modifies = (racine) => gitSpawnSync(['diff', '--name-only', '-z', 'HEAD'], { cwd: racine, encoding: 'utf8' }).stdout.split('\0').filter(Boolean);

/** L'empreinte de ce qu'est `f` ; vide s'il n'est pas là. */
function contenu(f) {
  try {
    return createHash('sha256').update(lstatSync(f).isSymbolicLink() ? `lien ${readlinkSync(f)}` : readFileSync(f)).digest('hex');
  } catch {
    return '';
  }
}

/** Note, dans le dossier de côté de `racine`, les fichiers suivis tels que la commande qui s'arrête les laisse. Sans ce dossier (le npm ci de la porte), rien. */
export function noterEcrits(racine) {
  const cote = join(racine, COTE);
  if (!existsSync(cote)) return;
  writeFileSync(join(cote, NOTE), JSON.stringify(Object.fromEntries(modifies(racine).map((f) => [f, contenu(join(racine, f))]))));
}

/** Le test « `f` est encore tel que la commande coupée l'a laissé ». Sans note (garde tué net), elle n'est connue pour avoir écrit aucun fichier. */
export function ecritParLaCommande(racine) {
  let note = {};
  try { note = JSON.parse(readFileSync(join(racine, COTE, NOTE), 'utf8')); } catch { /* pas de note */ }
  return (f) => Object.hasOwn(note, f) && note[f] === contenu(join(racine, f));
}
