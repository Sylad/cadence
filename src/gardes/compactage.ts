// L922/t5 (H6) : la consigne de compactage. Avant que Claude Code résume une session longue (PreCompact), le hook lui donne la liste à garder mot
// pour mot et l'état relevé à l'instant : les runs non finis des projets du dossier et les demandes ouvertes du registre. Une session de lead
// compactée sans elle oublie un run en attente ou une question posée à l'humain.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gitRoot } from '../git.js';
import { hhmm } from '../lead/arret.js';
import { findLeadDir, findProjects, isProject } from '../lead/lead.js';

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

/** Les runs non finis des dépôts `roots`, lus dans le dossier `.cadence-run` voisin de chacun (là où cadence run les écrit). */
function runsNonFinis(roots: string[]): string[] {
  const voulus = new Set(roots);
  const dossiers = [...new Set(roots.map((r) => join(dirname(r), '.cadence-run')))].filter((d) => existsSync(d));
  return dossiers.flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
    try {
      const e = JSON.parse(readFileSync(join(d, f), 'utf8')) as EtatRun;
      if (!e.repo || !voulus.has(e.repo) || !e.etat || FINIS.has(e.etat) || e.clos) return [];
      return [`- run ${basename(e.repo)} ${e.id ?? f}${e.lot ? ` (${e.lot})` : ''} : ${e.etat} — ${court(e.demande ?? '', 80)}`];
    } catch {
      return [];
    }
  }));
}

/** Les demandes à l'état « ouverte » du registre (`.cadence/demandes/D-n.json`) de chaque dossier de `dirs`. */
function demandesOuvertes(dirs: string[]): string[] {
  return [...new Set(dirs)].flatMap((dir) => {
    const reg = join(dir, '.cadence', 'demandes');
    if (!existsSync(reg)) return [];
    return readdirSync(reg).filter((f) => /^D-\d+\.json$/.test(f)).sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5))).flatMap((f) => {
      try {
        const e = JSON.parse(readFileSync(join(reg, f), 'utf8')) as { id?: string; etat?: string; texte?: string };
        return e.etat === 'ouverte' ? [`- demande ${basename(dir)} ${e.id ?? f.slice(0, -5)} : ${court(e.texte ?? '', 100)}`] : [];
      } catch {
        return [];
      }
    });
  });
}

/** Le texte que le hook PreCompact donne au compactage : la consigne fixe, puis les runs non finis et les demandes ouvertes du dossier du lead vu depuis `cwd`. */
export function consigneCompactage(cwd: string, now: Date): string {
  const lead = findLeadDir(cwd);
  let projets: string[];
  try {
    projets = findProjects(lead, 1);
  } catch {
    projets = [];
  }
  const ici = gitRoot(cwd);
  const roots = [...new Set([...projets.map((p) => gitRoot(p) ?? p), ...(ici ? [ici] : []), ...(isProject(lead) ? [gitRoot(lead) ?? lead] : [])])];
  const runs = runsNonFinis(roots);
  const demandes = demandesOuvertes([lead, ...roots]);
  return [
    ...CONSIGNE_COMPACTAGE,
    `État relevé à ${hhmm(now.getHours() * 60 + now.getMinutes())} :`,
    ...(runs.length ? runs : ['- aucun run non fini']),
    ...(demandes.length ? demandes : ['- aucune demande ouverte']),
  ].join('\n');
}
