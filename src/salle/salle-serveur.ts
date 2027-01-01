// L1126 : le serveur de `cadence salle`. Il relit les machines locales et les sources toutes les 2 s, les machines distantes toutes les 10 s, et
// pousse la vue à la page (flux SSE) quand elle a changé ; la page n'anime que ce qui a changé. Il n'écoute que 127.0.0.1 et ne charge rien du
// réseau : la page, son script et ses polices (B612, OFL) viennent du paquet.
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { basename, extname, join } from 'node:path';
import type { Day } from '../dates.js';
import { PACKAGE_ROOT } from '../session-claude/snapshot.js';
import { suiviDesChiffres, type EntreesChiffres } from './salle-chiffres.js';
import { complementSansHeure, suiviDuComplement } from './salle-complement.js';
import type { ConfigSalle, MachineConfig } from './salle-config.js';
import {
  auxNomsConnus, cleRun, compteursDuJour, estIntegration, etapesDesSources, filDeBord, ligneBrute, livraisonConnue, parTableau, prelectureConnue, projetConnu, recentesDe,
} from './salle-evenements.js';
import { aLInstant, enRetard, suivreLu, type SuiviLu } from './salle-fige.js';
import { suiviDuJour, type EntreesJour } from './salle-jour.js';
import { lireLocale, memoireLocale, type MemoireLocale } from './salle-local.js';
import { ARRETE_MS } from './salle-lots.js';
import { suiviDesLignesDuJour } from './salle-memo.js';
import { noteurOuvertures } from './salle-ouvertures.js';
import { suiviDuParcours, type EntreesParcours } from './salle-parcours.js';
import { fourneesDe } from './salle-runs.js';
import { commits30, echelle, journalDeLivraisons, worktreesDesProjets } from './salle-projets.js';
import { placesDe, suiviDesPlaces, type PlacesDuMoteur } from './salle-places.js';
import { heurePanne, lireEntieres, lireMachineDistante, sansFutur, type Pannes, type SourcesLues } from './salle-sources.js';
import { lecteurDePlans, runsTranches, type LotsDuPlan } from './salle-tranche.js';
import type { EtatMachine, Evenement, HistoireLot, MachineSalle, PasseRun, RunSalle, VueSalle } from './salle-types.js';

const DOSSIER_PAGE = join(PACKAGE_ROOT, 'templates', 'salle');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
/** L1349 : la page neuve, servie sous /neuve/ à côté de l'ancienne jusqu'à L1349b ; ses adresses /vue et /flux restent à la racine. */
const PAGE_NEUVE = ['index.html', 'salle.css', 'ajouts.css', 'salle.js', 'accorder.mjs', 'bulle.mjs', 'cartes.mjs', 'detail.mjs', 'eau.mjs', 'flux.mjs',
  'rangees.mjs', 'textes.mjs', 'zones.mjs'].map((f) => `neuve/${f}`);
/** Les fichiers servis : rien d'autre ne sort du dossier de la page. */
const FICHIERS = new Set([...PAGE_NEUVE, 'index.html', 'salle.css', 'salle.js', 'disposition.mjs', 'bord.mjs',
  'polices/B612-Regular.woff2', 'polices/B612-Bold.woff2', 'polices/B612Mono-Regular.woff2', 'polices/B612Mono-Bold.woff2', 'polices/OFL.txt',
  'polices/Staatliches.woff2', 'polices/OFL-Staatliches.txt', 'polices/HankenGrotesk.woff2', 'polices/OFL-HankenGrotesk.txt']);
/** Les adresses d'une page : un chargement compte comme une ouverture. */
const PAGES = new Set(['index.html', 'neuve/index.html']);

