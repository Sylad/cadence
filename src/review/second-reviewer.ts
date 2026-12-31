// Second relecteur externe optionnel (L1059) : une commande déclarée sous `review.second` de cadence.yaml relit, en parallèle de la revue et sur le
// même brief, les lots où il trouve seul des défauts réels (vécu du 03-12 : lots visibles, 1re passe d'un lot à logique d'états). Jamais au-delà de
// la 2e passe de revue (il y fabrique des scénarios), jamais sur un lot de doc ou de plan seul ; au plus `cap` relectures par fenêtre glissante de
// `windowHours` heures, comptées dans CADENCE_HOME pour tous les projets de la machine (le forfait du relecteur est celui du compte). Au-delà, la
// revue seule suffit et la sortie le dit. Rien de propre à un outil : la commande, sa sandbox et son plafond viennent de la config du projet.
// Une indisponibilité ou une limite d'usage du relecteur ne bloque jamais le lot : la commande sort toujours en 0 une fois lancée. Au délai, le
// relecteur meurt avec tous ses fils (groupe de processus) ; un délai dépassé compte au plafond, un autre échec non.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { configRel, unreviewedCommits } from '../plan/audit.js';
import { planSideAt } from '../plan/plan-side.js';
import type { Plan } from '../plan/plan.js';
import { cadenceHome } from '../registre/registry.js';
import { onTermination } from '../proc.js';
import { ajouterAuJournal, lireJournal } from '../../scripts/journal-relectures.mjs';
import { depotPrincipal, lecteurPrincipal } from '../../scripts/runs-du-lot.mjs';
import type { SecondReglage } from '../../scripts/revue-conseillee.mjs';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

/** Au-delà de cette passe de revue, le second relecteur n'est jamais lancé. */
export const PASSE_MAX = 2;

/** Ce qu'il faut savoir du lot pour décider : sa passe de revue, s'il est visible, les fichiers de ses commits non revus hors fichiers du plan. */
interface LotARelire { passe: number; visible: boolean; fichiers: string[] }
interface Decision { appel: boolean; raison: string }

const sous = (f: string, chemin: string) => f === chemin || f.startsWith(`${chemin}/`);
/** Un fichier de documentation : sous `docs/` ou `changelog.d/`, ou un texte (.md, .mdx, .rst, .txt). */
const estDoc = (f: string) => sous(f, 'docs') || sous(f, 'changelog.d') || /\.(?:md|mdx|rst|txt)$/i.test(f);

/** Le lot touche-t-il un chemin de `statePaths` (logique d'états) ? */
const aEtats = (r: SecondReglage, fichiers: string[]) => fichiers.some((f) => r.statePaths.some((p) => sous(f, p)));

/**
 * La décision pour un lot, sans le plafond : `reglage` absent (clé `review.second` absente), aucun appel. Ordre : rien à relire, passe au-delà de la 2e,
 * lot de doc ou de plan seul, puis lot visible (passes 1 et 2) ou lot à logique d'états (1re passe seulement).
 */
function decider(reglage: SecondReglage | undefined, lot: LotARelire): Decision {
  if (!reglage) return { appel: false, raison: 'aucun second relecteur déclaré (review.second absent de cadence.yaml)' };
  if (lot.passe > PASSE_MAX) return { appel: false, raison: `passe ${lot.passe} : jamais au-delà de la ${PASSE_MAX}e passe, la revue seule suffit` };
  if (!lot.fichiers.length) return { appel: false, raison: 'lot de plan seul (aucun fichier hors du plan dans ses commits non revus)' };
  if (lot.fichiers.every(estDoc)) return { appel: false, raison: 'lot de doc seul' };
  if (lot.visible) return { appel: true, raison: `lot visible, passe ${lot.passe}` };
  if (aEtats(reglage, lot.fichiers)) {
    return lot.passe === 1 ? { appel: true, raison: 'lot à logique d\'états (review.second.statePaths), 1re passe' } : { appel: false, raison: `lot à logique d'états non visible, passe ${lot.passe} : la 1re seule est relue deux fois` };
  }
  return { appel: false, raison: 'lot ni visible ni à logique d\'états (review.second.statePaths)' };
}

/**
 * Une relecture du journal : chaque passe vue (`appel` : relecteur lancé ; `ok` : il a rendu, code 0 ; `delai` : arrêté au délai, avec ses fils).
 * `id` relie la ligne de début à celle de fin (scripts/journal-relectures.mjs : le journal ne s'écrit que par ajout).
 */
interface Relecture { id: string; date: string; repo: string; lot: string; passe: number; appel: boolean; raison: string; ok?: boolean; delai?: boolean }

/** Le journal des relectures de la machine (CADENCE_HOME) : le plafond se compte sur tous les projets. */
const journalRelectures = (env: NodeJS.ProcessEnv) => join(cadenceHome(env), 'relectures-secondes.jsonl');

/**
 * Une relecture compte au plafond quand le relecteur a été lancé et a consommé : rendu, en cours, ou arrêté au délai (il a tourné jusqu'au bout du
 * délai sur le forfait). Un échec rapide (code non nul, limite d'usage, commande introuvable) n'a rien relu : il ne compte pas.
 */
