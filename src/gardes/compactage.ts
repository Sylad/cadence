// L922/t5 (H6) : la consigne de compactage. Avant que Claude Code résume une session longue (PreCompact), le hook lui donne la liste à garder mot
// pour mot et l'état relevé à l'instant : les runs non finis des projets du dossier et les demandes ouvertes du registre. Une session de lead
// compactée sans elle oublie un run en attente ou une question posée à l'humain.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { gitRoot } from '../git.js';
import { hhmm } from '../lead/arret.js';
import { findLeadDir, findProjects, isProject, readDepth } from '../lead/lead.js';
import { isOpenDemande, readRegistre } from '../plan/demandes-registre.js';

/** Ce que le résumé garde mot pour mot, quel que soit l'état relevé. */
const CONSIGNE_COMPACTAGE = [
  'Consigne de compactage (cadence) : garder mot pour mot dans le résumé :',
  '- chaque travail lancé en fond (id de run ou de tâche, commande, journal) et ce qu\'on en attend ;',
  '- chaque question posée à l\'humain qui n\'a pas encore de réponse, et chaque décision qu\'il a prise ;',
  '- chaque lot en attente d\'un geste (revue, livraison, réponse à un run) ;',
  '- chaque demande de l\'humain touchée pendant la session (D-n), avec son état.',
];

/** Les runs que `cadence run` a finis : intégrés, finis sans intégration (L1123). Un run clos (--clore) est fini aussi. */
const FINIS = new Set(['integre', 'fini-sans-integration']);
const court = (t: string, n: number) => { const l = t.split('\n')[0]!; return l.length > n ? `${l.slice(0, n - 1)}…` : l; };

interface EtatRun { id?: string; repo?: string; etat?: string; lot?: string; demande?: string; clos?: unknown }

/** Le nom d'un dépôt ou d'un projet dans la ligne d'état : son chemin sous le dossier du lead (`groupe/app` à la profondeur 2, comme le tour : deux
 * `app` de groupes différents ne se confondent pas, L1203), son nom seul hors du dossier ou pour le dossier lui-même. */
function nomSous(lead: string, dir: string): string {
  const r = relative(lead, dir);
  return !r || r.startsWith('..') || r.startsWith(sep) ? basename(dir) : r.split(sep).join('/');
}

/** Les runs non finis des dépôts `roots`, lus dans le dossier `.cadence-run` voisin de chacun (là où cadence run les écrit). */
function runsNonFinis(roots: string[], nom: (dir: string) => string): string[] {
  const voulus = new Set(roots);
  const dossiers = [...new Set(roots.map((r) => join(dirname(r), '.cadence-run')))].filter((d) => existsSync(d));
  return dossiers.flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
    try {
      const e = JSON.parse(readFileSync(join(d, f), 'utf8')) as EtatRun;
      if (!e.repo || !voulus.has(e.repo) || !e.etat || FINIS.has(e.etat) || e.clos) return [];
      return [`- run ${nom(e.repo)} ${e.id ?? f}${e.lot ? ` (${e.lot})` : ''} : ${e.etat} — ${court(e.demande ?? '', 80)}`];
    } catch {
      return [];
    }
  }));
}

/** Les demandes ouvertes du registre (`.cadence/demandes/D-n.json`) de chaque dossier de `dirs` (lecture commune : plan/demandes-registre.ts). */
function demandesOuvertes(dirs: string[], nom: (dir: string) => string): string[] {
  return [...new Set(dirs)].flatMap((dir) => readRegistre(dir).files.flatMap((f) =>
    f.entry && isOpenDemande(f.entry.etat) ? [`- demande ${nom(dir)} ${f.entry.id ?? f.id} : ${court(f.entry.texte ?? '', 100)}`] : []));
}

/** Le texte que le hook PreCompact donne au compactage : la consigne fixe, puis les runs non finis et les demandes ouvertes du dossier du lead vu depuis `cwd`. */
export function consigneCompactage(cwd: string, now: Date): string {
  const lead = findLeadDir(cwd);
  let projets: string[];
  // L1203 (issue #82) : la profondeur `depth:` du dossier, comme `lead tour` (un niveau si elle est illisible) ; à 1, les projets d'un groupe manquaient
  let profondeur = 1;
  try {
    profondeur = readDepth(lead);
  } catch {
    profondeur = 1;
  }
  try {
    projets = findProjects(lead, profondeur);
  } catch {
    projets = [];
  }
  const ici = gitRoot(cwd);
  const roots = [...new Set([...projets.map((p) => gitRoot(p) ?? p), ...(ici ? [ici] : []), ...(isProject(lead) ? [gitRoot(lead) ?? lead] : [])])];
  const nom = (dir: string) => nomSous(lead, dir);
  const runs = runsNonFinis(roots, nom);
  const demandes = demandesOuvertes([lead, ...roots], nom);
  return [
    ...CONSIGNE_COMPACTAGE,
    `État relevé à ${hhmm(now.getHours() * 60 + now.getMinutes())} :`,
    ...(runs.length ? runs : ['- aucun run non fini']),
    ...(demandes.length ? demandes : ['- aucune demande ouverte']),
  ].join('\n');
}