interface EntreesSalle {
  config: ConfigSalle;
  /** Les dossiers dont on lit ../.cadence-run (le dépôt courant, le dossier des projets). */
  dossiers: string[];
  projets: string[];
  /** La liste des projets, relue pendant que la salle tourne (revue du 11-12 18 h 07, mineur 3) ; absente : celle du démarrage reste. */
  lireProjets?: () => string[];
  env: NodeJS.ProcessEnv;
  maintenant?: () => Date;
  /** cadence.yaml mal formé : la page entière le dit. */
  erreur?: string;
  /** Pour les tests : la lecture d'une machine distante et le compte des commits d'un projet. */
  lireDistante?: (m: MachineConfig) => Promise<EtatMachine>;
  compterCommits?: (dir: string) => Promise<number | null>;
  /** L1232 : les lots du plan d'un projet (par défaut son plan, relu quand il change : salle-tranche.ts) ; null quand il ne se lit pas. */
  lirePlan?: (dir: string) => LotsDuPlan | null;
  /** L1297 : les places du moteur (cadence.yaml), relues avec la liste des projets ; absent : le `creneaux` de chaque machine. */
  lirePlaces?: () => PlacesDuMoteur;
  /** L1186 : le dossier lead dont l'en-tête compte les lots du jour (le même compte que `cadence lead jour`) ; absent : pas de ligne. */
  dossierJour?: string;
  /** L1347 : ce que lit le compteur du jour, pour ne le relancer que s'il a changé (salle-jour.ts) ; absent : relu toutes les 30 s. */
  tracesDuJour?: (projets: readonly string[], lirePlan: (dir: string) => LotsDuPlan | null) => readonly unknown[];
  /** La ligne du compteur de `jour` ; par défaut `cadence lead jour --json` dans un processus à part (salle-jour.ts). Les tests la donnent. */
  lireJour?: (dossier: string, jour: Day, signal: AbortSignal) => Promise<string>;
  /** L1298 : la sortie de la commande de `salle.complement` ; par défaut la commande est lancée (salle-complement.ts). Les tests la donnent. */
  lireComplement?: (commande: string, signal: AbortSignal) => Promise<string>;
  /** L1186 : le journal des ouvertures de la page ; absent : rien n'est noté. `signaler` dit un échec d'écriture, une fois par suite d'échecs. */
  ouvertures?: { fichier: string; signaler: (message: string) => void };
}

/** L1347 : les lignes (ou les runs passés) d'une machine relue, dans le tableau d'avant quand rien n'y a changé : ce qui en est tiré reste gardé. */
const memesLignes = <T>(avant: T[] | undefined, lues: T[]): T[] => (avant && JSON.stringify(avant) === JSON.stringify(lues) ? avant : lues);

/** Ce qu'une machine de la salle reprend de sa config. */
const enTete = (m: MachineConfig) => ({ nom: m.nom, libelle: m.libelle, lire: m.lire, ...(m.creneaux ? { creneaux: m.creneaux } : {}) });
/**
 * Une machine dont la lecture vient d'échouer : la dernière lecture réussie reste à l'écran, avec l'erreur et son heure. Spec v3, R2 : « non lue
 * depuis 09:00 », l'heure du premier échec de la suite en cours (une lecture réussie la remet à zéro).
 */
function enPanne(tete: ReturnType<typeof enTete>, avant: MachineSalle | undefined, erreur: string, maintenant: Date): MachineSalle {
  const depuis = (avant?.erreur && avant.erreurDepuis) || maintenant.toISOString();
  return { ...tete, ...(avant?.lu ? { lu: avant.lu } : {}), runs: avant?.runs ?? [], erreur, erreurDepuis: depuis };
}

/**
 * Une lecture de machine locale, rendue comme une machine de la salle. L1126/t9 (revue de t8, second avis) : un dossier d'états illisible n'est pas
 * « aucun run, lu à l'instant » — la machine est non lue, comme une machine distante dont la lecture échoue (`avant` : sa dernière lecture reste).
 */
function machineLocale(m: MachineConfig, e: EntreesSalle, maintenant: Date, memoire: MemoireLocale, avant: MachineSalle | undefined): MachineSalle {
  try {
    const { runs } = lireLocale({ dossiers: e.dossiers, machine: m.nom, maintenant, bloqueApresMin: e.config.bloqueApresMin, env: e.env, memoire });
    return { ...enTete(m), lire: 'local', lu: maintenant.toISOString(), runs };
  } catch (x) {
    return enPanne(enTete(m), avant, (x as Error).message, maintenant);
  }
}

/** La dernière heure que l'état d'un run note lui-même : sa fin, sa question, l'entrée dans ses étapes. */
const noteLe = (r: RunSalle): number => Math.max(...[r.debut, r.fin, r.posee, ...r.etapes.map((e) => e.debut)].flatMap((x) => (x ? [Date.parse(x)] : [])));
/**
 * L1297 : `r`, arrêté, est la copie en retard de `x`, le même run lu ailleurs. Les heures notées dans l'état départagent dès que `x` en note une
 * qui clôt la question (arrêté lui aussi, ou fini : sa fin) — une copie peut porter un fichier plus neuf que le vrai état (revue : fini à midi
 * sur A, la copie de B en question depuis 9 h, fichier de 13 h). Seul un run en vol, qui ne note pas l'heure de sa reprise, l'emporte par son
 * dernier signe de vie.
 */
