// Les lots que le moteur ne tire pas, et pourquoi (L1081, L1303) : `horsMoteur` pour ce que dit le plan, `lotsHorsMoteur` pour la ligne de
// `cadence suivant`, `retenuParLeMoteur` pour `raf todo`. Avant L1303 (ticket #105), un lot prêt que le moteur retenait n'était dit nulle part.
import { resolve } from 'node:path';
import { gitRoot } from '../git.js';
import { planLoader } from '../plan/plan-config.js';
import type { Lot } from '../plan/plan-types.js';
import { porteDuTirage } from '../porte/porte-du-lead.js';
import { lireRunsVus } from './finis-vus.js';
import type { TourEntry } from './lead.js';
import { permise, trouverMoteur, type ConfigMoteur } from './moteur-config.js';
import { correctionEnAttente } from './moteur-corrections.js';
import { cleLot, lireEtat, type EtatMoteur, type Lance } from './moteur-etat.js';
import { REFUS_MAX } from './moteur-suivi.js';
import { drawFilter } from './tirage.js';

/** Pourquoi le moteur ne tire jamais ce lot (pur), ou null : lot de banc, travail dans un autre dépôt. */
export function horsMoteur(lot: Pick<Lot, 'title' | 'uses' | 'repos'>): string | null {
  if (lot.uses?.includes('banc') || /^banc\b/i.test(lot.title.trim())) return 'lot de banc : lancé par le lead sur la machine du banc';
  if (lot.repos?.length) return 'travail dans un autre dépôt (repos:) : se lance depuis ce dépôt-là';
  return null;
}

/** Un lot prêt que le moteur ne tirera pas, et pourquoi. */
export interface LotHorsMoteur {
  project: string;
  lot: string;
  reason: string;
}

const heure = (a: string): string => `${a.slice(0, 10)} ${a.slice(11, 16)} UTC`;
const reprendre = (cle: string): string => `cadence moteur oublier ${cle} pour le reprendre`;

/** Le dernier lancement du lot par le moteur (une correction en est un autre). */
const dernier = (etat: EtatMoteur, cle: string): Lance | undefined => etat.lances.filter((l) => cleLot(l.projet, l.lot) === cle).at(-1);

/** Ce que l'état du moteur retient d'un lot fini ou refusé, ou null ; un lancement qui court encore ou dont la correction attend sera suivi d'effet. */
function retenue(etat: EtatMoteur, cle: string): string | null {
  const l = dernier(etat, cle);
  if (l?.fini) {
    const sha = l.integration?.sha;
    return `lancé sur ${l.machine} le ${heure(l.a)}, run fini${sha ? ` et intégré (${sha.slice(0, 9)})` : ', à intégrer'} — ${reprendre(cle)}`;
  }
  if (l) return null;
  return (etat.refus[cle] ?? 0) >= REFUS_MAX ? `lancement refusé ${etat.refus[cle]} fois — ${reprendre(cle)}` : null;
}

interface Vu {
  etat: EtatMoteur;
  cfg: ConfigMoteur;
  /** Les runs finis ou incertains des autres machines (`runsDistants`), `projet:lot` → ce qu'on en sait. */
  finis: Map<string, string>;
  incertains: Map<string, string>;
  /** Les lots dont un run fini gardé a un id : `moteur oublier` les rend tirables (un run fini sans id retient son lot tant que sa machine le montre). */
  avecId: Set<string>;
}

function raisonDe(v: Vu, projet: string, lot: Lot, reglage: string | null): string | null {
  const cle = cleLot(projet, lot.id);
  const l = dernier(v.etat, cle);
  if (l && correctionEnAttente(v.etat, l)) return null;
  const dit = retenue(v.etat, cle);
  if (dit) return dit;
  const fini = v.finis.get(cle);
  if (fini) return `${fini}, à récupérer et intégrer${v.avecId.has(cle) ? ` — ${reprendre(cle)}` : ' (run sans id : il retient le lot tant que sa machine le montre)'}`;
  const incertain = v.incertains.get(cle);
  if (incertain) return incertain;
  if (l) return null; // il tourne, ou vient d'être lancé
  const hors = horsMoteur(lot) ?? reglage;
  if (hors) return hors;
  if (v.cfg.machines.every((m) => !permise(v.cfg, projet, m.id))) return 'moteur.affinite ne lui laisse aucune machine de la clé moteur:';
  const e = v.etat.ecartes?.[cle];
  return e ? `écarté au passage du ${heure(e.a)} : ${e.cause}` : null;
}

