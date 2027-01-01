// L1232 : un run arrêté dont le lot a été tranché par le lead n'est plus « bloqué depuis N h ». Vécu 17-12 : L1113, run arrêté à 16:28, `raf apres
// 2026-12-30` à 16:51, encore rouge « bloqué depuis 3 h 58 » à 20:19. La salle lit le plan du projet du run (celui du dossier des projets) et dit
// la décision : lot mis de côté (`apres:` à venir), relu après l'arrêt (verdict tranché de `raf review` postérieur), ou clos (done, dropped). Le run
// sort alors du ciel, en gris dans la ligne repliée (templates/salle/disposition.mjs, horsDuCiel). Un lot relancé depuis l'est déjà (remplacant).
// L1297 : une question l'est aussi, seulement quand son lot a été clos ou abandonné (questionTranchee).
// L1329 : un run arrêté bloqué l'est aussi quand son lot est intégré : l'état d'origine du plan le dit (`plan.integratedStatuses`), ou une ligne
// INTÉGRÉ / INTÉGRÉ-AUTO d'une source, postérieure à son dernier signe de vie. Vécu 31-12 : Q-LBL12/a-part-2, fini 09:19, INTÉGRÉ-AUTO 09:27, rouge à 09:31.
// Ne sont jamais tranchés : un run vivant (muet, porte muette : son processus tourne), un run en attente de quota, un run sans lot, un projet introuvable ou
// ambigu (deux dossiers du même nom), un plan illisible jamais lu.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { toDay, type Day } from '../dates.js';
import { apresState } from '../plan/apres.js';
import { ARCHIVE_DIR, archiveFiles } from '../plan/archive.js';
import { PLAN_DEFAULT, PLAN_LEGACY, planLoader, readPlanConfig } from '../plan/plan-config.js';
import type { Lot, Plan } from '../plan/plan.js';
import { lotEtTache } from '../../scripts/lot-du-plan.mjs';
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { PORTE_MUETTE } from './salle-etapes.js';
import { estIntegration } from './salle-evenements.js';
import type { Evenement, RunSalle } from './salle-types.js';

/** Les lots d'un plan, par id : ce que la salle en lit. */
export type LotsDuPlan = Map<string, Lot>;

/** Un run bloqué dont le processus ne tourne plus : ni muet (« sans événement »), ni dans une porte muette — un run vivant n'est jamais tranché. */
const arreteBloque = (r: RunSalle): boolean => r.statut === 'bloque' && !r.raison.startsWith('sans événement') && !r.raison.startsWith(PORTE_MUETTE);

/** L1297 : une question posée (pas un quota). */
export const estQuestion = (r: RunSalle): boolean => r.statut === 'attend' && !r.raison.startsWith('quota');

const jjmm = (d: Day): string => `${d.slice(8, 10)}-${d.slice(5, 7)}`;
/** La minute d'un instant, en ms (une revue n'a que l'heure HH:MM). */
const minute = (ms: number): number => Math.floor(ms / 60_000) * 60_000;

/**
 * La revue du lot est-elle postérieure à l'arrêt (`arret`, ms) : avec son heure, sa minute locale après celle de l'arrêt ; sans heure, son jour
 * après celui de l'arrêt. La même minute (ou le même jour sans heure) ne dit pas qui précède : pas tranché, le run reste rouge.
 */
function revuApres(lot: Lot, arret: number): string | null {
  const v = lot.review;
  if (!v || !(conforme(v.verdict) || nonConforme(v.verdict))) return null; // « indécis » ne tranche rien
  const mot = nonConforme(v.verdict) ? 'non conforme' : 'conforme';
  if (v.time && /^\d{2}:\d{2}$/.test(v.time)) {
    const t = new Date(`${v.date}T${v.time}:00`).getTime();
    return Number.isFinite(t) && t > minute(arret) ? `revu le ${jjmm(v.date)} à ${v.time} (${mot})` : null;
  }
  return v.date > toDay(new Date(arret)) ? `revu le ${jjmm(v.date)} (${mot})` : null;
}

/**
 * Ce que le plan dit du lot `id` d'un run arrêté à `arret` (ms), ou null : le run attend encore le lead. Un id de tâche (« L1126/t2 ») lit sa tâche
 * pour la clôture (« tâche t2 close » : son lot, lui, peut rester ouvert) et son lot pour le reste.
 */
export function decisionDuLot(lots: LotsDuPlan, id: string, arret: number, aujourdhui: Day): string | null {
  const trouve = lotEtTache((x) => lots.get(x), id);
  if (!trouve) return null;
  const { lot, tache } = trouve;
  if (lot.status === 'done') return `lot clos${lot.finished ? ` le ${jjmm(lot.finished)}` : ''}`;
  if (lot.status === 'dropped') return 'lot abandonné au plan';
  // L1329 : traduit en doing, mais déclaré intégré ; une sous-tâche se lit par son état : son parent intégré ne range pas sa propre porte rouge
  if (lot.integrated && !tache) return `lot intégré (état « ${lot.foreignState} » du plan)`;
  if (tache?.integratedState) return `tâche ${tache.id} intégrée (état « ${tache.integratedState} » du plan)`;
  if (tache?.status === 'done') return `tâche ${tache.id} close`;
  if (tache?.status === 'dropped') return `tâche ${tache.id} abandonnée au plan`;
  return misDeCote(lot, lots, aujourdhui) ?? revuApres(lot, arret);
}