const arretee = (r: RunSalle) => r.statut === 'attend' || r.statut === 'bloque';
const depassee = (r: RunSalle, x: RunSalle): boolean => arretee(r) && (x.statut === 'vol' ? r.dernier < x.dernier : noteLe(r) < noteLe(x));

/**
 * L1347 : les lignes d'intégration qui rangent un run arrêté, aussi longtemps qu'il reste dans la salle (72 h) : sur 24 h, un lot intégré
 * redevenait « bloqué » le lendemain.
 */
const integrations = recentesDe(ARRETE_MS, estIntegration);
const integrationsRecentes = (lignes: readonly (readonly Evenement[])[], maintenant: Date): Evenement[] =>
  lignes.flatMap((evs) => integrations(evs, maintenant));

/** Les sources qui ont écrit une ligne. */
const nomsDeSource = parTableau((evs) => [...new Set(evs.flatMap((e) => (e.source && !e.panne ? [e.source] : [])))]);

/** La vue : les machines dans l'ordre de la config, leurs runs enrichis des étapes de source, le fil et l'échelle. */
function composerVue(machines: (MachineSalle | undefined)[], sources: Evenement[], o: { config: ConfigSalle; projets: string[];
  commits: Map<string, number | null>; maintenant: Date; erreur?: string; sourcesDistantes?: string[]; livraisons?: boolean;
  worktrees?: ReadonlyMap<string, string>; lirePlan?: (dir: string) => LotsDuPlan | null; places?: PlacesDuMoteur;
  integrations?: readonly Evenement[] }): VueSalle {
  // spec v3, R1 : le projet d'une ligne ou d'un run est son dépôt, jamais le dossier de travail (« cadence-L1126_t1 ») : un worktree d'un projet
  // du dossier mène à ce projet ; revue de L1126/t3 (majeur 1) : jamais par préfixe. Revue de L1126/t4 (majeur 2) : un worktree retiré mène encore
  // à son projet par son nom, quand il nomme un projet du dossier suivi du lot (projetConnu) — pour les lignes comme pour les runs (une machine
  // distante d'une version plus ancienne rend « atlas-web-Q4_admin-6-lead »).
  const connus = o.projets.map((d) => basename(d));
  // `sources` (suiviDesLignesDuJour) : un journal partagé, lu ici et par d'autres machines, chaque ligne une fois (revue du 10-12 23 h 45).
  // L1126/t9 (revue de t8, majeur 1) : le fil,
  // les compteurs et les étapes ne prennent que les 24 dernières heures (docs/salle.md), à l'horloge de CETTE lecture — les lignes d'une machine
  // distante restent en mémoire quand sa lecture échoue ou que son instantané est figé, elles vieillissent ici. Une panne de source reste tant qu'elle dure.
  const auProjet = auxNomsConnus(connus, o.worktrees);
  const leProjet = (r: RunSalle): RunSalle => {
    const p = projetConnu(r.projet, connus, o.worktrees, r.lot);
    return p === r.projet ? r : { ...r, projet: p };
  };
  // L1126/t8 (décision de Sylvain, 11-12) : les runs d'une machine viennent UNIQUEMENT de son état (`cadence salle --etat`, local ou distant, qui
  // lit ce que lit `cadence run --liste`). Le journal du moteur, comme toute source, ne sert qu'au fil de bord, aux compteurs du jour et aux étapes
  // déclarées : il ne crée, ne retire, ne bloque, ne remplace et ne met en attente aucun run. Une machine qu'on ne lit pas garde sa dernière
  // lecture telle quelle (la page la dessine en contour, « lue à HH:MM ») ou n'a aucun run (« runs inconnus : machine non lue »).
  const lues = o.config.machines.map((m, i): MachineSalle => {
    const lue = machines[i] ?? { ...enTete(m), runs: [], enLecture: true };
    const creneaux = placesDe(m, o.places ?? {}); // L1297 : les places du moteur passent avant le creneaux de la clé salle:
    return { ...lue, ...(creneaux === undefined ? {} : { creneaux }), runs: lue.runs.map(leProjet) };
  });
  // L1297 : un même run lu sur deux machines (dossier d'états copié) : la copie en retard dit encore « question » ou « bloqué » d'un run reparti ailleurs
  const copies = lues.flatMap((m) => m.runs);
  for (const m of lues) m.runs = m.runs.filter((r) => !copies.some((x) => cleRun(x) === cleRun(r) && depassee(r, x)));
  // revue L1126/t1 (majeur 2) : les étapes de source sont réparties sur les runs de toutes les machines à la fois — une ligne sans machine va à
  // un seul run de son lot, pas à un run par machine
  // L1232 : un run arrêté bloqué dont le lot a été tranché par le lead depuis (plan de son projet) porte la décision, il n'est plus « bloqué »
  const tous = lues.flatMap((m) => m.runs);
  // L1329 : ou dont le lot est intégré, dit par le plan ou par une ligne INTÉGRÉ d'une source : elle ne fait que ranger le run (`tranche`)
  const runs = etapesDesSources(runsTranches(tous, o.projets, o.lirePlan ?? (() => null), o.maintenant, (o.integrations ?? []).map(auProjet)), sources);
  let i = 0;
  const vues = lues.map((m): MachineSalle => ({ ...m, runs: m.runs.map(() => runs[i++]!) }));
  return {
    maintenant: o.maintenant.toISOString(), machines: vues, bloqueApresMin: o.config.bloqueApresMin,
    evenements: filDeBord(runs, sources, o.config.bloqueApresMin),
    projets: echelle(o.projets, o.commits, runs, o.maintenant), ...(o.erreur ? { erreur: o.erreur } : {}),
    // spec v3 : « En prod » dès qu'une ligne LIVRÉ est connue ou que le journal de cadence deliver d'un projet existe
    compteurs: compteursDuJour(runs, sources, o.maintenant), prod: !!o.livraisons || livraisonConnue(runs, sources),
    // les sources déclarées ici, celles des machines distantes (revue du 10-12 23 h 42), celles qui ont écrit une ligne, et la pré-lecture
    // quand une ligne nomme son fichier (spec v3, case « IA locale »)
    sources: [...new Set([...o.config.sources.map((s) => s.nom ?? 'moteur'), ...(o.sourcesDistantes ?? []),
      ...nomsDeSource(sources), ...(prelectureConnue(sources) ? ['pré-lecture'] : [])])],
  };
}

