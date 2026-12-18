// Les commandes du lead : lead tour|priority|hold|release, config set.
import { existsSync, statSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { type Day } from '../dates.js';
import { gitRoot } from '../git.js';
import { RafError } from '../plan/plan.js';
import { issueLines } from '../lead/issues.js';
import { configSet } from '../config/config-set.js';
import { movePriority, setPause } from '../lead/priority.js';
import {
  findLeadDir, findProjects, isProject, leadTour, leadTourEntries, readDepth, readLeadSalon,
  tourCiLines, tourFreeLines, tourLine, tourNoTestLines, tourSettingsLines,
  tourStaleBranchLines, tourUnpublishedLines, tourWorktreeLines,
} from '../lead/lead.js';
import { tourMemoryLines } from '../session/memory-index.js';
import { tourDemandeLines } from '../lead/demandes-tour.js';
import { localOverdueLines } from '../repo/local-task.js';
import { longDuration } from '../duree.js';
import { readLeadCap, writeLeadCap } from '../registre/plafond-lead.js';
import { addHold, cadenceHome, cites, heldRepo, liveRuns, realPath, releaseHold, reposNamed, runNamedBy, runRepo } from '../registre/registry.js';
import { depotPrincipal } from '../../scripts/runs-du-lot.mjs';
import { perfHeader } from '../perf/perf.js';
import { tourInspectLines } from '../inspect/inspect-read.js';
import { tourQuotaLines } from '../lead/quota-tour.js';
import { tourRythmeLines } from '../lead/rythme.js';
import { tourGardesLines } from '../gardes/tour-gardes.js';
import { tourBancLines } from '../lead/bench-tour.js';
import { tourEssaiLines } from '../lead/essai-tour.js';
import { serviceVersionLines } from '../service-version.js';
import { tourReviewLines } from '../review/review-advice.js';
import { readPerf } from '../perf/perf-read.js';
import { suivant, suivantLine, suivantLines, tousLesLots, tousLines } from '../lead/suivant.js';
import { tourTenueLines } from '../lead/tenue-tour.js';
import { tourMoteurLignes } from '../lead/moteur.js';
import { leadPanelRows } from '../lead/tour-panneau.js';
import { projets, projetsLignes } from '../lead/projets.js';
import { dossiersDesRuns, ligneSansMoteur, lignesVues, moteurDepuis, questionsEnAttente, retenirVues, tourCourt } from '../lead/salon.js';
import { trouverMoteur } from '../lead/moteur-config.js';
import { runsLocaux } from '../salle/salle-local.js';
import { slotsWithArret } from '../lead/arret.js';
import { disponibilite, machineLines, raisonAttente } from '../lead/lancement.js';
import { type EarlyCtx, type Io } from './context.js';
import { expiredHoldLines, shownCap, slotsLine } from '../registre/status.js';
import { compteurDuJour, ligneDuJour } from '../lead/jour.js';

/** Les dossiers des projets du tour (la clé `depth:` du dossier, un seul niveau si elle est illisible : le tour a déjà sa ligne d'erreur). */
function tourDirs(parent: string, depth: number | undefined): string[] {
  let levels = depth;
  if (levels === undefined) {
    try {
      levels = readDepth(parent);
    } catch {
      levels = 1;
    }
  }
  const dirs = findProjects(parent, levels);
  return dirs.length === 0 && isProject(parent) ? [parent] : dirs;
}

/** Les racines git des projets du tour. */
const tourRoots = (parent: string, depth: number | undefined): string[] => tourDirs(parent, depth).map((d) => gitRoot(d) ?? d);

/** Les demandes ouvertes sans lot au plan (L1100), dans le registre du dossier et dans celui de chaque projet du tour, nommé comme sa ligne. */
function tourDemandes(parent: string, depth: number | undefined): string[] {
  const projects = tourDirs(parent, depth).map((d) => ({ root: gitRoot(d) ?? d, name: d === parent ? basename(d) : relative(parent, d).split(sep).join('/') }));
  return tourDemandeLines(parent, projects, isProject(parent));
}

/** Les lignes d'issues GitHub du tour, un projet après l'autre, nommé comme sa ligne ; rien sans `gh`. */
function tourIssueLines(parent: string, depth: number | undefined, env: NodeJS.ProcessEnv): string[] {
  return tourDirs(parent, depth).flatMap((d) => issueLines(d, d === parent ? basename(d) : relative(parent, d).split(sep).join('/'), env));
}

/**
 * Durée par défaut (minutes) d'une session du lead inscrite par `lead hold` : de quoi finir un correctif ou une revue,
 * pas de quoi oublier la réservation toute la journée.
 */
const HOLD_TTL_MINUTES = 60;

/** Longueur maximale de l'étiquette encodée : un nom de fichier tient en 255 octets, `.json.tmp` en prend 9. */
const HOLD_LABEL_MAX = 200;

/**
 * `cadence lead priority <projet> --before|--after <projet> [dossier]` : range un projet dans la liste `priority:` du cadence.yaml du dossier (celui du tour),
 * sans modèle ni commit.
 */
function leadPriority(rest: string[], before: string | undefined, after: string | undefined, depth: string | undefined, io: Io): number {
  const usage = 'usage : cadence lead priority <projet> --before|--after <projet> [dossier] [--depth n]';
  if (rest.length < 2 || rest.length > 3 || (before === undefined) === (after === undefined)) throw new RafError(usage);
  const place = before !== undefined ? 'before' : 'after';
  const levels = depth === undefined ? undefined : Number(depth);
  if (levels !== undefined && !(Number.isInteger(levels) && levels >= 1)) throw new RafError(`--depth invalide : ${depth} (un entier ≥ 1)`);
  const parent = resolve(io.cwd, rest[2] ?? '.');
  if (!existsSync(parent)) throw new RafError(`lead priority : dossier introuvable : ${parent}`);
  const target = (before ?? after)!;
  const moved = movePriority(parent, rest[1]!, place, target, levels);
  io.out(moved.changed ? `${rest[1]} placé ${place === 'before' ? 'avant' : 'après'} ${target} dans priority: de ${join(parent, 'cadence.yaml')} (ordre : ${moved.order.join(' > ')}) — le fichier est modifié, à commiter` : `${rest[1]} est déjà ${place === 'before' ? 'avant' : 'après'} ${target} : rien à changer`);
  return 0;
}

/**
 * L1117 : `cadence lead pause|reprendre <projet> [dossier] [--depth n]` : met en pause ou reprend un projet dans la liste `priority:` du cadence.yaml
 * du dossier (celui du tour), sans changer l'ordre ; ne commite pas. En pause, cadence suivant et le moteur de lots n'y lancent rien.
 */
function leadPause(rest: string[], depth: string | undefined, io: Io): number {
  const geste = rest[0] as 'pause' | 'reprendre';
  if (rest.length < 2 || rest.length > 3) throw new RafError(`usage : cadence lead ${geste} <projet> [dossier] [--depth n]`);
  const levels = depth === undefined ? undefined : Number(depth);
  if (levels !== undefined && !(Number.isInteger(levels) && levels >= 1)) throw new RafError(`--depth invalide : ${depth} (un entier ≥ 1)`);
  const parent = resolve(io.cwd, rest[2] ?? '.');
  if (!existsSync(parent)) throw new RafError(`lead ${geste} : dossier introuvable : ${parent}`);
  const r = setPause(parent, rest[1]!, geste === 'pause', levels);
  const file = join(parent, 'cadence.yaml');
  if (r.parCle) io.out(`${rest[1]} est déjà en pause (la clé pause: de ${file} le nomme) : rien à changer`);
  else if (!r.changed) io.out(`${rest[1]} est déjà ${geste === 'pause' ? 'en pause' : 'actif (pas en pause)'} dans priority: de ${file} : rien à changer`);
  else if (geste === 'pause') io.out(`${rest[1]} en pause dans priority: de ${file} (« - ${r.name}: pause ») : cadence suivant et le moteur n'y lancent plus rien ; les runs en cours finissent seuls — le fichier est modifié, à commiter`);
  else io.out(`${rest[1]} repris dans priority: de ${file} : ses lots sont de nouveau tirables — le fichier est modifié, à commiter`);
  return 0;
}

/** Les noms des projets du dossier du lead (chemin relatif au dossier et dernier segment) : ceux qu'une étiquette de `lead hold` peut citer (L1204). */
function leadProjectNames(cwd: string): string[] {
  const lead = findLeadDir(resolve(cwd));
  return tourDirs(lead, undefined).flatMap((d) => [relative(lead, d).split(sep).join('/'), basename(d)]);
}

/**
 * Le dépôt de `--projet <dossier>` (L1204), sinon undefined ; refus si le dossier n'existe pas ou n'est pas un dossier. Le dépôt principal
 * (L1204 r1) : un worktree compte pour son dépôt, comme le run qui en est lancé.
 */
function holdRepo(projet: string | undefined, cwd: string): string | undefined {
  if (projet === undefined) return undefined;
  const dir = resolve(cwd, projet);
  if (!projet.trim() || !existsSync(dir)) throw new RafError(`--projet : dossier introuvable : ${dir}`);
  if (!statSync(dir).isDirectory()) throw new RafError(`--projet : pas un dossier : ${dir}`);
  return realPath(depotPrincipal(gitRoot(dir) ?? dir));
}

/**
 * Un cadence run vivant se compte seul dans les créneaux : le tenir aussi par `lead hold` le compterait deux fois.
 * L'id d'un lot n'est unique que dans son dépôt (L1204) : il ne bloque que les runs du dépôt de la session (`--projet`, ou dépôt nommé dans l'étiquette).
 */
function refuseLiveRun(label: string, repo: string | undefined, cwd: string): void {
  const runs = liveRuns(cadenceHome());
  if (runs.length === 0) return;
  const projects = repo === undefined ? leadProjectNames(cwd) : [];
  const run = runNamedBy(label, runs, { repo, projects });
  if (!run) return;
  const named = run.lot ? `ni ${run.lot} ni ${run.id}` : `pas ${run.id}`;
  // refusé sur le seul id du lot, sans dépôt connu : la session peut être d'un autre dépôt, le dire plutôt que d'accuser un double compte
  const unscoped = repo === undefined && !cites(label, run.id) && reposNamed(label, runs, projects).size === 0;
  // le dépôt du run (L1204 r1), pas le clone ou le worktree d'où il est lancé : c'est le nom que le conseil invite à écrire
  const depot = basename(runRepo(run));
  const other = unscoped ? ` ; une session d'un autre dépôt que ${depot} : --projet <dossier>, ou le nom de son dépôt dans l'étiquette` : '';
  throw new RafError(`« ${label} » nomme le cadence run vivant ${run.id}${run.lot ? ` (lot ${run.lot})` : ''} de ${depot} : il se compte déjà dans les créneaux, le tenir aussi le compterait deux fois ; pour une autre session, une étiquette qui ne cite ${named}${other}`);
}

/**
 * Ce que dit un créneau rendu libre : la machine où lancer (d'après les sondes de la clé lancement:), puis le ⚠ du créneau vide.
 * Aucune machine sous ses seuils : « attendre », et pas de ⚠ qui presse de lancer. Aucun créneau libre : rien, les sondes ne sont pas lues.
 */
function freeSlotLines(free: number, cap: number, io: Io): string[] {
  if (free <= 0) return [];
  const d = disponibilite(io.cwd, io.env, { home: cadenceHome(), now: io.now() });
  const machine = d ? [d.choix ? `lancer sur : ${d.choix}` : `attendre : ${raisonAttente(d)}`, ...machineLines(d)] : [];
  if (d && !d.choix) return machine;
  return [...machine, `⚠ ${free} ${free === 1 ? 'créneau libre' : 'créneaux libres'} sur ${cap} : lancer un lot prêt ou une session, un créneau vide ne sert à rien`];
}

/** `cadence lead release <étiquette>` : rend la session, puis dit ce que la libération laisse. */
function leadRelease(label: string, io: Io, today: Day): number {
  io.out(releaseHold(cadenceHome(), label) ? `session « ${label} » rendue` : `aucune session « ${label} » inscrite`);
  // ce que la libération laisse : les créneaux, les lots prêts qui peuvent les prendre, et un ⚠ tant qu'un créneau reste vide
  const { cap, setting } = shownCap(io.env);
  const { line, free } = slotsLine(cap, io.now(), setting);
  // l'heure et les échéances du soir (lead.arret du dossier du lead, L904) : un créneau rendu à 19:50 ne se remplit pas d'un run de 30 min
  // … puis le lot en tête qui attend, à lancer dans le créneau rendu
  for (const l of [
    ...slotsWithArret(line, findLeadDir(resolve(io.cwd)), io.now(), today), ...tourFreeLines(leadTour(resolve(io.cwd), today)),
  ]) io.out(l);
  for (const l of freeSlotLines(free, cap, io)) io.out(l);
  return 0;
}

/**
 * `cadence lead hold <étiquette> [--ttl minutes] [--projet <dossier>]` / `lead release <étiquette>` : inscrit, ou rend, une session lancée à la main
 * par le lead, qui compte dans les créneaux libres.
 */
function leadHold(rest: string[], ttl: string | undefined, projet: string | undefined, io: Io, today: Day): number {
  const [verb, label] = rest;
  const usage = verb === 'hold' ? 'usage : cadence lead hold <étiquette> [--ttl minutes] [--projet <dossier>]' : 'usage : cadence lead release <étiquette>';
  if (rest.length !== 2 || !label!.trim()) throw new RafError(usage);
  if (verb === 'release') {
    if (ttl !== undefined) throw new RafError(`--ttl ne va qu'avec lead hold (${usage})`);
    if (projet !== undefined) throw new RafError(`--projet ne va qu'avec lead hold (${usage})`);
    return leadRelease(label!, io, today);
  }
  // le nom de fichier encode l'étiquette (6 octets par lettre accentuée) : au-delà, le système de fichiers refuse (ENAMETOOLONG)
  if (encodeURIComponent(label!).length > HOLD_LABEL_MAX) throw new RafError(`étiquette trop longue (${usage})`);
  const minutes = ttl === undefined ? HOLD_TTL_MINUTES : Number(ttl);
  if (!(Number.isInteger(minutes) && minutes >= 1)) throw new RafError(`--ttl invalide : ${ttl} (un nombre entier de minutes ≥ 1)`);
  // renouvelée sans --projet, la session garde le dépôt inscrit (L1204 r1) : la commande que lead tour propose à l'échéance, ou celle tapée d'habitude
  const repo = holdRepo(projet, io.cwd) ?? heldRepo(cadenceHome(), label!, io.now());
  refuseLiveRun(label!, repo, io.cwd);
  addHold(cadenceHome(), label!, minutes, io.now(), repo);
  io.out(`session « ${label} » inscrite pour ${minutes} min : elle compte dans les créneaux libres (cadence lead release « ${label} » à sa fin)`);
  return 0;
}

/**
 * `cadence lead plafond [<n>|aucun]` : le plafond que le lead s'applique sous le réglage CADENCE_MAX_SESSIONS (rythme du quota…).
 * Les créneaux de la bande et de `lead tour` se comptent alors sur lui ;
 * il ne relève jamais le réglage. Sans argument : le plafond appliqué.
 */
function leadPlafond(rest: string[], io: Io): number {
  const usage = 'usage : cadence lead plafond [<n> | aucun]';
  if (rest.length > 2) throw new RafError(usage);
  const home = cadenceHome();
  const arg = rest[1];
  if (arg === 'aucun') writeLeadCap(home, null, io.now());
  else if (arg !== undefined) {
    const n = Number(arg);
    if (!(Number.isInteger(n) && n >= 1)) throw new RafError(`plafond invalide : ${arg} (un entier ≥ 1, ou « aucun » pour le retirer ; ${usage})`);
    writeLeadCap(home, n, io.now());
  }
  const lead = readLeadCap(home);
  const { cap, setting } = shownCap(io.env);
  // depuis quand : un plafond posé pour le rythme du quota survit à la remise à zéro, son âge le rappelle ; `since` illisible : rien
  const since = lead ? Date.parse(lead.since) : NaN;
  const age = Number.isFinite(since) ? `, posé depuis ${longDuration(io.now().getTime() - since)} (${lead!.since.slice(0, 16).replace('T', ' ')} UTC)` : '';
  if (!lead) io.out(`plafond du lead : aucun · créneaux sur ${setting} (réglage CADENCE_MAX_SESSIONS)`);
  else if (lead.cap >= setting) io.out(`plafond du lead : ${lead.cap}, sans effet (réglage ${setting}, le lead ne le relève pas)${age} · créneaux sur ${cap}`);
  else io.out(`plafond du lead : ${lead.cap} (réglage ${setting})${age} · créneaux, runs, bande et lead tour sur ${cap} ; le retirer : cadence lead plafond aucun`);
  return 0;
}

/** Poser une clé dans le cadence.yaml de chaque projet du dossier : ne lit ni le plan ni le cadence.yaml du dossier courant. */
export function cmdConfig(c: EarlyCtx): number | null {
  const { rest, values, io, today } = c;
  if (rest[0] !== 'set' && rest.length > 0) return null; // raf config <lot> [--off] (L827) lit le plan
  if (rest[0] !== 'set' || rest.length !== 3) throw new RafError('usage : cadence config set <clé> <valeur> --all [--dry-run] [--depth n]');
  if (!values.all) throw new RafError('config set demande --all : la commande s\'applique aux projets du dossier courant (lancer la commande dans le projet visé pour un seul)');
  if (values.depth !== undefined && !(Number.isInteger(Number(values.depth)) && Number(values.depth) >= 1)) throw new RafError(`--depth invalide : ${values.depth} (un entier ≥ 1)`);
  const parent = resolve(io.cwd);
  const result = configSet(
    parent, rest[1], rest[2], { dryRun: values['dry-run'], depth: values.depth === undefined ? readDepth(parent) : Number(values.depth) }, today);
  for (const l of result.lines) io.out(l);
  return result.code;
}

/** Les options de `lead tour`, vérifiées : `--idle`, `--depth`, le dossier (refus s'il manque) ; `--ttl` n'y va pas. */
function tourOptions(c: EarlyCtx): { idle: number | undefined; depth: number | undefined; parent: string } {
  const { rest, values, io } = c;
  if (values.ttl !== undefined) throw new RafError('--ttl ne va qu\'avec lead hold');
  if (rest[0] !== 'tour' || rest.length > 2) throw new RafError('usage : cadence lead tour [dossier] [--idle 3] [--depth n] [--json [--panneau] | --court [--lu n]] | lead priority <projet> --before|--after <projet> [dossier] | lead pause|reprendre <projet> [dossier] | lead hold <étiquette> [--ttl minutes] [--projet <dossier>] | lead release <étiquette> | lead plafond [<n> | aucun]');
  const idle = values.idle === undefined ? undefined : Number(values.idle);
  if (idle !== undefined && !(Number.isInteger(idle) && idle >= 0)) throw new RafError(`--idle invalide : ${values.idle}`);
  const depth = values.depth === undefined ? undefined : Number(values.depth);
  if (depth !== undefined && !(Number.isInteger(depth) && depth >= 1)) throw new RafError(`--depth invalide : ${values.depth} (un entier ≥ 1)`);
  const parent = resolve(io.cwd, rest[1] ?? '.');
  if (!existsSync(parent)) throw new RafError(`lead tour : dossier introuvable : ${parent}`);
  return { idle, depth, parent };
}

/** Le moteur est-il déclaré (clé `moteur:` du cadence.yaml le plus proche, L1081) ? Une clé illisible compte comme déclarée : le moteur l'a dite. */
function moteurDeclare(parent: string): boolean {
  try { return trouverMoteur(parent) !== null; } catch { return true; }
}

/**
 * `cadence lead tour --court` (L1167, D-66) : le tour du salon, `lead.salon: on` exigé dans le cadence.yaml du dossier. Les ⚠ perf (qui lisent les
 * plans des projets), les questions des runs en attente, les lignes « au lead » du moteur non dites lues, les créneaux : 30 lignes au plus
 * (src/lead/salon.ts). Une lecture ne consomme rien : seul `--lu <rang>` avance la position retenue dans le journal du moteur.
 */
function leadTourCourt(parent: string, depth: number | undefined, values: EarlyCtx['values'], io: Io, today: Day): number {
  if (values.json) throw new RafError('--court ne va pas avec --json (le tour court est fait pour être lu)');
  if (readLeadSalon(parent) !== 'on') {
    throw new RafError(`--court demande lead.salon: on dans ${join(parent, 'cadence.yaml')} (docs/lead.md#the-salon-leadsalon) ; le tour complet : cadence lead tour`);
  }
  const lu = values.lu === undefined ? undefined : Number(values.lu);
  if (lu !== undefined && !(Number.isInteger(lu) && lu >= 0)) throw new RafError(`--lu invalide : ${values.lu} (le rang que donne la ligne « moteur : lu → … »)`);
  const home = cadenceHome(io.env);
  if (lu !== undefined) retenirVues(home, lu, io.now());
  const dossiers = dossiersDesRuns(parent, tourDirs(parent, depth));
  const runs = runsLocaux({ dossiers, machine: 'locale', maintenant: io.now(), bloqueApresMin: Infinity, env: io.env });
  const { cap, setting } = shownCap(io.env);
  const declare = moteurDeclare(parent);
  const vuesAvant = lignesVues(home);
  const questions = questionsEnAttente(runs, declare ? home : null, parent);
  const court = tourCourt({
    perf: tourPerfLines(parent, today),
    questions: declare ? questions : [ligneSansMoteur(join(parent, 'cadence.yaml'), questions.length), ...questions],
    moteur: declare ? moteurDepuis(home, vuesAvant) : [],
    creneaux: slotsWithArret(slotsLine(cap, io.now(), setting).line, parent, io.now(), today),
  }, vuesAvant);
  for (const l of court.lignes) io.out(l);
  return 0;
}

/**
 * `cadence lead jour [dossier] [--json]` (L1186, D-69) : le compteur du jour du dossier lead (celui que trouve findLeadDir depuis le dossier donné) —
 * la ligne de la bande cadence-hud et de l'en-tête de la salle, puis un projet par ligne quand il compte quelque chose. `--json` : ce que lit la bande.
 */
function leadJour(rest: string[], values: EarlyCtx['values'], io: Io, today: Day): number {
  if (rest.length > 2) throw new RafError('usage : cadence lead jour [dossier] [--json]');
  const start = resolve(io.cwd, rest[1] ?? '.');
  if (!existsSync(start)) throw new RafError(`lead jour : dossier introuvable : ${start}`);
  const c = compteurDuJour(findLeadDir(start), today);
  // `ligne` : la bande cadence-hud la montre telle quelle (une seule rédaction de la ligne, celle de ligneDuJour)
  if (values.json) { io.out(JSON.stringify({ ...c, ligne: ligneDuJour(c) })); return 0; }
  io.out(ligneDuJour(c));
  for (const p of c.projets) {
    if (p.erreur !== undefined) { io.out(`  ${p.projet} : illisible (${p.erreur})`); continue; }
    const parts = ([['livrés', p.livres], ['clos', p.clos], ['poussés', p.pousses], ['en correction', p.enCorrection], ['en attente de push', p.aPousser]] as const)
      .filter(([, ids]) => ids.length > 0).map(([mot, ids]) => `${mot} ${ids.join(', ')}`);
    if (parts.length) io.out(`  ${p.projet} : ${parts.join(' · ')}`);
  }
  return 0;
}

/** Les gestes de `cadence lead` autres que le tour, par leur premier mot. */
const GESTES: Record<string, (c: EarlyCtx) => number> = {
  hold: ({ rest, values, io, today }) => leadHold(rest, values.ttl, values.projet, io, today),
  release: ({ rest, values, io, today }) => leadHold(rest, values.ttl, values.projet, io, today),
  plafond: ({ rest, io }) => leadPlafond(rest, io),
  priority: ({ rest, values, io }) => leadPriority(rest, values.before, values.after, values.depth, io),
  pause: ({ rest, values, io }) => leadPause(rest, values.depth, io), // L1117
  reprendre: ({ rest, values, io }) => leadPause(rest, values.depth, io),
  jour: ({ rest, values, io, today }) => leadJour(rest, values, io, today),
};

/**
 * cadence lead tour|priority|pause|reprendre|hold|release. Le tour parcourt les sous-dossiers (ou, sans sous-projet, prend le dossier
 * lui-même s'il est un projet) : il ne lit pas le plan du dossier courant.
 */
export function cmdLead(c: EarlyCtx): number {
  const { rest, values, io, today } = c;
  const geste = GESTES[rest[0] ?? ''];
  if (geste) return geste(c);
  const { idle, depth, parent } = tourOptions(c);
  if (values.panneau) {
    // L1164 : le tableau du panneau des lots, sans la dérive ni rien que le panneau ne lit (src/lead/tour-panneau.ts)
    if (values.court || values.lu !== undefined) throw new RafError('--panneau ne va pas avec --court ni --lu');
    if (!values.json) throw new RafError('--panneau ne va qu\'avec --json (cadence lead tour --json --panneau : le tableau du panneau des lots)');
    if (idle !== undefined) throw new RafError('--idle ne va pas avec --panneau (le panneau ne montre pas le silence des lots en cours)');
    io.out(JSON.stringify(leadPanelRows(parent, today, depth), null, 2));
    return 0;
  }
  if (values.court) return leadTourCourt(parent, depth, values, io, today);
  if (values.lu !== undefined) throw new RafError('--lu ne va qu\'avec lead tour --court');
  const entries = leadTourEntries(parent, today, idle, depth);
  const rows = entries.map((e) => e.row);
  if (values.json) io.out(JSON.stringify(rows, null, 2));
  else if (rows.length === 0) io.out(`aucun projet sous ${parent} (.cadence/raf.yaml, docs/plan/raf.yaml ou cadence.yaml avec plan:)`);
  else {
    for (const l of [...tourPerfLines(parent, today), ...serviceVersionLines(io.env)]) io.out(l);
    for (const r of rows) io.out(tourLine(r));
    // les lots en service que la publication n'a pas encore pris : le lead joue cadence release, le tour n'en publie aucun
    // … puis les worktrees de lot conservés d'avant 3.0.0 : aucun n'est oublié en silence
    // … puis l'index MEMORY.md du dossier, s'il pèse trop : le lead propose le regroupement, rien n'est écrit
    // … puis l'inspection du dernier jour de runs : sa première récidive et le lot qui la supprime, une ligne
    for (const l of [
      ...tourUnpublishedLines(rows), ...tourWorktreeLines(rows, io.now().getTime()), ...tourStaleBranchLines(rows, io.now().getTime()),
      ...tourMemoryLines(io.env, parent), ...tourInspectLines(parent),
    ]) io.out(l);
    // un projet sans porte.test : la porte ne lancera pas la suite ; puis ce que la CI joue et que la porte ne joue pas
    // … puis les issues GitHub ouvertes qu'aucun lot ne cite, ou dont le lot est publié : le lead les ferme, le tour n'en ferme aucune ;
    //   celles dont les lots sont finis mais pas publiés se comptent à part, en attente de publication (L895)
    // … puis les demandes ouvertes du registre (dossier et projets) qu'aucun lot vivant du plan ne porte, avec la commande qui leur en donne un (L1100)
    for (const l of [...tourNoTestLines(rows), ...tourCiLines(rows), ...tourIssueLines(parent, depth, io.env), ...tourDemandes(parent, depth)]) io.out(l);
    // les créneaux libres viennent du registre, le lead les lit au lieu de les calculer
    // toujours imprimés, même sans run ni session du lead : un créneau vide se lit, il ne se déduit pas d'une ligne absente
    const { cap, setting } = shownCap(io.env);
    // … suivis de l'heure et du temps restant avant chaque échéance de lead.arret (L904), ⚠ quand un run médian ne tient plus avant elle
    // en face des créneaux libres, les lots prêts dont aucune ressource n'est prise
    // … et les lots en tête des tirables qui attendent depuis plus d'un jour : validés par l'humain ou leur événement apres: passé
    for (const l of [...slotsWithArret(slotsLine(cap, io.now(), setting).line, parent, io.now(), today), ...tourFreeLines(rows)]) io.out(l);
    // une session du lead dont le TTL est échu : rien ne l'arrête, le tour la signale (hors --json, comme les créneaux)
    // … et une tâche locale au-delà de son délai : le dépôt reste verrouillé, le tour le dit au lieu de le libérer en silence
    // … puis la jauge hebdo publiée par la bande cadence-hud (⚠ au-delà de 80 %) et les runs de cadence run en quota avec leur reprise
    const roots = tourRoots(parent, depth);
    // … puis l'alerte de la garde de publication : un banc complet rouge (avant une publication) ou un banc ciblé rouge, à rejouer
    for (const l of [
      ...expiredHoldLines(io.now()), ...localOverdueLines(roots, io.now()), ...tourQuotaLines(io.env, roots, io.now().getTime()),
      // … L922 : le rythme du quota (⚠ quand la projection tombe avant la remise à zéro), les gardes débranchées, la connexion et les failles
      ...tourRythmeLines(io.env, parent, io.now().getTime(), cap), ...tourGardesLines(parent, io.env, roots, io.now()),
      ...tourBancLines(roots, io.env),
      // … L1011 : un essai du banc (bras A-petit) sans décision, adopter ou retirer, avec ce qui reste à mesurer
      ...tourEssaiLines(roots, io.env),
      // … puis les dépôts qu'une publication ou un banc tient (L956), avec ce qui reste bloqué : ceux que la ligne suivante saute (même registre)
      ...tourTenueLines(entries, io.env, io.now(), cadenceHome()),
    ]) io.out(l);
    // … puis ce que cadence suivant rendrait : le même calcul sur les lignes du tour, dépôts tenus sautés, lot en cours sans run ni commit d'abord
    io.out(suivantLine(suivant(parent, today, { cap, env: io.env, now: io.now(), entries })));
    // … puis le moteur de lots (L1081), s'il a tourné : ses trous ouverts (ou le dernier refermé) et chaque FINI que le lead n'a pas lu
    // … puis les réglages lead.chain puis lead.ux du cadence.yaml du dossier : le lead les lit ici, au lieu d'ouvrir le fichier
    // … précédés des lots en cours dont des commits attendent la revue de code, avec le modèle conseillé selon leur taille
    for (const l of [...tourMoteurLignes(cadenceHome(io.env), io.now()), ...tourReviewLines(rows), ...tourSettingsLines(parent)]) io.out(l);
  }
  return 0;
}

/**
 * L'en-tête du tour, avant les projets : l'en-tête perf, un ⚠ par ligne ; un dossier que perf ne lit pas n'en donne pas, et ses
 * avertissements ne sont pas repris. Suivi, dans cmdLead, de la version de cadence lancée contre la dernière publiée.
 */
function tourPerfLines(parent: string, today: Day): string[] {
  try {
    return perfHeader(readPerf(parent, today, undefined, () => {}));
  } catch {
    return []; // aucun plan ni état de run, grille de prix mal formée, journaux ou plans illisibles : le tour ne change pas
  }
}

/**
 * `cadence suivant [dossier] [--depth n] [--json]` : le prochain projet:lot à lancer depuis un dossier parent, sans modèle et sans rien lancer.
 * Code 0 quand un lot est rendu, 1 pour « rien » (créneaux pleins, dépôts tenus, aucun lot tirable), 2 pour un appel mal formé.
 * L1107 : `--tous [--project nom]` rend tous les lots tirables dans l'ordre du tirage (forme JSON stable, `version`), code 0 dès qu'il y en a un.
 */
export function cmdSuivant(c: EarlyCtx): number {
  const { values, io, today } = c;
  const { parent, depth } = suivantArgs(c);
  const { cap } = shownCap(io.env);
  if (values.tous) return cmdTous(c, { parent, depth, cap });
  const s = suivant(parent, today, { cap, env: io.env, now: io.now(), depth });
  if (values.json) io.out(JSON.stringify(s, null, 2));
  else for (const l of suivantLines(s)) io.out(l);
  return s.next ? 0 : 1;
}

const SUIVANT_USAGE = 'usage : cadence suivant [dossier] [--depth n] [--json] | cadence suivant --tous [--project nom] [dossier] [--depth n] [--json]';

/** Le dossier parent et la profondeur de `cadence suivant`, ou le refus d'un appel mal formé (L1107 : --project seulement avec --tous, et non vide). */
function suivantArgs({ rest, values, io }: EarlyCtx): { parent: string; depth: number | undefined } {
  if (rest.length > 1) throw new RafError(SUIVANT_USAGE);
  if (values.project !== undefined && !values.tous) throw new RafError(`--project ne va qu'avec --tous (${SUIVANT_USAGE})`);
  if (values.project?.trim() === '') throw new RafError(`--project vide (${SUIVANT_USAGE})`);
  const depth = values.depth === undefined ? undefined : Number(values.depth);
  if (depth !== undefined && !(Number.isInteger(depth) && depth >= 1)) throw new RafError(`--depth invalide : ${values.depth} (un entier ≥ 1)`);
  const parent = resolve(io.cwd, rest[0] ?? '.');
  if (!existsSync(parent)) throw new RafError(`suivant : dossier introuvable : ${parent}`);
  return { parent, depth };
}

/** L1107 : `cadence suivant --tous` — tous les lots tirables dans l'ordre du tirage ; code 0 dès qu'il y en a un, 1 sinon. */
function cmdTous({ values, io, today }: EarlyCtx, a: { parent: string; depth: number | undefined; cap: number }): number {
  const t = tousLesLots(a.parent, today, { cap: a.cap, env: io.env, now: io.now(), depth: a.depth, project: values.project });
  if (values.json) io.out(JSON.stringify(t, null, 2));
  else for (const l of tousLines(t)) io.out(l);
  return t.lots.length ? 0 : 1;
}

const PROJETS_USAGE = 'usage : cadence projets [dossier] [--depth n] [--json]';

/**
 * L1118 (D-60) : `cadence projets` — les projets du dossier et leur état (en pause, en cours, fini), sans le panneau des lots. Sans dossier, celui
 * du lead (le premier cadence.yaml à priority: ou lead: en remontant depuis le dépôt courant), sinon le dépôt lui-même. Code 0 quand tout a été
 * lu, 1 quand une ligne ⚠ ou un plan illisible est montré (l'état dit peut alors être faux).
 */
export function cmdProjets({ rest, values, io, today, root }: EarlyCtx): number {
  if (rest.length > 1) throw new RafError(PROJETS_USAGE);
  const depth = values.depth === undefined ? undefined : Number(values.depth);
  if (depth !== undefined && !(Number.isInteger(depth) && depth >= 1)) throw new RafError(`--depth invalide : ${values.depth} (un entier ≥ 1)`);
  const parent = rest[0] === undefined ? findLeadDir(root) : resolve(io.cwd, rest[0]);
  if (!existsSync(parent) || !statSync(parent).isDirectory()) throw new RafError(`projets : dossier introuvable : ${parent}`);
  const p = projets(parent, today, depth);
  if (values.json) io.out(JSON.stringify(p, null, 2));
  else for (const l of projetsLignes(p)) io.out(l);
  return p.erreurs || p.pauseSansProjet || p.pauseInconnue || p.projets.some((l) => l.erreur !== undefined) ? 1 : 0;
}
