// L1126 : le serveur de `cadence salle`. Il relit les machines locales et les sources toutes les 2 s, les machines distantes toutes les 10 s, et
// pousse la vue à la page (flux SSE) quand elle a changé ; la page n'anime que ce qui a changé. Il n'écoute que 127.0.0.1 et ne charge rien du
// réseau : la page, son script et ses polices (B612, OFL) viennent du paquet.
import { readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { PACKAGE_ROOT } from '../session-claude/snapshot.js';
import type { ConfigSalle, MachineConfig } from './salle-config.js';
import { etapesDesSources, filDeBord } from './salle-evenements.js';
import { runsLocaux } from './salle-local.js';
import { commits30, echelle } from './salle-projets.js';
import { lireMachineDistante, lireSources } from './salle-sources.js';
import type { Evenement, MachineSalle, VueSalle } from './salle-types.js';

const DOSSIER_PAGE = join(PACKAGE_ROOT, 'templates', 'salle');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
/** Les fichiers servis : rien d'autre ne sort du dossier de la page. */
const FICHIERS = new Set(['index.html', 'salle.css', 'salle.js', 'disposition.mjs', 'polices/B612-Regular.woff2', 'polices/B612-Bold.woff2',
  'polices/B612Mono-Regular.woff2', 'polices/B612Mono-Bold.woff2', 'polices/OFL.txt']);

interface EntreesSalle {
  config: ConfigSalle;
  /** Les dossiers dont on lit ../.cadence-run (le dépôt courant, le dossier des projets). */
  dossiers: string[];
  projets: string[];
  env: NodeJS.ProcessEnv;
  maintenant?: () => Date;
  /** cadence.yaml mal formé : la page entière le dit. */
  erreur?: string;
}

/** Ce qu'une machine de la salle reprend de sa config. */
const enTete = (m: MachineConfig) => ({ nom: m.nom, libelle: m.libelle, lire: m.lire, ...(m.creneaux ? { creneaux: m.creneaux } : {}) });

/** Une lecture de machine locale, rendue comme une machine de la salle. */
function machineLocale(m: MachineConfig, e: EntreesSalle, maintenant: Date): MachineSalle {
  const runs = runsLocaux({ dossiers: e.dossiers, machine: m.nom, maintenant, bloqueApresMin: e.config.bloqueApresMin, env: e.env });
  return { nom: m.nom, libelle: m.libelle, lire: 'local', ...(m.creneaux ? { creneaux: m.creneaux } : {}), lu: maintenant.toISOString(), runs };
}

/** La vue : les machines dans l'ordre de la config, leurs runs enrichis des étapes de source, le fil et l'échelle. */
function composerVue(machines: (MachineSalle | undefined)[], sources: Evenement[], o: { config: ConfigSalle; projets: string[];
  commits: Map<string, number | null>; maintenant: Date; erreur?: string }): VueSalle {
  const vues = o.config.machines.map((m, i): MachineSalle => {
    const lue = machines[i];
    if (!lue) return { nom: m.nom, libelle: m.libelle, lire: m.lire, ...(m.creneaux ? { creneaux: m.creneaux } : {}), runs: [], enLecture: true };
    return { ...lue, runs: etapesDesSources(lue.runs, sources) };
  });
  const runs = vues.flatMap((m) => m.runs);
  return {
    maintenant: o.maintenant.toISOString(), machines: vues, bloqueApresMin: o.config.bloqueApresMin,
    evenements: filDeBord(runs, sources, o.config.bloqueApresMin),
    projets: echelle(o.projets, o.commits, runs, o.maintenant), ...(o.erreur ? { erreur: o.erreur } : {}),
  };
}

/** La vue sans ses heures de lecture : relire sans rien de neuf ne pousse rien à la page. */
const sansHeure = (v: VueSalle) => JSON.stringify({ ...v, maintenant: '', machines: v.machines.map((m) => ({ ...m, lu: '' })) });

/** Le fichier demandé ; une adresse mal encodée (`/%E0`) n'en nomme aucun : null, rendu 404 (revue L1126 : decodeURIComponent levait et arrêtait le serveur). */
function cheminDe(url: string | undefined): string | null {
  try { return decodeURIComponent((url ?? '/').split('?')[0]!).replace(/^\/+/, '') || 'index.html'; } catch { return null; }
}

/** Le serveur : `ecouter()` rend l'adresse ; `fermer()` arrête lectures et connexions. */
export function serveurSalle(e: EntreesSalle) {
  const maintenant = e.maintenant ?? (() => new Date());
  const machines = new Map<string, MachineSalle>(), evsDistants = new Map<string, Evenement[]>();
  const commits = new Map<string, number | null>(), clients = new Set<ServerResponse>();
  let vue = composerVue(e.config.machines.map(() => undefined), [], { config: e.config, projets: e.projets, commits, maintenant: maintenant() });
  let envoyee = '', enCours = false, ferme = false;
  const minuteries: NodeJS.Timeout[] = [];

  const recomposer = () => {
    const t = maintenant();
    for (const m of e.config.machines) if (m.lire === 'local') machines.set(m.nom, machineLocale(m, e, t));
    const sources = [...lireSources(e.config.sources, t), ...[...evsDistants.values()].flat()];
    vue = composerVue(e.config.machines.map((m) => machines.get(m.nom)), sources, { config: e.config, projets: e.projets, commits, maintenant: t,
      ...(e.erreur ? { erreur: e.erreur } : {}) });
    const s = sansHeure(vue);
    if (s !== envoyee) { envoyee = s; const data = `data: ${JSON.stringify(vue)}\n\n`; for (const c of clients) c.write(data); }
  };
  const lireDistantes = async () => {
    if (enCours) return;
    enCours = true;
    await Promise.all(e.config.machines.filter((m) => m.lire !== 'local').map(async (m) => {
      const avant = machines.get(m.nom);
      try {
        const lu = await lireMachineDistante(m);
        evsDistants.set(m.nom, lu.evenements ?? []);
        machines.set(m.nom, { ...enTete(m), lu: lu.lu, runs: lu.runs });
      } catch (x) {
        machines.set(m.nom, { ...enTete(m), ...(avant?.lu ? { lu: avant.lu } : {}), runs: avant?.runs ?? [], erreur: (x as Error).message });
      }
    }));
    enCours = false;
    recomposer();
  };
  const lireCommits = async () => {
    const lus = await Promise.all(e.projets.map(async (d) => [d, await commits30(d)] as const));
    for (const [d, n] of lus) commits.set(d, n);
    recomposer();
  };

  const server: Server = createServer((req, res) => {
    const chemin = cheminDe(req.url);
    if (chemin === 'vue') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(vue)); return; }
    if (chemin === 'flux') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify(vue)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (chemin === null || !FICHIERS.has(chemin)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('introuvable'); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(chemin)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(readFileSync(join(DOSSIER_PAGE, chemin)));
  });

  return {
    ecouter: (port: number): Promise<string> => new Promise((ok, ko) => {
      server.once('error', ko);
      server.listen(port, '127.0.0.1', async () => {
        const a = server.address();
        // L1044 (porte du 10-12) : les commits sont lus avant de rendre l'adresse. Sinon la première vue disait commits30: null (« git
        // illisible ») le temps de la lecture, puis changeait d'elle-même : une page ouverte tout de suite recevait une poussée sans rien de neuf.
        await lireCommits();
        if (ferme) return ok(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : port}/`); // fermé pendant la lecture : aucune minuterie
        void lireDistantes();
        minuteries.push(setInterval(recomposer, 2_000), setInterval(() => void lireDistantes(), 10_000), setInterval(() => void lireCommits(), 300_000),
          setInterval(() => { for (const c of clients) c.write(': veille\n\n'); }, 15_000));
        ok(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : port}/`);
      });
    }),
    fermer: (): Promise<void> => new Promise((ok) => {
      ferme = true;
      minuteries.forEach(clearInterval);
      for (const c of clients) c.end();
      server.close(() => ok());
    }),
  };
}
