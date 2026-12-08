// L900 : ce qu'un banc laisse vivre sous runs/ (vécu du 26-11 : 5 serveurs de dev de bras, dans des clones effacés, des heures après leur étape).
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Io } from '../io.js';

/** Les processus vivants dont le dossier courant est sous `dossier` (lu dans /proc, clone effacé compris), hors du processus courant ; null sans /proc. */
export function processusSous(dossier: string, proc = '/proc'): { pid: number; commande: string }[] | null {
  let pids: string[];
  try { pids = readdirSync(proc).filter((d) => /^\d+$/.test(d) && Number(d) !== process.pid); } catch { return null; }
  const base = resolve(dossier), vus: { pid: number; commande: string }[] = [];
  for (const d of pids) {
    let cwd: string, commande = '';
    try { cwd = readlinkSync(`${proc}/${d}/cwd`).replace(/ \(deleted\)$/, ''); } catch { continue; } // zombie, autre utilisateur, ou fini
    if (cwd !== base && !cwd.startsWith(`${base}/`)) continue;
    try { commande = readFileSync(`${proc}/${d}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ').slice(0, 120); } catch { /* fini entre-temps */ }
    vus.push({ pid: Number(d), commande });
  }
  return vus;
}

/** Chaque bras arrête ses processus à la fin de son étape (lancerBras) ; la fin du banc complet nomme ce qui vivrait encore sous runs/, sans le tuer :
 * un autre banc peut jouer sous la même racine. Rien n'est dit quand rien ne reste. */
export function direRestes(racine: string, io: Io): void {
  const l = processusSous(join(racine, 'runs'));
  if (!l?.length) return;
  const noms = l.map((p) => `${p.pid} (${p.commande})`).join(', ');
  io.out(`⚠ banc complet fini, ${l.length} processus encore vivant(s) sous ${join(racine, 'runs')} : ${noms} — kill ${l.map((p) => p.pid).join(' ')} s'ils ne sont pas d'un autre banc`);
}
