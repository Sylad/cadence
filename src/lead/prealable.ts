// L1129 : le lot que `cadence suivant` (et le moteur de lots) ne tire pas encore, parce qu'il en nomme un autre qui n'est pas clos.
import type { Day } from '../dates.js';
import { retient } from '../plan/audit.js';
import { escapeRe, type Ref } from '../plan/plan-ids.js';
import { isOpen, type Lot } from '../plan/plan.js';

/** Ce que `lotPrealable` lit : les lots du plan, ses références (`plan.refs`), le nom du projet au tour et ceux de tous les projets du tour. */
export interface PlanDuTirage {
  lots: Lot[];
  refs: (text: string) => Ref[];
  today: Day;
  project: string;
  projects: string[];
}

const ID = '[A-Za-z]+\\d+(?:/t\\d+)?';
/** Ce qui lie les ids d'une énumération : « L83 et L84 », « L1 à L83 », « L1 ; `L83` », « L1, puis L83 ». */
const LISTE = `${ID}(?:[\`»")]*(?:\\s*[,;+/&]\\s*|\\s+(?:et|puis|ou|à)\\s+)+[\`«"(]*${ID})*`;

/**
 * Le titre sans les lots d'un AUTRE projet, ceux que son nom précède (« avatar-pandora L83 et L84 », « `avatar-pandora` (L83) ») ou suit (« étude L83
 * de avatar-pandora ») : ce ne sont pas ceux de ce plan. Le nom est celui du dossier, aux capitales près ; un diminutif (« pandora ») n'est déclaré
 * nulle part, son lot se lit donc comme un lot d'ici et la raison du refus dit comment passer outre.
 */
function titreDuProjet(title: string, { project, projects }: PlanDuTirage): string {
  const court = (p: string) => p.slice(p.lastIndexOf('/') + 1);
  const autres = [...new Set(projects.flatMap((p) => [p, court(p)]))].filter((p) => p !== project && p !== court(project));
  if (!autres.length) return title;
  const nom = `(?:${autres.map(escapeRe).join('|')})(?![\\w-])`;
  return title
    .replace(new RegExp(`(?<![\\w/-])(${nom})[\\s:,(\`«»"]+${LISTE}`, 'gi'), '$1')
    .replace(new RegExp(`(?<![\\w/-])${LISTE}[\`»")]*\\s+(?:de\\s+|du\\s+|d['’])(?:projet\\s+)?[\`«"]*${nom}`, 'gi'), '');
}

/** Un lot que `lot` attend, et où il le nomme. */
type Attendu = { id: string; par: 'after:' | 'titre' };

/**
 * Les lots encore ouverts que `lot` nomme dans sa clé `after:` ou dans son titre. Nommer suffit : ce que le titre en dit (« après », « suite de ») n'est
 * pas interprété, seul le statut du lot nommé décide. Une sous-tâche nommée (`L12/t1`) compte par son propre statut. Ni lui-même, ni ses parents :
 * un parent reste ouvert tant que son sous-lot l'est.
 */
function attendus(lot: Lot, p: PlanDuTirage, byId: Map<string, Lot>): Attendu[] {
  const sauf = new Set<string>();
  for (let l: Lot | undefined = lot; l && !sauf.has(l.id); l = l.parent === undefined ? undefined : byId.get(l.parent)) sauf.add(l.id);
  const ouvert = ({ lot: id, task }: Ref): boolean => {
    const dep = byId.get(id);
    const t = dep?.tasks.find((x) => x.id === task);
    return dep !== undefined && !sauf.has(id) && retient(dep, p.today) && (!t || isOpen(t.status));
  };
  return [
    ...lot.after.filter((id) => ouvert({ lot: id })).map((id): Attendu => ({ id, par: 'after:' })),
    ...p.refs(titreDuProjet(lot.title, p)).filter(ouvert).map((r): Attendu => ({ id: r.lot, par: 'titre' })),
  ];
}

/**
 * L1129 : pourquoi un lot attend un lot qu'il nomme et qui n'est pas clos, ou null. Vécu le 10-12 : L1047, « après le lot de code », lancé pendant que
 * L1046 tournait, run perdu. Un lot nommé par le titre qui attend lui-même celui-ci (« Préalable de L892 », L892 ayant `after: [L893]`) ne le retient
 * pas : aucun des deux ne partirait jamais.
 */
export function lotPrealable(lot: Lot, p: PlanDuTirage): string | null {
  const byId = new Map(p.lots.map((l) => [l.id, l]));
  const attendEnRetour = (id: string): boolean => {
    const vus = new Set<string>();
    const suite = [id];
    for (let x = suite.pop(); x !== undefined; x = suite.pop()) {
      if (x === lot.id) return true;
      const l = vus.has(x) ? undefined : byId.get(x);
      vus.add(x);
      if (l) suite.push(...attendus(l, p, byId).map((a) => a.id));
    }
    return false;
  };
  const a = attendus(lot, p, byId).find((x) => x.par === 'after:' || !attendEnRetour(x.id));
  if (!a) return null;
  return a.par === 'after:' ? `${lot.id} attend ${a.id} (after:), pas encore clos au plan`
    : `${lot.id} attend ${a.id}, nommé par son titre et pas encore clos au plan (s'il n'est pas un préalable, lancer ${lot.id} à la main)`;
}
