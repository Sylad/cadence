// L1232 : un run arrêté dont le lot a été tranché par le lead n'est plus « bloqué depuis N h ». Vécu 17-12 : L1113, run arrêté à 16:28, `raf apres
// 2026-12-30` à 16:51, encore rouge « bloqué depuis 3 h 58 » à 20:19. La salle lit le plan du projet du run (celui du dossier des projets) et dit
// la décision : lot mis de côté (`apres:` à venir), relu après l'arrêt (verdict tranché de `raf review` postérieur), ou clos (done, dropped). Le run
// sort alors du ciel, en gris dans la ligne repliée (templates/salle/disposition.mjs, horsDuCiel). Un lot relancé depuis l'est déjà (remplacant).
// Ne sont jamais tranchés : un run vivant (muet, porte muette : son processus tourne), un run en attente, un run sans lot, un projet introuvable ou
// ambigu (deux dossiers du même nom), un plan illisible jamais lu.
import { statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { toDay, type Day } from '../dates.js';
import { apresState } from '../plan/apres.js';
import { PLAN_DEFAULT, planLoader } from '../plan/plan-config.js';
import type { Lot, Plan } from '../plan/plan.js';
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { PORTE_MUETTE } from './salle-etapes.js';
import type { RunSalle } from './salle-types.js';

/** Les lots d'un plan, par id : ce que la salle en lit. */
export type LotsDuPlan = Map<string, Lot>;

/** Un run bloqué dont le processus ne tourne plus : ni muet (« sans événement »), ni dans une porte muette — un run vivant n'est jamais tranché. */
const arreteBloque = (r: RunSalle): boolean => r.statut === 'bloque' && !r.raison.startsWith('sans événement') && !r.raison.startsWith(PORTE_MUETTE);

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
 * pour la clôture et son lot pour le reste.
 */
export function decisionDuLot(lots: LotsDuPlan, id: string, arret: number, aujourdhui: Day): string | null {
  const [lotId, tacheId] = id.split('/', 2) as [string, string | undefined];
  const lot = lots.get(lotId);
  if (!lot) return null;
  const tache = tacheId === undefined ? undefined : lot.tasks.find((t) => t.id === tacheId);
  if (tacheId !== undefined && !tache) return null;
  const statut = lot.status === 'done' || lot.status === 'dropped' ? lot.status : tache?.status;
  if (statut === 'done') return `lot clos${lot.finished ? ` le ${jjmm(lot.finished)}` : ''}`;
  if (statut === 'dropped') return 'lot abandonné au plan';
  return misDeCote(lot, lots, aujourdhui) ?? revuApres(lot, arret);
}

/** Le lot mis de côté par `apres` (une date à venir, un lot encore ouvert), ou null : pas d'apres, passé ou illisible. */
function misDeCote(lot: Lot, lots: LotsDuPlan, aujourdhui: Day): string | null {
  const a = lot.apres, etat = apresState(lot, lots, aujourdhui);
  if (!a || !etat || etat.passed || 'invalid' in a) return null;
  return 'date' in a ? `mis de côté jusqu'au ${jjmm(a.date)}` : `mis de côté jusqu'à ${a.lot}`;
}

/** L'empreinte d'un fichier : un plan réécrit (même dans la même milliseconde, même taille, renommé par-dessus) en change. */
function empreinte(f: string): string {
  try {
    const s = statSync(f, { bigint: true });
    return `${s.mtimeNs}:${s.ctimeNs}:${s.size}:${s.ino}`;
  } catch {
    return 'absent';
  }
}

interface Lu { cle: string; fichiers: string[]; lots: LotsDuPlan | null }

/**
 * Le lecteur des plans des projets, gardé par le serveur d'une composition à l'autre : un plan n'est relu que quand un de ses fichiers (cadence.yaml,
 * .cadence/raf.yaml, le plan lu la dernière fois) a changé. L'empreinte est prise AVANT la lecture : un plan réécrit pendant qu'on le lit change
 * d'empreinte et sera relu à la composition suivante, jamais gardé périmé. Un plan illisible (lu pendant son écriture, mal formé) rend la
 * dernière lecture réussie (jamais lu : null) et n'est relu que quand ses fichiers changent : la fin de son écriture le fait relire.
 */
export function lecteurDePlans(charger: (dir: string) => Plan = (dir) => planLoader(dir)()): (dir: string) => LotsDuPlan | null {
  const memo = new Map<string, Lu>();
  const cleDe = (fichiers: string[]) => fichiers.map(empreinte).join('|');
  return (dir) => {
    const avant = memo.get(dir);
    const fichiers = [...new Set([join(dir, 'cadence.yaml'), join(dir, PLAN_DEFAULT), ...(avant ? avant.fichiers.slice(2) : [])])];
    const cle = cleDe(fichiers);
    if (avant && cle === avant.cle) return avant.lots;
    try {
      const plan = charger(dir);
      const lus = [...new Set([...fichiers.slice(0, 2), plan.path])];
      // un plan ailleurs que les fichiers dont l'empreinte a été prise (lu la première fois, ou déplacé) : relu une fois, son empreinte prise avant
      memo.set(dir, { cle: lus.join('\0') === fichiers.join('\0') ? cle : '', fichiers: lus, lots: new Map(plan.lots().map((l) => [l.id, l])) });
      return memo.get(dir)!.lots;
    } catch {
      memo.set(dir, { cle, fichiers, lots: avant?.lots ?? null });
      return avant?.lots ?? null;
    }
  };
}

/**
 * Les runs, chacun avec sa décision (`tranche`) quand il est arrêté bloqué et que le plan de son projet tranche son lot. `projets` : les dossiers
 * des projets ; le projet d'un run est celui dont le dossier porte son nom, un seul (deux dossiers du même nom : on ne devine pas).
 */
export function runsTranches(runs: RunSalle[], projets: string[], lire: (dir: string) => LotsDuPlan | null, maintenant: Date): RunSalle[] {
  const parNom = new Map<string, string | null>();
  for (const d of projets) parNom.set(basename(d), parNom.has(basename(d)) ? null : d);
  const aujourdhui = toDay(maintenant);
  return runs.map((r) => {
    const sans: RunSalle = { ...r };
    delete sans.tranche; // une décision venue d'ailleurs (autre salle, état périmé) : seule celle du plan lu ici compte
    const dir = r.lot && arreteBloque(r) ? parNom.get(r.projet) : null;
    const lots = dir ? lire(dir) : null;
    const arret = Date.parse(r.fin ?? r.dernier);
    const t = lots && r.lot && Number.isFinite(arret) ? decisionDuLot(lots, r.lot, arret, aujourdhui) : null;
    return t ? { ...sans, tranche: t } : sans;
  });
}