const compte = (l: Relecture) => l.appel && (l.ok !== false || l.delai === true);

/** Les relectures qui comptent, dans la fenêtre glissante qui finit à `now`. */
const relecturesRecentes = (lignes: Relecture[], now: Date, windowHours: number) =>
  lignes.filter((l) => compte(l) && now.getTime() - Date.parse(l.date) < windowHours * 3_600_000).length;

/**
 * La passe de revue du lot : celle donnée (--passe), sinon une de plus que les passes du lot déjà inscrites au journal pour ce dépôt, une ligne
 * d'avant L1139 écrite au nom d'un worktree comprise.
 */
function passeDuLot(lignes: Relecture[], repo: string, lot: string, donnee?: number): number {
  const principal = lecteurPrincipal();
  return donnee ?? lignes.filter((l) => l.lot === lot && principal(l) === repo).length + 1;
}

/** Les fichiers des commits non revus du lot, hors fichiers du plan (le plan, `.cadence/`, plan.onWrite.files, plan.generated). */
export function fichiersARelire(plan: Plan, root: string, lot: string): string[] {
  const commits = unreviewedCommits(plan, root, lot).map((c) => c.sha);
  if (!commits.length) return [];
  const r = gitSpawnSync(['-c', 'core.quotePath=false', 'show', '--name-only', '--format=', '-z', ...commits], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const plane = planSideAt(root, commits[0]!, { planFile: relative(root, plan.path), config: configRel(plan, root) });
  return [...new Set(`${r.stdout ?? ''}`.split('\0').map((f) => f.trim()).filter(Boolean))].filter((f) => !plane(f)).sort();
}

interface Appel { root: string; lot: string; brief: string; rapport: string; env: NodeJS.ProcessEnv }

/** Tue tout le groupe de processus `pgid` ; déjà vide : rien. */
function tuerGroupe(pgid: number): void {
  try { process.kill(-pgid, 'SIGKILL'); } catch { /* groupe déjà vide */ }
}

/** Le délai lisible : en minutes s'il en compte un nombre entier, sinon en secondes. */
const duree = (minutes: number) => (Number.isInteger(minutes) ? `${minutes} min` : `${Math.round(minutes * 60)} s`);

/** Le rapport tel qu'il est sur le disque (date de modification, taille), null s'il n'existe pas : écrit par le relecteur s'il change pendant l'appel. */
const empreinte = (f: string) => { try { const s = statSync(f); return `${s.mtimeMs}|${s.size}`; } catch { return null; } };

/** Ce que rend un appel : `echec` null quand le relecteur a rendu (code 0), sinon sa cause sur une ligne ; `delai` s'il a été arrêté au délai ; `rapport` s'il en existe un de cet appel. */
interface Rendu { echec: string | null; delai: boolean; rapport: boolean }

/** La cause d'un échec sur une ligne, null quand le relecteur a rendu (code 0). */
function cause(r: { delai: boolean; err?: Error; code: number | null; signal: NodeJS.Signals | null; stderr: string; minutes: number }): string | null {
  if (r.delai) return `délai dépassé : ${duree(r.minutes)}, arrêté avec ses fils`;
  if (r.err) return r.err.message.split('\n')[0]!;
  if (r.code === 0) return null;
  return r.code !== null ? `code ${r.code}${r.stderr ? ` : ${r.stderr.split('\n').at(-1)}` : ''}` : `arrêtée (${r.signal})`;
}

/**
 * Lance la commande du relecteur dans le dépôt, dans son PROPRE groupe de processus (detached) : au délai `timeoutMinutes`, tout le groupe meurt —
 * `sh`, mais aussi les fils d'un tube ou d'une commande composée (`outil … | tee`), qui survivraient sinon à `sh` et consommeraient le forfait hors
 * plafond. Le groupe est aussi vidé à la sortie de `sh` (aucun processus du relecteur ne survit à la relecture) et si cadence reçoit Ctrl-C,
 * SIGTERM ou un raccrochage. Le brief va sur l'entrée standard, ses chemins et le lot dans l'environnement (CADENCE_RELECTURE_BRIEF,
 * CADENCE_RELECTURE_RAPPORT, CADENCE_RELECTURE_LOT). Le rapport : le fichier CADENCE_RELECTURE_RAPPORT si le relecteur l'a écrit lui-même pendant
 * l'appel (gardé tel quel), sinon sa sortie standard si elle n'est pas vide ; ni l'un ni l'autre : aucun rapport.
 */
function lancer(reglage: SecondReglage, a: Appel): Promise<Rendu> {
  const avant = empreinte(a.rapport);
  return new Promise((resolve) => {
    // Le relais des signaux est inscrit AVANT le lancement (même raison que execGroup de verify.ts) : le groupe n'est connu qu'après.
    const groupe: { pgid?: number } = {};
    const tuer = () => { if (groupe.pgid !== undefined) tuerGroupe(groupe.pgid); };
    const oublier = onTermination(tuer);
    const fils = spawn('sh', ['-c', reglage.command], {
      cwd: a.root, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...a.env, CADENCE_RELECTURE_BRIEF: a.brief, CADENCE_RELECTURE_RAPPORT: a.rapport, CADENCE_RELECTURE_LOT: a.lot },
    });
    const sortie: Buffer[] = [];
    const erreur: Buffer[] = [];
    fils.stdout.on('data', (b: Buffer) => sortie.push(b));
    fils.stderr.on('data', (b: Buffer) => erreur.push(b));
    // Une commande qui ne lit pas son entrée standard (le brief par CADENCE_RELECTURE_BRIEF) ferme le tube : EPIPE, sans avoir échoué.
    fils.stdin.on('error', () => {});
    fils.stdin.end(readFileSync(a.brief, 'utf8'));
    let delai = false;
    let fini = false;
    const minuteur = setTimeout(() => { delai = true; tuer(); }, reglage.timeoutMinutes * 60_000);
    const finir = (code: number | null, signal: NodeJS.Signals | null, err?: Error) => {
      if (fini) return;
      fini = true;
      clearTimeout(minuteur);
      tuer(); // sh sorti avant ses fils, ou arrêté au délai : le groupe est vidé quand même
      oublier();
      fils.stdout.destroy(); fils.stderr.destroy(); // tubes gardés par un fils échappé : cadence ne les attend pas
      const stdout = Buffer.concat(sortie).toString('utf8');
      const ecrit = empreinte(a.rapport);
      const parLeRelecteur = ecrit !== null && ecrit !== avant;
      if (!parLeRelecteur && stdout.trim()) writeFileSync(a.rapport, stdout);
      const stderr = Buffer.concat(erreur).toString('utf8').trim();
      resolve({ echec: cause({ delai, err, code, signal, stderr, minutes: reglage.timeoutMinutes }), delai, rapport: parLeRelecteur || !!stdout.trim() });
    };
    fils.once('error', (e) => finir(null, null, e));
    if (fils.pid === undefined) return;
    groupe.pgid = fils.pid;
    // 'close' attend la fin des tubes ; un fils échappé du groupe (setsid) qui les garderait ouverts ne fait pas attendre cadence : passé
    // la sortie de sh, un court délai laisse arriver ce qui reste dans le tube, puis la relecture est close avec ce qui a été reçu.
    fils.once('exit', (code, signal) => { setTimeout(() => finir(code, signal), 500).unref(); });
    fils.once('close', (code: number | null, signal: NodeJS.Signals | null) => finir(code, signal));
  });
}