/**
 * L1297 : une question n'attend plus personne quand son lot (celui de sa tâche, pour le run d'une tâche) a été clos ou abandonné au plan. Le plan
 * n'a que le jour de la clôture : un jour d'après celui de la question, elle sort aussitôt ; le même jour, on ne sait pas qui précède, elle reste
 * ce jour-là et sort le lendemain. Clos avant la question, ou sans date : elle reste. Un lot mis de côté ou relu ne répond pas à la question.
 * L1329 : une question sans heure (`posee` NaN : état d'une version plus ancienne) sort dès que son lot est clos un jour d'avant aujourd'hui. Vécu :
 * L144, clos le 30-12, sa question du 30-12 11:52 encore dessinée le 31-12.
 */
function questionTranchee(lots: LotsDuPlan, id: string, posee: number, aujourdhui: Day): string | null {
  const trouve = lotEtTache((x) => lots.get(x), id), fini = trouve?.lot.finished;
  const jour = Number.isFinite(posee) ? toDay(new Date(posee)) : fini;
  const clos = trouve && (trouve.lot.status === 'done' || trouve.lot.status === 'dropped');
  return clos && fini && jour && (fini > jour || (fini === jour && aujourdhui > fini)) ? decisionDuLot(lots, id, posee, aujourdhui) : null;
}

/**
 * Le lot mis de côté par `apres` (une date à venir, un lot encore ouvert), ou null : pas d'apres, passé ou illisible. Revue r2 : un `apres` vers
 * un lot qui n'est pas au plan (ou vers le lot lui-même) est une référence invalide que `raf check` signale, pas une décision — le run reste rouge.
 */
function misDeCote(lot: Lot, lots: LotsDuPlan, aujourdhui: Day): string | null {
  const a = lot.apres, etat = apresState(lot, lots, aujourdhui);
  if (!a || !etat || etat.passed || 'invalid' in a) return null;
  if ('lot' in a && (a.lot === lot.id || !lots.has(a.lot))) return null;
  return 'date' in a ? `mis de côté jusqu'au ${jjmm(a.date)}` : `mis de côté jusqu'à ${a.lot}`;
}

/**
 * L'empreinte d'un fichier : son contenu (sha256), « absent » s'il ne se lit pas. Pas sa date ni sa taille : revue L1232 (WSL2, noyau 6.6), deux
 * écritures de même taille dans le même tick du noyau gardent date de modification et de changement d'inode — seul le contenu les distingue.
 */
function empreinte(f: string): string {
  try {
    return createHash('sha256').update(readFileSync(f)).digest('hex');
  } catch {
    return 'absent';
  }
}

/** Le chemin du plan que lirait `planLoader(dir)` : le `plan` de cadence.yaml, sinon le défaut ; undefined quand cadence.yaml ne se lit pas. */
function cheminDuPlan(dir: string): string | undefined {
  try {
    const c = readPlanConfig(join(dir, 'cadence.yaml'), dir);
    return c?.path ? resolve(dir, c.path) : join(dir, PLAN_DEFAULT);
  } catch {
    return undefined;
  }
}

/** Les fichiers d'année de l'archive rangée à côté du plan `plan` (`<dossier du plan>/archive/<année>.yaml`) ; aucun quand le dossier ne se lit pas. */
function archivesDe(plan: string): string[] {
  try {
    return archiveFiles(join(dirname(plan), ARCHIVE_DIR));
  } catch {
    return [];
  }
}

interface Lu { cle: string; plan: string | undefined; lots: LotsDuPlan | null }

/**
 * Le lecteur des plans des projets, gardé par le serveur d'une composition à l'autre : un plan n'est relu que quand le contenu d'un des fichiers
 * qui le font a changé — cadence.yaml, .cadence/raf.yaml, docs/plan/raf.yaml (le défaut en dépend), le plan que nomme cadence.yaml, présent ou
 * non (un plan nommé puis créé est lu dès qu'il existe), et les fichiers d'année de l'archive à côté de chacun (`archive/<année>.yaml`). La clé est prise AVANT la lecture : un plan réécrit pendant qu'on le lit change de clé
 * et sera relu à la composition suivante, jamais gardé périmé. Un plan illisible (lu pendant son écriture, mal formé) rend la dernière lecture
 * réussie du même fichier (jamais lu, ou cadence.yaml nomme désormais un autre plan : null) ; la fin de son écriture le fait relire.
 */
