// L1347 : ce que la vue porte pour la page neuve : la place de chaque lot, les totaux, les rivières, la phrase et « À regarder » (docs/salle.md,
// « Places »). Les calculs sont des fonctions pures (salle-lignes.ts, salle-lots.ts, salle-phrases.ts) ; ici, ce qui se garde d'une composition à
// l'autre, pour que la salle au repos ne recompte rien : les lignes rangées par lot, et le plan de chaque projet.
import { basename } from 'node:path';
import { lotEtTache } from '../../scripts/lot-du-plan.mjs';
import { coutsDe, histoireDe, journeeDe, moyennesDe, runsDuJour, tempsDe } from './salle-calculs.js';
import { projetConnu } from './salle-evenements.js';
import { indexerLignes, type Journal, type NomsConnus } from './salle-lignes.js';
import { horsLecture, lotsDeLaSalle, type EntreesLots } from './salle-lots.js';
import { aRegarder, avecPhrases, phraseDe, questionNue } from './salle-phrases.js';
import { runsDesLots, type RunLu, type Runs } from './salle-runs.js';
import type { LotsDuPlan } from './salle-tranche.js';
import type { ChiffresSalle, CoutsSalle, Evenement, HistoireLot, MachineSalle, Moyennes, PasseRun, RunSalle, TempsSalle, VueSalle } from './salle-types.js';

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
  /** L1382 (P6) : les runs passés de chaque machine qui les rend ; un même tableau d'une fois à l'autre n'a pas changé. */
  passes?: ReadonlyMap<string, readonly PasseRun[]>;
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

interface CalculsDuJour { runs: Runs; moyennes: Moyennes | null; temps: TempsSalle; couts: CoutsSalle; duJour: ReturnType<typeof runsDuJour> }

/** Ce qui, d'un run de la vue, change un calcul : pas son dernier signe de vie tant qu'il est en vol. */
const traceDuRun = (r: RunSalle): unknown[] => [r.id, r.projet, r.lot, r.debut, r.statut, r.cout, r.tranche, r.arrete, r.statut === 'vol' ? '' : r.posee ?? r.fin ?? r.dernier, r.passages?.length, r.passages?.at(-1)];

/** L1382 : les calculs sur les runs, refaits quand une ligne, une passe ou un run a changé, et à chaque minute (leurs fenêtres glissent). */
function suiviDesCalculs(): (machines: readonly MachineSalle[], journal: Journal, o: EntreesParcours) => CalculsDuJour {
  let avant: { journal: Journal; passes: (readonly PasseRun[])[]; cle: string; calculs: CalculsDuJour } | null = null;
  return (machines, journal, o) => {
    const { maintenant } = o, hors = (m: MachineSalle) => horsLecture(m, maintenant), lues = o.passes ?? new Map<string, readonly PasseRun[]>(), passes = [...lues.values()];
    const cle = JSON.stringify([Math.floor(maintenant.getTime() / 60_000), [...lues.keys()], machines.map((m) => [m.nom, hors(m) ? m.lu : '', m.runs.map(traceDuRun)])]);
    if (avant && avant.journal === journal && avant.cle === cle && avant.passes.length === passes.length && passes.every((p, i) => p === avant!.passes[i])) return avant.calculs;
    const runs = runsDesLots({ journal, machines, passes: lues, horsLecture: hors, projet: (r) => projetConnu(r.projet, o.noms.connus, o.noms.worktrees, r.lot) });
    const duJour = runsDuJour(runs, journal, maintenant);
    const calculs = { runs, duJour, moyennes: moyennesDe(runs, journal, maintenant), temps: tempsDe(runs, journal, maintenant), couts: coutsDe(duJour, maintenant) };
    avant = { journal, passes, cle, calculs };
    return calculs;
  };
}

/** Les chiffres et les coûts du jour ; le même objet tant que ni les uns ni les autres n'ont changé. */
function suiviDesCouts(): (chiffres: ChiffresSalle, couts: CoutsSalle) => ChiffresSalle {
  let avant: { chiffres: ChiffresSalle; dits: string; tous: ChiffresSalle } | null = null;
  return (chiffres, couts) => {
    const dits = JSON.stringify(couts);
    if (avant?.chiffres !== chiffres || avant.dits !== dits) avant = { chiffres, dits, tous: { ...chiffres, couts } };
    return avant.tous;
  };
}