/**
 * Ce que rend une relecture : les lignes à imprimer (la décision, puis le rapport ou l'échec). Toujours sortie 0 : le lot n'est jamais bloqué.
 * Un délai dépassé COMPTE au plafond (le relecteur a tourné tout le délai sur le forfait) ; un autre échec non.
 */
export async function relire(reglage: SecondReglage | undefined, l: Omit<LotARelire, 'passe'> & { passe?: number }, a: Appel & { now: Date }): Promise<string[]> {
  if (!reglage) return [`second relecteur : non lancé — ${decider(reglage, { ...l, passe: 1 }).raison}`];
  const fichier = journalRelectures(a.env);
  const journal = lireJournal(fichier) as unknown as Relecture[];
  const repo = depotPrincipal(a.root); // L1139 : les passes d'un lot se comptent au dépôt, d'où qu'elles partent
  const lot = { ...l, passe: passeDuLot(journal, repo, a.lot, l.passe) };
  const decision = decider(reglage, lot);
  const recentes = relecturesRecentes(journal, a.now, reglage.windowHours);
  const plafond = decision.appel && recentes >= reglage.cap;
  const raison = plafond ? `plafond atteint (${recentes} relectures sur ${reglage.cap} en ${reglage.windowHours} h) : la revue seule suffit` : decision.raison;
  const ligne: Relecture = {
    id: randomUUID(), date: a.now.toISOString(), repo, lot: a.lot, passe: lot.passe, appel: decision.appel && !plafond, raison,
  };
  ajouterAuJournal(fichier, ligne);
  if (!ligne.appel) return [`second relecteur : non lancé — ${raison}`];
  const rendu = await lancer(reglage, a);
  ajouterAuJournal(fichier, { id: ligne.id, fin: true, ok: !rendu.echec, ...(rendu.delai ? { delai: true } : {}) });
  const lance = `second relecteur : lancé — ${raison} (${recentes + 1}/${reglage.cap} en ${reglage.windowHours} h)`;
  if (rendu.echec) {
    const auPlafond = rendu.delai ? ', compté au plafond' : '';
    return [lance, `second relecteur indisponible (${rendu.echec}) : la revue seule suffit, le lot n'est pas bloqué${auPlafond}`];
  }
  return [lance, rendu.rapport ? `second relecteur : rapport dans ${a.rapport}` : 'second relecteur : aucun rapport (sortie standard vide, CADENCE_RELECTURE_RAPPORT non écrit)'];
}