/**
 * La vue sans ses heures de lecture : relire sans rien de neuf ne pousse rien à la page. L'heure de lecture d'une machine en panne reste : la page
 * la montre (« dernière lecture 14:27:41 »).
 */
export const sansHeure = (v: VueSalle) => JSON.stringify({ ...v, maintenant: '', machines: v.machines.map((m) => ({ ...m, lu: m.erreur ? m.lu : '' })),
  // L1186 : l'heure de lecture du compteur du jour non plus, sauf quand sa lecture échoue (la page dit alors « lu à HH:MM »)
  jour: v.jour && !v.jour.echec ? { ...v.jour, lu: '' } : v.jour,
  complement: complementSansHeure(v.complement), // L1298 : ni celle du complément, d'où vient celle de la file (L1347)
  ...(v.afaire ? { afaire: { ...v.afaire, lue: '' } } : {}) });

/**
 * Les pannes de source que rendent les machines distantes, que leur salle date à chacune de ses lectures, sont datées ici de leur apparition
 * (clé : la machine et le message, jamais celle d'une source locale) ; une panne finie est oubliée : revenue plus tard, elle est neuve.
 */
function pannesDesDistantes(evsDistants: ReadonlyMap<string, Evenement[]>, pannes: Pannes, maintenant: Date): Evenement[] {
  const vues = new Set<string>();
  const evs = [...evsDistants].flatMap(([machine, liste]) => liste.filter((ev) => ev.panne).map((ev) => {
    const cle = `distant ${machine} ${ev.texte}`;
    vues.add(cle);
    return { ...ev, heure: heurePanne(pannes, cle, ev.texte, maintenant) };
  }));
  for (const k of pannes.keys()) if (!vues.has(k)) pannes.delete(k);
  return evs;
}

/**
 * Ce que les sources d'ici et d'ailleurs ont écrit, gardé d'une lecture à l'autre : `sources`, les lignes du fil et des compteurs (24 h) ; `lignes`,
 * toutes celles de chaque lecture, avec les dernières lues des sources qui ne se lisent plus : elles placent encore les lots.
 */
