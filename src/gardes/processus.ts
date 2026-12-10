// L922/t4 (H1) : refuser d'arrêter un processus par son nom ou par son port. Toute session parallèle (run, sous-agent, lead) peut tuer ses voisines ou
// elle-même par `pkill -f motif`, `kill $(lsof -t -i:3000)` ou le kill d'un ancêtre. Joué après le rappel de `claude-hook attente`, qui ne refuse rien.
import { readFileSync } from 'node:fs';
import { commandWords, splitSegments } from '../hook/claude-hook.js';

/** Ce que le hook sait des processus : la chaîne de ses ancêtres (pid et groupe) et si un pid est un processus de Claude Code. */
export interface Processus { ancetres: () => { pid: number; pgid: number }[]; estClaude: (pid: number) => boolean }

/** Les champs ppid et pgrp de /proc/<pid>/stat (après la parenthèse fermante du nom), ou null hors Linux. */
function stat(pid: number): { ppid: number; pgid: number } | null {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return { ppid: Number(f[1]), pgid: Number(f[2]) };
  } catch {
    return null;
  }
}

/** Lecture de /proc : sans /proc (macOS), aucun ancêtre connu et aucun processus reconnu, seules les formes textuelles sont refusées. */
export const PROCESSUS_SYSTEME: Processus = {
  ancetres: () => {
    const chaine: { pid: number; pgid: number }[] = [];
    for (let pid = process.pid; pid > 1 && chaine.length < 64;) {
      const s = stat(pid);
      if (!s) break;
      chaine.push({ pid, pgid: s.pgid });
      pid = s.ppid;
    }
    return chaine;
  },
  estClaude: (pid) => {
    try {
      const argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      return argv.slice(0, 2).some((a) => /(?:^|\/)claude$/.test(a) || a.includes('@anthropic-ai/claude-code'));
    } catch {
      return false;
    }
  },
};

/** Le nom d'un mot sans son chemin. */
const nom = (mot: string): string => mot.replace(/^.*\//, '');

/** Les mots joués de chaque segment, les substitutions `$(…)` et `` `…` `` ouvertes en segments, `xargs` et ses options passés. */
function commandes(command: string): string[][] {
  return splitSegments(command.replace(/\$\(|<\(|`|\)/g, ';')).map((seg) => {
    const mots = commandWords(seg).filter(Boolean);
    if (nom(mots[0] ?? '') !== 'xargs') return mots;
    let i = 1;
    while (i < mots.length && mots[i]!.startsWith('-')) i++;
    return mots.slice(i);
  }).filter((m) => m.length > 0);
}

const OPTION_COURTE = (lettre: string) => new RegExp(`^-[A-Za-z]*${lettre}[A-Za-z]*$`);

/** Le kill de pids écrits en clair : les pids (positifs) et les groupes (`-123` après `--`, ou `-123` seul). */
function cibles(mots: string[]): { pids: number[]; groupes: number[] } {
  const pids: number[] = [];
  const groupes: number[] = [];
  let finOptions = false;
  for (const m of mots.slice(1)) {
    if (m === '--') finOptions = true;
    else if (/^\d+$/.test(m)) pids.push(Number(m));
    else if (/^-\d+$/.test(m) && (finOptions || pids.length || groupes.length)) groupes.push(Number(m.slice(1)));
  }
  return { pids, groupes };
}

/** La raison du refus d'un kill de pid ou de groupe qui vise la session elle-même ou Claude Code, sinon null. */
function killDeSoi(mots: string[], p: Processus): string | null {
  const { pids, groupes } = cibles(mots);
  if (!pids.length && !groupes.length) return null;
  const ancetres = p.ancetres();
  const pid = pids.find((x) => ancetres.some((a) => a.pid === x) || p.estClaude(x));
  if (pid !== undefined) return `« kill ${pid} » vise la session elle-même (un ancêtre de la commande, ou un processus de Claude Code)`;
  const groupe = groupes.find((g) => ancetres.some((a) => a.pgid === g));
  return groupe !== undefined ? `« kill -- -${groupe} » vise le groupe de processus de la session elle-même` : null;
}

/** La raison du refus d'un segment, sinon null. */
function refusSegment(mots: string[], p: Processus): string | null {
  const prog = nom(mots[0]!);
  if (prog === 'pkill' || prog === 'killall') return `« ${prog} » arrête des processus par leur nom : il touche aussi ceux des autres sessions`;
  if (prog === 'pgrep' && mots.slice(1).some((m) => OPTION_COURTE('f').test(m) || m === '--full')) {
    return '« pgrep -f » cherche un motif dans toute la ligne de commande : il trouve aussi les autres sessions (et sa propre commande)';
  }
  if (prog === 'fuser' && mots.slice(1).some((m) => OPTION_COURTE('k').test(m) || m === '--kill')) return '« fuser -k » arrête tout ce qui tient un port ou un fichier';
  return prog === 'kill' ? killDeSoi(mots, p) : null;
}

/** Un kill dont le pid sort d'une lecture de port (ss, lsof, fuser, netstat) dans la même commande. */
function killParPort(segs: string[][]): boolean {
  const progs = segs.map((m) => nom(m[0]!));
  return progs.includes('kill') && progs.some((x) => ['ss', 'lsof', 'fuser', 'netstat'].includes(x));
}

const CONSIGNE = 'Arrêter un processus que tu as lancé : le lancer dans son propre groupe (« set -m; <commande> > <journal> 2>&1 & echo $! ») '
  + 'et l\'arrêter d\'un seul « kill -- -<numéro> ». Jamais par son nom ni par son port.';

/** Le refus d'une commande Bash qui arrête un processus par son nom, son port ou qui vise la session elle-même ; null pour une commande permise. */
export function refusProcessus(command: string, p: Processus = PROCESSUS_SYSTEME): string | null {
  const segs = commandes(command);
  for (const mots of segs) {
    const r = refusSegment(mots, p);
    if (r) return `refusé : ${r}. ${CONSIGNE}`;
  }
  return killParPort(segs) ? `refusé : un kill dont le pid sort d'une lecture de port (ss, lsof, fuser, netstat) arrête ce qui tient le port, peut-être une autre session. ${CONSIGNE}` : null;
}