export function lecteurDePlans(charger: (dir: string) => Plan = (dir) => planLoader(dir)()): (dir: string) => LotsDuPlan | null {
  const memo = new Map<string, Lu>();
  return (dir) => {
    const avant = memo.get(dir);
    const plan = cheminDuPlan(dir);
    const plans = [join(dir, PLAN_DEFAULT), join(dir, PLAN_LEGACY), ...(plan ? [plan] : [])];
    // revue r2 : les lots clos vivent dans l'archive à côté du plan (`raf archive`) — un lot créé, clos puis archivé rend au plan actif son
    // contenu d'avant, seule l'archive change. Ses fichiers d'année sont listés à chaque lecture : une année de plus ou de moins change la clé.
    const fichiers = [...new Set([join(dir, 'cadence.yaml'), ...plans, ...plans.flatMap(archivesDe)])];
    // le nom de chaque fichier avec son empreinte : deux plans de même contenu à deux chemins ne se confondent pas
    const cle = fichiers.map((f) => `${f}\0${empreinte(f)}`).join('\0');
    if (avant && cle === avant.cle) return avant.lots;
    try {
      const lu = charger(dir);
      memo.set(dir, { cle, plan: lu.path, lots: new Map(lu.lots().map((l) => [l.id, l])) });
    } catch {
      // le même plan en cours d'écriture garde sa dernière lecture ; un autre plan (cadence.yaml l'a changé) n'hérite pas des lots du précédent
      const garde = avant && (plan === undefined || avant.plan === plan) ? avant : undefined;
      memo.set(dir, { cle, plan: garde?.plan ?? plan, lots: garde?.lots ?? null });
    }
    return memo.get(dir)!.lots;
  };
}

/**
 * L1329 : la dernière ligne d'intégration du lot d'un run arrêté, strictement postérieure à son dernier signe de vie (la même minute ne dit pas qui
 * précède), ou null. La ligne nomme son projet et son lot : un lot seul (« L12 ») peut être celui d'un autre projet. Une heure seule n'a pas de jour sûr.
 */
function integreAuJournal(r: RunSalle, integrations: Evenement[]): string | null {
  const vie = Date.parse(r.dernier), lot = `${r.projet}:${r.lot}`;
  const t = Math.max(...integrations.filter((e) => e.lot === lot).map((e) => Date.parse(e.heure)).filter((h) => h > vie));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return `lot intégré le ${jjmm(toDay(d))} à ${d.toTimeString().slice(0, 5)}`;
}

/**
 * Ce que le plan dit du lot d'un run arrêté ou d'une question. Revue de L1297 : une question se date de l'heure où elle a été posée, notée dans l'état
 * (`posee`), jamais du dernier fichier touché (un état recopié le 30 ramenait la question d'un lot clos le 29) ; sans cette heure (état d'une version
 * plus ancienne), seul un lot clos un jour d'avant la retire (L1329).
 */
function decisionDuPlan(r: RunSalle, id: string, lots: LotsDuPlan, aujourdhui: Day): string | null {
  if (estQuestion(r)) return questionTranchee(lots, id, Date.parse(r.posee ?? ''), aujourdhui);
  const arret = Date.parse(r.fin ?? r.dernier);
  return Number.isFinite(arret) ? decisionDuLot(lots, id, arret, aujourdhui) : null;
}

/**
 * Les runs, chacun avec sa décision (`tranche`) quand il est arrêté bloqué (ou qu'il attend une réponse, L1297) et que le plan de son projet tranche son lot. `projets` : les dossiers
 * des projets ; le projet d'un run est celui dont le dossier porte son nom, un seul (deux dossiers du même nom : on ne devine pas). `sources` (L1329) :
 * les lignes des sources déclarées ; une intégration du lot range un run bloqué que le plan ne tranche pas, sans rien changer d'autre au run.
 */
export function runsTranches(runs: RunSalle[], projets: string[], lire: (dir: string) => LotsDuPlan | null, maintenant: Date,
  sources: Evenement[] = []): RunSalle[] {
  const integrations = sources.filter((e) => !e.panne && !e.heureSeule && estIntegration(e));
  const parNom = new Map<string, string | null>();
  for (const d of projets) parNom.set(basename(d), parNom.has(basename(d)) ? null : d);
  const aujourdhui = toDay(maintenant);
  // revue r2 : un plan est lu (et son empreinte prise) une fois par projet et par composition, pas une fois par run arrêté ; tous les runs d'un
  // projet sont jugés sur la même lecture
  const lus = new Map<string, LotsDuPlan | null>();
  const lireUneFois = (dir: string): LotsDuPlan | null => {
    if (!lus.has(dir)) lus.set(dir, lire(dir));
    return lus.get(dir) ?? null;
  };
  return runs.map((r) => {
    const sans: RunSalle = { ...r };
    delete sans.tranche; // une décision venue d'ailleurs (autre salle, état périmé) : seule celle du plan lu ici compte
    if (!r.lot || !(arreteBloque(r) || estQuestion(r))) return sans;
    const dir = parNom.get(r.projet), lots = dir ? lireUneFois(dir) : null;
    const t = (lots && decisionDuPlan(r, r.lot, lots, aujourdhui)) ?? (arreteBloque(r) ? integreAuJournal(r, integrations) : null);
    return t ? { ...sans, tranche: t } : sans;
  });
}
