// L1347 : ce que la vue porte pour la page neuve : la place de chaque lot, les totaux, les rivières, la phrase et « À regarder » (docs/salle.md,
// « Places »). Les calculs sont des fonctions pures (salle-lignes.ts, salle-lots.ts, salle-phrases.ts) ; ici, ce qui se garde d'une composition à
// l'autre, pour que la salle au repos ne recompte rien : les lignes rangées par lot, et le plan de chaque projet.
import { basename } from 'node:path';
import { lotEtTache } from '../../scripts/lot-du-plan.mjs';
import { indexerLignes, type Journal, type NomsConnus } from './salle-lignes.js';
import { lotsDeLaSalle, type EntreesLots } from './salle-lots.js';
import { aRegarder, avecPhrases, phraseDe } from './salle-phrases.js';
import type { LotsDuPlan } from './salle-tranche.js';
import type { Evenement, RunSalle, VueSalle } from './salle-types.js';

/** Un plan est relu au plus toutes les 10 s : en prendre l'empreinte à chaque composition (2 s) lirait tous ses fichiers pour rien. */
const PLAN_MS = 10_000;

export interface EntreesParcours {
  /** Les lignes de chaque lecture, ici et ailleurs : un même tableau d'une fois à l'autre n'a pas changé. */
  lignes: readonly (readonly Evenement[])[];
  avecSources: boolean;
  noms: NomsConnus;
  /** Les dossiers des projets. */
  projets: readonly string[];
  lirePlan: (dir: string) => LotsDuPlan | null;
  maintenant: Date;
}

/** Les lignes rangées par lot, gardées tant que les mêmes tableaux et les mêmes noms reviennent. */
function suiviDesLignes(): (lignes: EntreesParcours['lignes'], noms: NomsConnus) => Journal {
  let avant: EntreesParcours['lignes'] = [], cle = '', journal: Journal | null = null;
  return (lignes, noms) => {
    const neuve = JSON.stringify([noms.connus, noms.machines, [...(noms.worktrees ?? [])]]);
    if (journal && neuve === cle && avant.length === lignes.length && lignes.every((l, i) => l === avant[i])) return journal;
    avant = lignes; cle = neuve;
    journal = indexerLignes(lignes.flat(), noms);
    return journal;
  };
}

/** Ce que les plans disent des lots ; deux dossiers du même nom : on ne devine pas lequel est le projet. */
function suiviDesPlans(): (o: Pick<EntreesParcours, 'projets' | 'lirePlan' | 'maintenant'>) => EntreesLots['plan'] {
  const lus = new Map<string, { t: number; lots: LotsDuPlan | null }>();
  return ({ projets, lirePlan, maintenant }) => {
    const t = maintenant.getTime(), dossiers = new Map<string, string | null>();
    for (const d of projets) dossiers.set(basename(d), dossiers.has(basename(d)) ? null : d);
    const lotsDe = (dir: string): LotsDuPlan | null => {
      const avant = lus.get(dir);
      if (avant && Math.abs(t - avant.t) < PLAN_MS) return avant.lots;
      const lots = lirePlan(dir);
      lus.set(dir, { t, lots });
      return lots;
    };
    return (projet, lot) => {
      const dir = dossiers.get(projet), lots = dir ? lotsDe(dir) : null, trouve = lots ? lotEtTache((id) => lots.get(id), lot) : undefined;
      if (!trouve) return undefined;
      const { lot: l, tache } = trouve;
      return tache ? { title: tache.title, status: tache.status } : { title: l.title, status: l.status, ...(l.public ? { public: l.public } : {}) };
    };
  };
}

/** P5 : la question entière va dans « À regarder », pas dans les runs de la vue. */
function sansQuestionEntiere(r: RunSalle): RunSalle {
  if (r.questionEntiere === undefined) return r;
  const sans = { ...r };
  delete sans.questionEntiere;
  return sans;
}

/** La vue avec ses lots ; gardé par le serveur d'une composition à l'autre. */
export function suiviDuParcours(): (v: VueSalle, o: EntreesParcours) => VueSalle {
  const journalDe = suiviDesLignes(), plansDe = suiviDesPlans();
  return (v, o) => {
    const { maintenant } = o, journal = journalDe(o.lignes, o.noms), complement = v.complement?.donnees ?? null, moyennes = null;
    const lots = lotsDeLaSalle({ maintenant, machines: v.machines, journal, avecSources: o.avecSources, complement, plan: plansDe(o), moyennes });
    const pannes = v.evenements.filter((e) => e.panne);
    const textes = { maintenant, machines: v.machines, journal, lots, pannes, complement: v.complement, chiffres: v.chiffres, noms: o.noms };
    return { ...v, machines: v.machines.map((m) => ({ ...m, runs: m.runs.map(sansQuestionEntiere) })),
      evenements: avecPhrases(v.evenements, v.machines.flatMap((m) => m.runs), journal, o.noms),
      lots: lots.lots, totaux: lots.totaux, rivieres: lots.rivieres, moyennes,
      afaire: { ...lots.afaire, ...(complement && v.complement?.lu ? { lue: v.complement.lu } : {}) },
      phrase: phraseDe(textes), regarder: aRegarder(textes) };
  };
}