/** La vue avec ses lots, et l'histoire d'un lot (P15) telle que la dernière vue la sait ; gardés par le serveur d'une composition à l'autre. */
export function suiviDuParcours(): ((v: VueSalle, o: EntreesParcours) => VueSalle) & { histoire: (cle: string) => HistoireLot | null } {
  const journalDe = suiviDesLignes(), plansDe = suiviDesPlans(), calculer = suiviDesCalculs(), avecCouts = suiviDesCouts();
  let derniere: { runs: Runs; journal: Journal; o: EntreesParcours; machines: readonly MachineSalle[] } | null = null;
  const composer = (v: VueSalle, o: EntreesParcours): VueSalle => {
    const { maintenant } = o, journal = journalDe(o.lignes, o.noms), complement = v.complement?.donnees ?? null;
    const { runs, moyennes, temps, couts, duJour } = calculer(v.machines, journal, o);
    derniere = { runs, journal, o, machines: v.machines };
    const lots = lotsDeLaSalle({ maintenant, machines: v.machines, journal, avecSources: o.avecSources, complement, plan: plansDe(o), moyennes });
    const pannes = v.evenements.filter((e) => e.panne);
    const textes = { maintenant, machines: v.machines, journal, lots, pannes, complement: v.complement, chiffres: v.chiffres, noms: o.noms };
    return { ...v, machines: v.machines.map((m) => ({ ...m, runs: m.runs.map(sansQuestionEntiere) })),
      evenements: avecPhrases(v.evenements, v.machines.flatMap((m) => m.runs), journal, o.noms),
      lots: lots.lots, totaux: lots.totaux, rivieres: lots.rivieres, moyennes, temps, journee: journeeDe(v.machines.map((m) => m.nom), duJour, complement),
      ...(v.chiffres ? { chiffres: avecCouts(v.chiffres, couts) } : {}),
      afaire: { ...lots.afaire, ...(complement && v.complement?.lu ? { lue: v.complement.lu } : {}) },
      phrase: phraseDe(textes), regarder: aRegarder(textes) };
  };
  return Object.assign(composer, { histoire: (cle: string) => (derniere ? histoireDuLot(cle, derniere, plansDe(derniere.o)) : null) });
}

/** Ce que dit le run vivant d'un lot : sa question entière et comment le reprendre. */
function ditDuRun(etat: RunLu | undefined, machines: readonly MachineSalle[]): Pick<HistoireLot, 'question' | 'reprendre'> & { demande?: string } {
  const r = etat?.vivant ? machines.find((m) => m.nom === etat.machine)?.runs.find((x) => x.id === etat.id && x.projet === etat.projet) : undefined, question = questionNue(r);
  return { ...(question ? { question } : {}), ...(r?.reprendre ? { reprendre: r.reprendre } : {}), demande: r?.demande };
}

/** P15 : l'histoire d'un lot ; celui que porte une fournée a celle de son porteur, sous son propre nom. */
function histoireDuLot(cle: string, { runs, journal, o, machines }: { runs: Runs; journal: Journal; o: EntreesParcours; machines: readonly MachineSalle[] }, plan: EntreesLots['plan']): HistoireLot | null {
  const suivi = runs.porteurDe(cle) ?? cle, h = histoireDe(suivi, runs, journal, o.maintenant);
  if (!h) return null;
  const i = cle.indexOf(':'), projet = cle.slice(0, i), nom = cle.slice(i + 1), sansLot = nom.startsWith('#'), { etat } = runs.duLot(suivi).at(-1)!;
  const { demande, ...dit } = ditDuRun(etat, machines), auPlan = sansLot ? undefined : plan(projet, nom), lots = etat?.lots ?? [];
  const titre = auPlan?.public ?? auPlan?.title ?? (suivi === cle ? demande : undefined) ?? '';
  return { cle, projet, lot: sansLot ? 'sans lot' : nom, titre, ...dit, ...(lots.length > 1 ? { lots } : {}), ...h };
}
