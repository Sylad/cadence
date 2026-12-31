// L1250 (issue #95) : le moteur de lots et le mur de quota. Un run qui attend la remise à zéro du quota (état `quota` de cadence run) garde
// sa place ; tant qu'un run vu sur une machine attend une heure à venir (ou que le mur déjà noté court encore et qu'une machine ne se lit
// pas), le passage ne lance rien (un lot lancé buterait sur le même mur) ;
// l'heure passée, chaque run demande son tour avant de reprendre (`cadence moteur reprise`) : pas plus de sessions que de places, ni
// au-dessus des seuils de la clé `lancement:`. Tout se lit dans des champs fixes (état du run, sortie de `etat`), jamais dans un texte.
import { dirname } from 'node:path';
import { RafError } from '../plan/plan-types.js';
import { disponibilite } from './lancement.js';
import { quotaRuns } from '../registre/registry.js';
import { trouverMoteur, type ConfigMoteur } from './moteur-config.js';
import { ecrireEtat, journaliser, lireEtat, minutesEntre, prendreVerrou, type EtatMoteur } from './moteur-etat.js';
import { enGraceNonVus, etatMachine, type EtatMachine } from './moteur-machines.js';

/** Une raison du plafond de runs (L1049), pas de la chaleur. */
export const raisonDeRuns = (r: string): boolean => / runs vivants ≥ plafond |^runs vivants non comptés/.test(r);

/** Un run qui attend le quota, et la machine qui le montre. */
export interface Mur {
  /** L'heure de remise à zéro la plus tardive parmi les runs qui attendent (ISO). */
  jusqua: string;
  run?: string;
  machine: string;
}

/** Le mur de quota vu sur les machines lues : le run qui attend l'heure à venir la plus tardive, ou null (personne n'attend, heures passées). */
export function murDeQuota(vues: Map<string, EtatMachine>, now: Date): Mur | null {
  let mur: Mur | null = null;
  for (const [machine, v] of vues) {
    if ('erreur' in v) continue;
    for (const r of v.runs) {
      if (r.fini || !r.quota || Date.parse(r.quota) <= now.getTime()) continue;
      if (!mur || Date.parse(r.quota) > Date.parse(mur.jusqua)) mur = { jusqua: r.quota, machine, ...(r.id ? { run: r.id } : {}) };
    }
  }
  return mur;
}

/**
 * Le mur en vigueur au passage : celui vu sur les machines lues, ou le mur déjà noté à l'état (`etat.quota`, heure ISO) quand une machine
 * ne se lit pas — illisible n'est pas vide : il tient jusqu'à son heure, l'état ne dit pas quelle machine le portait. Sans note : rien d'inventé.
 */
export function murEnVigueur(vues: Map<string, EtatMachine>, p: { now: Date; etat: Pick<EtatMoteur, 'quota'> }): Mur | null {
  const vu = murDeQuota(vues, p.now), note = p.etat.quota;
  const illisible = [...vues].find(([, v]) => 'erreur' in v)?.[0];
  if (illisible === undefined || note === undefined) return vu;
  return Date.parse(note) > Math.max(p.now.getTime(), vu ? Date.parse(vu.jusqua) : 0) ? { jusqua: note, machine: illisible } : vu;
}

/**
 * Le mur relu au registre local juste avant un lancement de plus (un lancement dure jusqu'au délai de la machine : un run a pu buter sur le
 * quota depuis la lecture des machines) ; seulement quand une machine de la clé est `etat: registre`. Les machines à commande ne sont pas relues.
 */
export function murRelu(cfg: ConfigMoteur, home: string, now: Date): Mur | null {
  const m = cfg.machines.find((x) => x.etat.trim() === 'registre');
  if (!m) return null;
  return murDeQuota(new Map([[m.id, { runs: quotaRuns(home).map((q) => ({ id: q.id, projet: q.depot ?? q.repo, quota: q.reprise })) }]]), now);
}

/** « 12:50 UTC », avec le jour quand ce n'est pas celui de `now` (une limite hebdo se lève un autre jour). */
const heureDuMur = (a: string, now: Date): string =>
  `${a.slice(11, 16)} UTC${a.slice(0, 10) === now.toISOString().slice(0, 10) ? '' : ` le ${a.slice(0, 10)}`}`;

/** La raison dite sur chaque machine et au journal : « quota : aucun lancement jusqu'à 12:50 UTC ». */
export const raisonDuMur = (m: Mur, now: Date): string => `quota : aucun lancement jusqu'à ${heureDuMur(m.jusqua, now)}`;

/**
 * Note le mur dans l'état et au journal (type `quota`) : une ligne à son apparition et quand son heure change, rien aux passages suivants ;
 * mur levé : l'état l'oublie. Rend la ligne du passage, ou rien.
 */
