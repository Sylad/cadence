// Second relecteur externe optionnel (L1059) : une commande déclarée sous `review.second` de cadence.yaml relit, en parallèle de la revue et sur le
// même brief, les lots où il trouve seul des défauts réels (vécu du 03-12 : lots visibles, 1re passe d'un lot à logique d'états). Jamais au-delà de
// la 2e passe de revue (il y fabrique des scénarios), jamais sur un lot de doc ou de plan seul ; au plus `cap` relectures par fenêtre glissante de
// `windowHours` heures, comptées dans CADENCE_HOME pour tous les projets de la machine (le forfait du relecteur est celui du compte). Au-delà, la
// revue seule suffit et la sortie le dit. Rien de propre à un outil : la commande, sa sandbox et son plafond viennent de la config du projet.
// Une indisponibilité ou une limite d'usage du relecteur ne bloque jamais le lot : la commande sort toujours en 0 une fois lancée.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { configRel, unreviewedCommits } from '../plan/audit.js';
import { planSideAt } from '../plan/plan-side.js';
import type { Plan } from '../plan/plan.js';
import { cadenceHome } from '../registre/registry.js';
import type { SecondReglage } from '../../scripts/revue-conseillee.mjs';

/** Au-delà de cette passe de revue, le second relecteur n'est jamais lancé. */
const PASSE_MAX = 2;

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

/** Une ligne du journal des relectures : chaque passe vue (`appel` : relecteur lancé ; `ok` : il a rendu, code 0). */
interface Relecture { date: string; repo: string; lot: string; passe: number; appel: boolean; raison: string; ok?: boolean }

/** Le journal des relectures de la machine (CADENCE_HOME) : le plafond se compte sur tous les projets. */
const journalRelectures = (env: NodeJS.ProcessEnv) => join(cadenceHome(env), 'relectures-secondes.json');

function lireJournal(fichier: string): Relecture[] {
  try {
    const v: unknown = existsSync(fichier) ? JSON.parse(readFileSync(fichier, 'utf8')) : [];
    return Array.isArray(v) ? (v as Relecture[]) : [];
  } catch { return []; } // illisible : repris à vide, le plafond ne bloque jamais sur un fichier abîmé
}

function ecrireJournal(fichier: string, lignes: Relecture[]): void {
  mkdirSync(dirname(fichier), { recursive: true });
  writeFileSync(`${fichier}.tmp`, `${JSON.stringify(lignes, null, 1)}\n`);
  renameSync(`${fichier}.tmp`, fichier);
}

/** Les relectures lancées dans la fenêtre glissante qui finit à `now`, échecs du relecteur exclus (une limite d'usage n'a rien relu). */
const relecturesRecentes = (lignes: Relecture[], now: Date, windowHours: number) =>
  lignes.filter((l) => l.appel && l.ok !== false && now.getTime() - Date.parse(l.date) < windowHours * 3_600_000).length;

/** La passe de revue du lot : celle donnée (--passe), sinon une de plus que les passes du lot déjà inscrites au journal. */
const passeDuLot = (lignes: Relecture[], repo: string, lot: string, donnee?: number) =>
  donnee ?? lignes.filter((l) => l.repo === repo && l.lot === lot).length + 1;

/** Les fichiers des commits non revus du lot, hors fichiers du plan (le plan, `.cadence/`, plan.onWrite.files, plan.generated). */
export function fichiersARelire(plan: Plan, root: string, lot: string): string[] {
  const commits = unreviewedCommits(plan, root, lot).map((c) => c.sha);
  if (!commits.length) return [];
  const r = spawnSync('git', ['-c', 'core.quotePath=false', 'show', '--name-only', '--format=', '-z', ...commits], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  const plane = planSideAt(root, commits[0]!, { planFile: relative(root, plan.path), config: configRel(plan, root) });
  return [...new Set(`${r.stdout ?? ''}`.split('\0').map((f) => f.trim()).filter(Boolean))].filter((f) => !plane(f)).sort();
}

interface Appel { root: string; lot: string; brief: string; rapport: string; env: NodeJS.ProcessEnv }

/**
 * Lance la commande du relecteur dans le dépôt : le brief sur l'entrée standard, ses chemins et le lot dans l'environnement
 * (CADENCE_RELECTURE_BRIEF, CADENCE_RELECTURE_RAPPORT, CADENCE_RELECTURE_LOT) ; sa sortie standard, non vide, va au rapport. null : rendu ;
 * sinon la cause de l'échec, sur une ligne.
 */
function lancer(reglage: SecondReglage, a: Appel): string | null {
  const r = spawnSync('sh', ['-c', reglage.command], {
    cwd: a.root, input: readFileSync(a.brief, 'utf8'), encoding: 'utf8', maxBuffer: 64 << 20, timeout: reglage.timeoutMinutes * 60_000,
    env: { ...a.env, CADENCE_RELECTURE_BRIEF: a.brief, CADENCE_RELECTURE_RAPPORT: a.rapport, CADENCE_RELECTURE_LOT: a.lot },
  });
  if (r.stdout?.trim()) writeFileSync(a.rapport, r.stdout);
  // Le code de sortie d'abord : une commande qui ne lit pas son entrée standard (le brief par CADENCE_RELECTURE_BRIEF) fait un EPIPE sans avoir échoué.
  if (r.status === 0) return null;
  if (r.status !== null) return `code ${r.status}${r.stderr?.trim() ? ` : ${r.stderr.trim().split('\n').at(-1)}` : ''}`;
  return r.error ? `${r.error.message.split('\n')[0]}` : `arrêtée (${r.signal})`;
}

/** Ce que rend une relecture : les lignes à imprimer (la décision, et le rapport ou l'échec). Toujours sortie 0 : le lot n'est jamais bloqué. */
export function relire(reglage: SecondReglage | undefined, l: Omit<LotARelire, 'passe'> & { passe?: number }, a: Appel & { now: Date }): string[] {
  if (!reglage) return [`second relecteur : non lancé — ${decider(reglage, { ...l, passe: 1 }).raison}`];
  const fichier = journalRelectures(a.env);
  const journal = lireJournal(fichier);
  const lot = { ...l, passe: passeDuLot(journal, a.root, a.lot, l.passe) };
  const decision = decider(reglage, lot);
  const recentes = relecturesRecentes(journal, a.now, reglage.windowHours);
  const plafond = decision.appel && recentes >= reglage.cap;
  const raison = plafond ? `plafond atteint (${recentes} relectures sur ${reglage.cap} en ${reglage.windowHours} h) : la revue seule suffit` : decision.raison;
  const ligne: Relecture = { date: a.now.toISOString(), repo: a.root, lot: a.lot, passe: lot.passe, appel: decision.appel && !plafond, raison };
  ecrireJournal(fichier, [...journal, ligne]);
  if (!ligne.appel) return [`second relecteur : non lancé — ${raison}`];
  const echec = lancer(reglage, a);
  ecrireJournal(fichier, [...lireJournal(fichier).map((l) => (l.date === ligne.date && l.repo === ligne.repo && l.lot === ligne.lot ? { ...l, ok: !echec } : l))]);
  return [`second relecteur : lancé — ${raison} (${recentes + 1}/${reglage.cap} en ${reglage.windowHours} h)`,
    echec ? `second relecteur indisponible (${echec}) : la revue seule suffit, le lot n'est pas bloqué` : `second relecteur : rapport dans ${a.rapport}`];
}
