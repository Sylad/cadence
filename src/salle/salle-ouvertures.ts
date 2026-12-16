// L1186 (D-70) : le journal des ouvertures de la salle — une ligne horodatée par chargement de la page, dans un fichier local hors de tout dépôt,
// pour juger de son usage. `cadence salle --ouvertures` en fait le compte par jour. Méthode : docs/salle.md#journal-des-ouvertures.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { toDay, type Day } from '../dates.js';

/** Le fichier du journal : `$XDG_STATE_HOME/cadence/salle/ouvertures.log` (sans XDG_STATE_HOME : `~/.local/state`). Le même pour toutes les salles de la machine. */
export function fichierOuvertures(env: NodeJS.ProcessEnv): string {
  return join(env.XDG_STATE_HOME || join(env.HOME || homedir(), '.local', 'state'), 'cadence', 'salle', 'ouvertures.log');
}

/**
 * Note une ouverture : une ligne `<heure ISO>` ajoutée au journal (ajout seul : deux salles ou deux chargements à la fois ne s'écrasent pas).
 * Lève si le fichier ne s'écrit pas : l'appelant le dit, et sert la page quand même.
 */
function noterOuverture(fichier: string, quand: Date): void {
  mkdirSync(dirname(fichier), { recursive: true });
  appendFileSync(fichier, `${quand.toISOString()}\n`);
}

/** Le compte par jour (jour local, du plus ancien au plus récent) ; une ligne qui n'est pas une heure est comptée à part, jamais dans un jour. */
export function ouverturesParJour(texte: string): { jours: [Day, number][]; illisibles: number } {
  const jours = new Map<Day, number>();
  let illisibles = 0;
  for (const l of texte.split('\n')) {
    const s = l.trim();
    if (!s) continue;
    const ms = /^\d{4}-\d{2}-\d{2}T/.test(s) ? Date.parse(s) : NaN;
    if (Number.isNaN(ms)) { illisibles++; continue; }
    const j = toDay(new Date(ms));
    jours.set(j, (jours.get(j) ?? 0) + 1);
  }
  return { jours: [...jours.entries()].sort((a, b) => a[0].localeCompare(b[0])), illisibles };
}

/** Ce que `cadence salle --ouvertures` imprime : le fichier, puis une ligne par jour ; un fichier absent dit qu'aucune ouverture n'est notée. */
export function rapportOuvertures(fichier: string): string[] {
  let texte: string;
  try { texte = readFileSync(fichier, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [`ouvertures de la salle : aucune notée (${fichier} absent)`];
    throw e;
  }
  const { jours, illisibles } = ouverturesParJour(texte);
  const total = jours.reduce((n, [, k]) => n + k, 0);
  return [`ouvertures de la salle : ${total} (${fichier})`, ...jours.map(([j, n]) => `  ${j}  ${n}`),
    ...(illisibles > 0 ? [`  ${illisibles} ligne${illisibles > 1 ? 's' : ''} illisible${illisibles > 1 ? 's' : ''}, non comptée${illisibles > 1 ? 's' : ''}`] : [])];
}

/** Ce qui note les ouvertures d'une salle ; un échec d'écriture est dit une fois par suite d'échecs (redit après une écriture réussie). */
export function noteurOuvertures(o: { fichier: string; signaler: (message: string) => void } | undefined, maintenant: () => Date): () => void {
  let echouee = false;
  return () => {
    if (!o) return;
    try { noterOuverture(o.fichier, maintenant()); echouee = false; } catch (x) {
      if (!echouee) o.signaler(`cadence salle : ouverture non notée dans ${o.fichier} (${(x as Error).message}) ; la page reste servie`);
      echouee = true;
    }
  };
}