export function noterMur(p: { home: string; now: Date; etat: EtatMoteur }, mur: Mur | null): string[] {
  if (!mur) {
    delete p.etat.quota;
    return [];
  }
  if (p.etat.quota === mur.jusqua) return [];
  p.etat.quota = mur.jusqua;
  const cause = raisonDuMur(mur, p.now);
  journaliser(p.home, { a: p.now.toISOString(), type: 'quota', machine: mur.machine, ...(mur.run ? { run: mur.run } : {}), cause });
  return [`${cause} (${mur.run ? `run ${mur.run}` : 'un run'} sur ${mur.machine} attend la remise à zéro)`];
}

/** La réponse à un run qui veut reprendre après la remise à zéro : son tour est venu, ou pourquoi il attend. */
interface Tour {
  accord: boolean;
  raison: string;
}

/**
 * Le tour de reprise du run `id` (L1250), demandé depuis son dépôt `depot` après l'heure de remise à zéro. Sous le verrou du passage : les
 * places de la machine `etat: registre` de la clé `moteur:` (cette machine) sont comptées — runs en cours, lots du moteur en grâce, reprises
 * déjà accordées dont le run n'a pas encore repris — et les seuils de la clé `lancement:` relus (le plafond de runs porte sur ce compte : les
 * runs qui attendent ne tournent pas). Accord : la reprise est notée dans l'état, la suivante la compte. Sans clé `moteur:` ou sans machine
 * `registre`, les places ne sont pas connues ici : accord, la raison le dit. Un passage en cours : attendre.
 */
export function tourDeReprise(depot: string, id: string, o: { env: NodeJS.ProcessEnv; now: Date; home: string }): Tour {
  // seul un run vivant qui attend le quota a un tour : un id inconnu, mort ou en cours n'a ni accord ni refus (code 2 ; le run, lui, reprend
  // sur une réponse non jugée : scripts/tour-reprise.mjs)
  if (!quotaRuns(o.home).some((q) => q.id === id)) throw new RafError(`moteur reprise : aucun run « ${id} » n'attend le quota au registre de cette machine`);
  const cfg = trouverMoteur(depot);
  if (!cfg) return { accord: true, raison: 'aucune clé moteur: au-dessus de ce dépôt, places inconnues' };
  const m = cfg.machines.find((x) => x.etat.trim() === 'registre');
  if (!m) return { accord: true, raison: 'aucune machine « etat: registre » dans la clé moteur:, places de cette machine inconnues' };
  const rendre = prendreVerrou(o.home);
  if (!rendre) return { accord: false, raison: 'un passage du moteur est en cours' };
  try {
    const etat = lireEtat(o.home);
    const vue = etatMachine(m, { cwd: dirname(cfg.file), env: o.env, home: o.home, projets: new Map() });
    if ('erreur' in vue) throw new RafError(`moteur reprise : ${vue.erreur}`);
    const tournent = vue.runs.filter((r) => !r.fini && !r.quota);
    const attendent = new Set(vue.runs.filter((r) => r.quota).map((r) => r.id));
    const enGrace = enGraceNonVus(etat.lances, m.id, vue.runs, { grace: cfg.grace, now: o.now, minutes: minutesEntre }).length;
    // une reprise accordée compte tant que son run n'a pas repris (encore en attente au registre) ; morte ou reprise : oubliée
    const accordees = (etat.reprises ?? []).filter((r) => r.run !== id && attendent.has(r.run) && minutesEntre(r.a, o.now) < cfg.grace);
    const pris = tournent.length + enGrace + accordees.length;
    const refus = pris >= m.places ? `${pris}/${m.places} places prises sur ${m.id}` : seuils(dirname(cfg.file), m.id, pris, o.env);
    etat.reprises = refus ? accordees : [...accordees, { run: id, a: o.now.toISOString() }];
    ecrireEtat(o.home, etat);
    return refus ? { accord: false, raison: refus } : { accord: true, raison: `${pris + 1}/${m.places} places prises sur ${m.id}` };
  } finally {
    rendre();
  }
}

/** Pourquoi les seuils de la clé `lancement:` retiennent une reprise sur `id` qui porte déjà `pris` sessions, ou null (sans clé : rien). */
function seuils(start: string, id: string, pris: number, env: NodeJS.ProcessEnv): string | null {
  const d = disponibilite(start, env, { runs: new Map([[id, { enCours: pris, enGrace: 0 }]]) });
  if (!d) return null;
  if (d.erreur) return `chaleur inconnue : ${d.erreur}`;
  const m = d.machines.find((x) => x.id === id);
  if (!m) return null;
  // le plafond de runs est jugé sur les sessions qui tournent (la sonde peut compter les processus qui attendent)
  if (m.plafondRuns !== undefined && pris >= m.plafondRuns) return `plafond de runs : ${pris} runs vivants ≥ plafond ${m.plafondRuns}`;
  const chaude = m.raisons.filter((r) => !raisonDeRuns(r));
  return chaude.length ? `machine chaude : ${chaude.join(', ')}` : null;
}