function suiviDesSources(declarees: ConfigSalle['sources']) {
  const pannes: Pannes = new Map(), pannesDistantes: Pannes = new Map(), sourcesLues: SourcesLues = new Map(), duJour = suiviDesLignesDuJour();
  return (evsDistants: ReadonlyMap<string, Evenement[]>, noms: { connus: readonly string[]; worktrees: ReadonlyMap<string, string> }, maintenant: Date) => {
    const lues = lireEntieres(declarees, maintenant, pannes, sourcesLues);
    const lignes = [...lues.lectures.map((l) => l.evs), ...[...evsDistants.values()].map((evs) => sansFutur(evs, maintenant))];
    const sources = duJour({ ...noms, lignes, maintenant, pannes: [...lues.pannes, ...pannesDesDistantes(evsDistants, pannesDistantes, maintenant)] });
    return { lectures: lues.lectures, illisibles: lues.pannes.length, sources, lignes: [...lignes, ...lues.gardees] };
  };
}

/** Le fichier demandé ; une adresse mal encodée (`/%E0`) n'en nomme aucun : null, rendu 404 (revue L1126 : decodeURIComponent levait et arrêtait le serveur). */
function cheminDe(url: string | undefined): string | null {
  try { return decodeURIComponent((url ?? '/').split('?')[0]!).replace(/^\/+/, '').replace(/^(neuve\/)?$/, '$1index.html'); } catch { return null; }
}

/**
 * Revue du 11-12 18 h 07 (mineur 6) : la salle ne répond qu'à une adresse qui la nomme, elle — `127.0.0.1:<port>` ou `localhost:<port>` (le port
 * peut manquer quand c'est 80). Une page web dont le nom de domaine est redirigé vers 127.0.0.1 (rebinding DNS) envoie son propre nom dans
 * `Host` : elle est refusée (403) et ne lit ni /vue ni /flux.
 */
export function hoteLocal(host: string | undefined, port: number | undefined): boolean {
  const m = /^(127\.0\.0\.1|localhost)(?::(\d+))?$/i.exec(host ?? '');
  return !!m && Number(m[2] ?? 80) === port;
}

/** L1382 (P15) : ce que la salle sait d'un lot ; `panne` : pourquoi elle n'en lit rien, quand une machine ou une source ne se lit pas. */
type Histoire = (cle: string) => { histoire: HistoireLot | null; panne?: string };

/** `GET /histoire?lot=<clé>` : 200 et l'histoire ; 404 : rien de lu sur ce lot ; 503 : rien de lu, mais une machine ou une source manque, et laquelle. */
function repondreHistoire(req: IncomingMessage, res: ServerResponse, histoire: Histoire): void {
  let cle = '', lue: ReturnType<Histoire>;
  try { cle = new URL(req.url ?? '', 'http://127.0.0.1').searchParams.get('lot') ?? ''; lue = histoire(cle); } catch (x) { lue = { histoire: null, panne: (x as Error).message }; }
  const [code, corps] = lue.histoire ? [200, lue.histoire] : cle && lue.panne ? [503, { erreur: lue.panne }] : [404, { erreur: 'lot inconnu' }];
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(corps));
}

