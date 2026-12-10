// L1126 : ce que la salle lit hors des états locaux. Une machine distante se lit par ssh (`cadence salle --etat` lancé sur elle), par un fichier
// qu'elle écrit, ou par une commande ; une source en plus est un journal au format documenté (docs/salle.md) : une ligne = heure, type, machine,
// lot, texte, séparés par des tabulations. Rien n'est propre à une machine ou à un outil : le moteur d'un dossier n'est qu'une source parmi d'autres.
import { execFile } from 'node:child_process';
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { MachineConfig, SourceConfig } from './salle-config.js';
import type { EtatMachine, Evenement, RunSalle } from './salle-types.js';

const DELAI_MS = 30_000;
/** On ne lit que la fin d'un journal : 1 Mo suffit à une journée de lignes. */
const FIN_JOURNAL = 1024 * 1024;
const JOUR_MS = 24 * 3600_000;

/** Une valeur passée au shell distant entre apostrophes. */
const cite = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function lancer(cmd: string, args: string[]): Promise<string> {
  return new Promise((ok, ko) => {
    execFile(cmd, args, { timeout: DELAI_MS, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) ko(new Error((stderr || err.message).trim().split('\n').at(-1) || err.message));
      else ok(stdout);
    });
  });
}

/** La sortie de `cadence salle --etat` d'une machine, validée ; ses runs prennent le nom que la config donne à la machine. */
function lireEtatMachine(texte: string, machine: string): EtatMachine {
  let x: unknown;
  try { x = JSON.parse(texte); } catch { throw new Error('réponse illisible (JSON attendu : la sortie de cadence salle --etat)'); }
  const e = x as Partial<EtatMachine> | null;
  if (!e || !Array.isArray(e.runs) || typeof e.lu !== 'string') throw new Error('réponse sans « lu » ni « runs » (la sortie de cadence salle --etat attendue)');
  const runs = e.runs.filter((r): r is RunSalle => !!r && typeof r.id === 'string' && Array.isArray(r.etapes)).map((r) => ({ ...r, machine }));
  return { lu: e.lu, runs, evenements: (e.evenements ?? []).map((v) => ({ ...v, machine })) };
}

/** Lit une machine qui n'est pas la locale. */
export async function lireMachineDistante(m: MachineConfig): Promise<EtatMachine> {
  if (m.lire === 'fichier') return lireEtatMachine(await readFile(m.fichier!, 'utf8'), m.nom);
  if (m.lire === 'commande') return lireEtatMachine(await lancer('sh', ['-c', m.commande!]), m.nom);
  const distante = `${m.dossier ? `cd ${cite(m.dossier)} && ` : ''}cadence salle --etat`;
  return lireEtatMachine(await lancer('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', m.hote!, distante]), m.nom);
}

/** « 14:27 » ou « 14:27:41 » : aujourd'hui à cette heure locale ; sinon une date ISO. */
function heureDe(champ: string, maintenant: Date): string | null {
  const hm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(champ);
  if (hm) {
    const d = new Date(maintenant);
    d.setHours(Number(hm[1]), Number(hm[2]), Number(hm[3] ?? 0), 0);
    return d.toISOString();
  }
  const t = Date.parse(champ);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const vide = (s: string | undefined) => (!s || s === '-' ? '' : s.trim());

/** Les lignes d'un journal au format documenté ; une ligne mal formée (moins de cinq champs, heure illisible) est sautée. */
export function lireJournal(texte: string, o: { machine?: string; maintenant: Date }): Evenement[] {
  const evs: Evenement[] = [];
  for (const ligne of texte.split('\n')) {
    if (!ligne.trim() || ligne.startsWith('#')) continue;
    const [h, type, machine, lot, ...reste] = ligne.split('\t');
    const heure = h ? heureDe(h.trim(), o.maintenant) : null;
    if (!heure || !vide(type) || reste.length === 0) continue;
    evs.push({ heure, type: vide(type).toLowerCase(), machine: vide(machine) || o.machine || '', lot: vide(lot), texte: reste.join('\t').trim() });
  }
  return evs;
}

/** La fin d'un fichier (au plus FIN_JOURNAL octets), sans sa première ligne coupée. */
function finDe(fichier: string): string {
  const taille = statSync(fichier).size, debut = Math.max(0, taille - FIN_JOURNAL), buf = Buffer.alloc(taille - debut);
  const fd = openSync(fichier, 'r');
  try { readSync(fd, buf, 0, buf.length, debut); } finally { closeSync(fd); }
  const t = buf.toString('utf8');
  return debut > 0 ? t.slice(t.indexOf('\n') + 1) : t;
}

/** Les événements des sources déclarées des dernières 24 h ; une source illisible le dit par un événement « source ». */
export function lireSources(sources: SourceConfig[], maintenant: Date): Evenement[] {
  const evs: Evenement[] = [];
  for (const s of sources) {
    try {
      evs.push(...lireJournal(finDe(s.fichier), { ...(s.machine ? { machine: s.machine } : {}), maintenant }));
    } catch (e) {
      evs.push({ heure: maintenant.toISOString(), type: 'source', machine: s.machine ?? '', lot: '', texte: `${s.fichier} illisible : ${(e as Error).message}` });
    }
  }
  return evs.filter((e) => maintenant.getTime() - Date.parse(e.heure) <= JOUR_MS);
}