/**
 * Les lots prêts des projets du tour que le moteur ne tirera pas, avec la raison, dans l'ordre du tour ; aucun sans clé `moteur:` lisible. Le plan
 * est relu : un lot démarré ou clos depuis le tour n'est plus « prêt ». `attendent` : les lots déjà dits ailleurs dans la sortie (en revue…).
 */
export function lotsHorsMoteur(
  parent: string, entries: TourEntry[], d: Pick<Vu, 'finis' | 'incertains'>, o: { home: string; attendent: { project: string; lot: string }[] },
): LotHorsMoteur[] {
  let cfg: ConfigMoteur | null;
  try {
    cfg = trouverMoteur(parent);
  } catch {
    return []; // clé moteur: illisible, déjà dite (`illisibles`)
  }
  if (!cfg) return [];
  const avecId = new Set([...lireRunsVus(o.home).values()].flatMap((r) => r.runs.filter((x) => x.run).map((x) => x.cle)));
  const v: Vu = { etat: lireEtat(o.home), cfg, ...d, avecId };
  const dits = new Set(o.attendent.map((w) => cleLot(w.project, w.lot)));
  return entries.flatMap((e): LotHorsMoteur[] => {
    const prets = e.prets ?? e.row.free ?? [];
    if (!e.dir || e.row.error || !prets.length) return [];
    const projet = e.row.project;
    try {
      const racine = gitRoot(e.dir) ?? e.dir;
      const plan = new Map(planLoader(racine)().lots().map((l) => [l.id, l]));
      const reglage = porteDuTirage(racine);
      return prets.flatMap((f): LotHorsMoteur[] => {
        const lot = plan.get(f.id);
        if (lot?.status !== 'todo' || dits.has(cleLot(projet, f.id))) return [];
        const filtre = drawFilter(lot, reglage);
        const reason = raisonDe(v, projet, lot, filtre && `écarté par le tirage du projet : ${filtre}`);
        return reason ? [{ project: projet, lot: f.id, reason }] : [];
      });
    } catch {
      return []; // plan illisible ou porte refusée : le projet est déjà dit sauté, avec la cause
    }
  });
}

/** Les lignes de `cadence suivant` pour ces lots. */
export const lignesHorsMoteur = (l: LotHorsMoteur[] | undefined): string[] => (l ?? []).map((x) => `  le moteur ne tirera pas ${x.project}:${x.lot} : ${x.reason}`);

/**
 * L1303 : ce que `raf todo` dit d'un lot que le moteur a lancé (ou refusé deux fois) et ne tirera donc plus : la commande à taper ; null sinon. Un
 * lancement se reconnaît au dépôt où il a été fait, un refus au nom du projet, qui est la fin du chemin de son dépôt.
 */
export function retenuParLeMoteur(home: string, root: string, lot: string): string | null {
  const etat = lireEtat(home);
  const racine = resolve(root);
  const duDepot = (projet: string): boolean => racine.endsWith(`/${projet}`);
  const l = etat.lances.filter((x) => x.lot === lot && (x.depot ? resolve(x.depot) === racine : duDepot(x.projet))).at(-1);
  if (l) {
    const cle = cleLot(l.projet, lot);
    const quand = `le moteur l'a lancé sur ${l.machine} le ${heure(l.a)} et ne le tirera plus`;
    return l.fini ? `${quand} — à taper pour qu'il le reprenne : cadence moteur oublier ${cle}`
      : `${quand} ; son run n'est pas vu fini — une fois ce run arrêté, à taper : cadence moteur oublier ${cle}`;
  }
  const refus = Object.keys(etat.refus).find((k) => etat.refus[k]! >= REFUS_MAX && k.endsWith(`:${lot}`) && duDepot(k.slice(0, k.lastIndexOf(':'))));
  return refus ? `lancement refusé ${etat.refus[refus]} fois, le moteur ne le tirera plus — à taper pour qu'il le reprenne : cadence moteur oublier ${refus}` : null;
}
