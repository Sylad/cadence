import { relative } from 'node:path';
import { docLigne } from '../docsync/doc-projet.js';
import { shq } from '../porte/remote-gate.js';
import type { TourEntry } from './lead.js';

/**
 * Une ligne par projet sans README ou sans clé `docs.sync` (L1124), avec la commande à taper depuis `cwd` : `cadence init` agit dans le dossier où
 * il est lancé, celui du lead n'est pas le projet.
 */
export function tourDocLines(entries: TourEntry[], cwd: string): string[] {
  return entries.flatMap(({ dir, row }) => {
    if (!dir || !row.docManques) return [];
    // « ./ » devant un tiret : cd le lirait comme une option
    const chemin = relative(cwd, dir).replace(/^-/, './-');
    return [docLigne(row.project, row.docManques, chemin ? `(cd ${/^[\w./][\w./-]*$/.test(chemin) ? chemin : shq(chemin)} && cadence init)` : 'cadence init')];
  });
}