/** Une requête : la vue (/vue), le flux des vues (/flux, gardé dans `clients`), l'histoire d'un lot, un fichier de la page, ou 404. */
function repondre(req: IncomingMessage, res: ServerResponse, { vue, clients, ouverte, histoire }: { vue: VueSalle; clients: Set<ServerResponse>; ouverte: () => void; histoire: Histoire }): void {
  if (!hoteLocal(req.headers.host, req.socket.localPort)) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('hôte refusé : la salle ne répond qu’à 127.0.0.1 et localhost');
    return;
  }
  const chemin = cheminDe(req.url);
  if (chemin === 'vue') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(vue)); return; }
  if (chemin === 'histoire') { repondreHistoire(req, res, histoire); return; }
  if (chemin === 'flux') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(vue)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (chemin === 'neuve') { res.writeHead(302, { location: '/neuve/' }); res.end(); return; } // sans « / », ses fichiers seraient cherchés à la racine
  if (chemin === null || !FICHIERS.has(chemin)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('introuvable'); return; }
  // L1186 : un chargement de la page (pas son script, ses polices ni le flux) est une ouverture ; noté avant d'envoyer, jamais au prix de la page
  if (PAGES.has(chemin) && req.method === 'GET') ouverte();
  res.writeHead(200, { 'content-type': TYPES[extname(chemin)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  res.end(readFileSync(join(DOSSIER_PAGE, chemin)));
}

/**
 * L1347 (P17) : le signe de vie du flux, toutes les 5 s, pour qu'une page sache que le serveur est encore là ; un commentaire SSE lui est invisible.
 * L'heure de la dernière composition est dedans : un événement sans donnée n'est pas rendu à la page.
 */
const VIE_MS = 5_000;
export const messageDeVie = ({ maintenant }: Pick<VueSalle, 'maintenant'>): string => `event: vie\ndata: ${JSON.stringify({ maintenant })}\n\n`;

/** Une tâche qui ne se croise pas avec elle-même : appelée pendant qu'elle tourne, elle ne fait rien. */
function unSeul(tache: () => Promise<void>): () => Promise<void> {
  let enCours = false;
  return async () => {
    if (enCours) return;
    enCours = true;
    try { await tache(); } finally { enCours = false; }
  };
}

/** `avant` se retrouve entier et dans le même ordre dans `apres` : la liste n'a fait que gagner des projets. */
function seulementDesAjouts(avant: string[], apres: string[]): boolean {
  let i = 0;
  for (const d of apres) if (d === avant[i]) i++;
  return i === avant.length;
}

/**
 * Revue du 11-12 18 h 07 (mineur 3) : la liste des projets est relue toutes les 10 s ; quand elle a changé (un projet créé ou retiré pendant
 * que la salle tourne), l'océan et « N projets » suivent. Rend la liste neuve, ou null quand elle reste. Les commits d'un projet neuf sont
 * comptés avant qu'il entre dans la vue (L1044 : pas de « git illisible » le temps du compte), ceux d'un projet retiré sont oubliés.
 * Revue du 11-12 19 h 26 (mineur) : un cadence.yaml lu pendant son écriture (vide, tronqué : il se lit sans erreur, profondeur 1, sans priority:)
 * faisait sortir des projets 10 s. Une lecture qui échoue garde la liste ; une liste qui perd un projet ou change l'ordre de ceux qu'elle avait
 * n'est prise que si la relecture suivante rend la même (`attente.liste` : la liste à confirmer) ; un ajout seul est pris tout de suite.
 */
async function projetsRelus(lire: (() => string[]) | undefined, projets: string[], commits: Map<string, number | null>,
  compter: (dir: string) => Promise<number | null>, attente: { liste: string | null }): Promise<string[] | null> {
  if (!lire) return null;
  let lus: string[];
  try { lus = lire(); } catch { attente.liste = null; return null; }
  const texte = JSON.stringify(lus), confirmee = attente.liste === texte;
  attente.liste = null;
  if (texte === JSON.stringify(projets)) return null;
  if (!confirmee && !seulementDesAjouts(projets, lus)) { attente.liste = texte; return null; }
  for (const d of lus) if (!commits.has(d)) commits.set(d, await compter(d));
  for (const d of [...commits.keys()]) if (!lus.includes(d)) commits.delete(d);
  return lus;
}

/**
 * Ce que la vue porte en plus des machines et du fil : le compteur du jour (L1186), les chiffres et le complément (L1298). Les chiffres ne comptent
 * que les sources d'ici, lues entières : les lignes d'une machine distante ne couvrent que 24 h, elles fausseraient les jours passés et les délais.
 */
function ajoutsDeLaVue(e: EntreesSalle, o: { maintenant: () => Date; recomposer: () => void; estFerme: () => boolean; traces: EntreesJour['traces'] }) {
  const jour = suiviDuJour({ dossier: e.dossierJour, lire: e.lireJour, env: e.env, ...o }), chiffres = suiviDesChiffres();
  const complement = suiviDuComplement({ commande: e.config.complement?.commande, lire: e.lireComplement, env: e.env, ...o }), parcours = suiviDuParcours();
  const machines = e.config.machines.map((m) => m.nom);
  /** Les mêmes fournées d'une fois à l'autre : le même tableau, les chiffres ne sont pas recomptés. */
  let fournees: ReturnType<typeof fourneesDe> = [];
  const suivreFournees = (v: VueSalle, passes: NonNullable<EntreesParcours['passes']>, c: EntreesChiffres) => {
    const auProjet = (p: PasseRun) => ({ ...p, projet: projetConnu(p.projet, c.connus, c.worktrees, p.lot) });
    const lues = fourneesDe([...v.machines.flatMap((m) => m.runs), ...[...passes.values()].flatMap((l) => l.filter((p) => p.lots).map(auProjet))]);
    if (JSON.stringify(lues) !== JSON.stringify(fournees)) fournees = lues;
    return fournees;
  };
  return {
    avec: (v: VueSalle, c: EntreesChiffres, p: Omit<EntreesParcours, 'maintenant' | 'noms'>): VueSalle => {
      const { maintenant } = c, noms = { connus: c.connus, worktrees: c.worktrees, machines };
      const calculs = chiffres({ ...c, seuils: e.config.seuils, machines, fournees: suivreFournees(v, p.passes ?? new Map(), c) });
      const chiffree = jour.avec({ ...v, ...calculs }, maintenant);
      return parcours(complement.avec(chiffree, maintenant), { ...p, noms, maintenant });
    },
    histoire: parcours.histoire, relireJour: jour.attendre, relireComplement: complement.attendre,
    arreter: () => { jour.arreter(); complement.arreter(); },
  };
}

/** L1382 (P6) : les runs passés de chaque machine qui les rend ; un même contenu garde son tableau, une machine muette garde les siens. */
function suiviDesPasses(machines: EntreesSalle['config']['machines'], memoire: MemoireLocale) {
  const distantes = new Map<string, PasseRun[]>();
  return {
    garder: (nom: string, lues: PasseRun[] | undefined): void => { if (lues) distantes.set(nom, memesLignes(distantes.get(nom), lues)); else distantes.delete(nom); },
    toutes: () => new Map(machines.flatMap((m): [string, PasseRun[]][] => {
      const p = m.lire === 'local' ? memoire.passes : distantes.get(m.nom);
      return p ? [[m.nom, p]] : [];
    })),
  };
}

/** Une machine ou une source qui ne se lit pas : ce qu'elle sait d'un lot manque, et pourquoi. */
const panneDe = (v: VueSalle): string | undefined => v.machines.find((m) => m.erreur)?.erreur ?? v.evenements.find((x) => x.panne)?.texte;

/** Les noms de projet, lus dans leurs dossiers. */
const nomsDe = (dossiers: readonly string[]): string[] => dossiers.map((d) => basename(d));

/**
 * Le serveur : `ecouter()` rend l'adresse ; `fermer()` arrête lectures et connexions ; `relire()` relit les machines locales et les sources et
 * rend la vue (ce que fait la minuterie de 2 s ; les tests mesurent sa durée).
 */
export function serveurSalle(e: EntreesSalle) {
  const maintenant = e.maintenant ?? (() => new Date());
  const lireDistante = e.lireDistante ?? lireMachineDistante, compter = e.compterCommits ?? commits30, lirePlan = e.lirePlan ?? lecteurDePlans();
  const machines = new Map<string, MachineSalle>(), evsDistants = new Map<string, Evenement[]>(), sourcesDistantes = new Map<string, string[]>();
  const commits = new Map<string, number | null>(), clients = new Set<ServerResponse>();
  const memoire = memoireLocale(), lireLignes = suiviDesSources(e.config.sources), passes = suiviDesPasses(e.config.machines, memoire);
  /** L'heure `lu` de chaque machine distante, suivie d'une lecture à l'autre : un instantané qui ne change plus est figé (salle-fige.ts). */
  /** Et son dernier instantané retenu, celui que la vue dessine : enRetard lui compare le suivant. */
  const suivi = new Map<string, SuiviLu>(), retenus = new Map<string, EtatMachine>(), suiviPlaces = suiviDesPlaces(e.lirePlaces);
  // le journal de cadence deliver d'un projet (colonne « En prod ») : relu avec les commits, toutes les 5 min
  let envoyee = '', ferme = false, projets = e.projets, livraisons = journalDeLivraisons(projets);
  const ajouts = ajoutsDeLaVue(e, { maintenant, recomposer: () => void recomposer(), estFerme: () => ferme, traces: () => e.tracesDuJour?.(projets, lirePlan) });
  const entrees = () => ({ config: e.config, projets, commits, livraisons, lirePlan, erreur: e.erreur, worktrees: worktreesDesProjets(projets), places: suiviPlaces.places() });
  let vue = composerVue(e.config.machines.map(() => undefined), [], { ...entrees(), maintenant: maintenant() });
  /** Une lecture en cours par machine distante : une machine lente ne retarde pas les autres, et deux lectures d'une même machine ne se croisent pas. */
  const enCours = new Set<string>(), projetsAttendus = { liste: null as string | null }, minuteries: NodeJS.Timeout[] = [], envoyer = (message: string) => { for (const c of clients) c.write(message); };
  function recomposer(): VueSalle {
    if (ferme) return vue;
    const t = maintenant();
    for (const m of e.config.machines) if (m.lire === 'local') machines.set(m.nom, machineLocale(m, e, t, memoire, machines.get(m.nom)));
    const o = entrees(), noms = { connus: nomsDe(projets), worktrees: o.worktrees }, declarees = [...sourcesDistantes.values()].flat();
    const { lectures, illisibles, sources, lignes } = lireLignes(evsDistants, noms, t);
    const vues = e.config.machines.map((m) => aLInstant(machines.get(m.nom), suivi.get(m.nom), t));
    const composee = composerVue(vues, sources, { ...o, maintenant: t, integrations: integrationsRecentes(lignes, t), sourcesDistantes: declarees });
    vue = ajouts.avec(composee, { lectures, illisibles, maintenant: t, ...noms },
      { lignes, projets, lirePlan, passes: passes.toutes(), avecSources: e.config.sources.length + declarees.length > 0 });
    const s = sansHeure(vue);
    if (s !== envoyee) { envoyee = s; envoyer(`data: ${JSON.stringify(vue)}\n\n`); }
    return vue;
  }
  const lireUne = async (m: MachineConfig) => {
    if (enCours.has(m.nom) || ferme) return;
    enCours.add(m.nom);
    try {
      const lu = await lireDistante(m), avant = machines.get(m.nom), retard = enRetard(lu, retenus.get(m.nom));
      // revue L1126/t1 : un instantané plus ancien que celui affiché (fichier synchronisé en retard) ne le remplace pas ; L1126/t4 : ni un instantané
      // du même `lu` moins avancé que lui (enRetard). Si la dernière lecture avait échoué, son erreur ne dit plus vrai : la machine dit ce qu'elle rend.
      if (retard && avant?.erreur) machines.set(m.nom, { ...avant, erreur: `instantané du ${new Date(lu.lu).toTimeString().slice(0, 8)}, ${retard}` });
      if (!retard) {
        retenus.set(m.nom, lu);
        evsDistants.set(m.nom, memesLignes(evsDistants.get(m.nom), (lu.evenements ?? []).map(ligneBrute))); // une machine d'avant le correctif exporte encore « … (source) »
        sourcesDistantes.set(m.nom, lu.sources ?? []);
        passes.garder(m.nom, lu.passes);
        suivi.set(m.nom, suivreLu(suivi.get(m.nom), lu.lu, maintenant().getTime()));
        machines.set(m.nom, { ...enTete(m), lu: lu.lu, runs: lu.runs });
      }
    } catch (x) {
      machines.set(m.nom, enPanne(enTete(m), machines.get(m.nom), (x as Error).message, maintenant()));
    } finally { enCours.delete(m.nom); }
    recomposer();
  };
  const lireDistantes = () => Promise.all(e.config.machines.filter((m) => m.lire !== 'local').map((m) => lireUne(m)));
  const lireCommits = unSeul(async () => { // un compte lent (15 s par projet au plus) ne se croise pas avec le suivant
    for (const d of projets) if (!ferme) commits.set(d, await compter(d));
    livraisons = journalDeLivraisons(projets);
    recomposer();
  });
  const relireProjets = unSeul(async () => {
    if (!ferme && suiviPlaces.relire()) recomposer();
    const lus = ferme ? null : await projetsRelus(e.lireProjets, projets, commits, compter, projetsAttendus);
    if (lus && !ferme) { projets = lus; livraisons = journalDeLivraisons(projets); recomposer(); }
  });

  const ouverte = noteurOuvertures(e.ouvertures, maintenant), histoire: Histoire = (cle) => ({ histoire: ajouts.histoire(cle), panne: panneDe(vue) });
  const server: Server = createServer((req, res) => repondre(req, res, { vue, clients, ouverte, histoire }));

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
          setInterval(() => void relireProjets(), 10_000), setInterval(() => envoyer(messageDeVie(vue)), VIE_MS));
        ok(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : port}/`);
      });
    }),
    relire: recomposer, relireDistantes: lireDistantes,
    relireCommits: lireCommits, relireProjets, relireJour: ajouts.relireJour, relireComplement: ajouts.relireComplement,
    fermer: (): Promise<void> => new Promise((ok) => {
      ferme = true; ajouts.arreter(); // les lectures en vol (compteur du jour, complément) sont abandonnées : elles n'écrivent plus rien
      minuteries.forEach(clearInterval); clients.forEach((c) => c.end());
      server.close(() => ok());
    }),
  };
}
