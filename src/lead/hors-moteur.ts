// Les lots que le moteur ne tire pas, et pourquoi (L1081, L1303) : `horsMoteur` pour ce que dit le plan, `lotsHorsMoteur` pour la ligne de
// `cadence suivant`, `retenuParLeMoteur` pour `raf todo`. Avant L1303 (ticket #105), un lot prêt que le moteur retenait n'était dit nulle part.
import { dirname, resolve } from 'node:path';
import { gitRoot } from '../git.js';
import { planLoader } from '../plan/plan-config.js';
import type { Lot } from '../plan/plan-types.js';
import { runOfPastPass } from '../plan/recurring.js';
import { porteDuTirage } from '../porte/porte-du-lead.js';
import { runsInscrits } from '../registre/registry.js';
import { lireRunsVus } from './finis-vus.js';
import type { TourEntry } from './lead.js';
import { permise, trouverMoteur, type ConfigMoteur } from './moteur-config.js';
import { correctionEnAttente } from './moteur-corrections.js';
import { cleLot, lireEtat, nomAuMoteur, type EtatMoteur, type Lance } from './moteur-etat.js';
import { REFUS_MAX } from './moteur-suivi.js';
import type { Fini } from './runs-distants.js';
import type { Ailleurs } from './suivant-runs.js';
import { drawFilter } from './tirage.js';

/** Ce qu'un lot récurrent dit de son passage clos (`runOfPastPass`). */
type Passe = Parameters<typeof runOfPastPass>[0];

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

/** Le dossier d'où partent ces noms : celui du dernier passage ; état d'avant, celui de la clé `moteur:` au-dessus de `dir` ; inconnu : null. */
function dossierDuMoteur(etat: EtatMoteur, dir: string): string | null {
  if (etat.dossier) return etat.dossier;
  try {
    const cfg = trouverMoteur(dir);
    return cfg ? dirname(cfg.file) : null;
  } catch {
    return null; // clé moteur: illisible, dite par `cadence suivant`
  }
}

/**
 * Le dernier lancement par le moteur sous ce nom (une correction en est un autre), dans le dépôt `racine` quand il note le sien ; avec `lot` (L1290),
 * fini dans un passage clos d'un lot récurrent, il ne compte plus.
 */
const dernier = (etat: EtatMoteur, cle: string, racine: string, lot?: Passe): Lance | undefined => etat.lances
  .filter((l) => cleLot(l.projet, l.lot) === cle && (!l.depot || resolve(l.depot) === racine) && !(l.fini && runOfPastPass(lot, l.a))).at(-1);

/** Ce que l'état du moteur retient d'un lot fini ou refusé, ou null ; un lancement qui court encore ou dont la correction attend sera suivi d'effet. */
function retenue(etat: EtatMoteur, cle: string, l: Lance | undefined): string | null {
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
  finis: Map<string, Fini[]>;
  incertains: Map<string, string>;
  /** projet → ses runs en cours hors du registre local (`runsDistants`). */
  ailleurs: Ailleurs;
  /** Les lots dont un run fini gardé a un id : `moteur oublier` les rend tirables (un run fini sans id retient son lot tant que sa machine le montre). */
  avecId: Set<string>;
}

/** Les lots du dépôt `racine` qu'un run de cette machine sert : en session ou en attente du quota (registre local, que `ailleurs` ne porte pas). */
function lotsQuiTournentIci(home: string, racine: string): Set<string | undefined> {
  const { sessions, attentes } = runsInscrits(home);
  const ici = resolve(racine);
  return new Set([...sessions, ...attentes].filter((r) => [r.repo, r.depot].some((d) => d && resolve(d) === ici)).map((r) => r.lot));
}

/** Ce que les machines disent d'un lot dont aucun run ne tourne : fini, à récupérer, ou incertain ; null : elles n'en disent rien. */
function desRuns(v: Vu, cle: string, lot: Lot): string | null {
  const fini = (v.finis.get(cle) ?? []).filter((f) => !runOfPastPass(lot, f.debut)).at(-1)?.quoi;
  if (fini) return `${fini}, à récupérer et intégrer${v.avecId.has(cle) ? ` — ${reprendre(cle)}` : ' (run sans id : il retient le lot tant que sa machine le montre)'}`;
  return v.incertains.get(cle) ?? null;
}

/** Pourquoi le moteur ne tirera pas un lot qu'il n'a ni lancé ni refusé : le plan, le réglage du projet, l'affinité, le dernier passage. */
function raisonSansLancement(v: Vu, projet: string, lot: Lot, o: { reglage: string | null; ecarte: { a: string; cause: string } | undefined }): string | null {
  const hors = horsMoteur(lot) ?? o.reglage;
  if (hors) return hors;
  if (v.cfg.machines.every((m) => !permise(v.cfg, projet, m.id))) return 'moteur.affinite ne lui laisse aucune machine de la clé moteur:';
  return o.ecarte ? `écarté au passage du ${heure(o.ecarte.a)} : ${o.ecarte.cause}` : null;
}

/** `racine` : le dépôt du lot ; `tourne` : un run du lot est en cours, ici ou sur une machine. */
function raisonDe(v: Vu, projet: string, lot: Lot, o: { racine: string; reglage: string | null; tourne: boolean }): string | null {
  const cle = cleLot(projet, lot.id);
  const l = dernier(v.etat, cle, o.racine, lot);
  // ce nom n'a de lancement que dans un autre dépôt (le moteur passait d'un autre dossier) : ce que l'état et les machines disent de lui est à l'autre
  const aUnAutre = !dernier(v.etat, cle, o.racine) && v.etat.lances.some((x) => cleLot(x.projet, x.lot) === cle);
  if (l && correctionEnAttente(v.etat, l)) return null;
  // un run du lot tourne (correction, relance, à la main) : ni ce que l'état retient ni un run fini d'avant ne disent rien de lui, rien n'est à oublier
  if (o.tourne) return aUnAutre ? null : v.incertains.get(cle) ?? null;
  const dit = aUnAutre ? null : retenue(v.etat, cle, l) ?? desRuns(v, cle, lot);
  if (dit) return dit;
  if (l) return null; // il tourne, ou vient d'être lancé
  return raisonSansLancement(v, projet, lot, { reglage: o.reglage, ecarte: aUnAutre ? undefined : v.etat.ecartes?.[cle] });
}

/**
 * Les lots prêts des projets du tour que le moteur ne tirera pas, avec la raison, dans l'ordre du tour ; aucun sans clé `moteur:` lisible. Le plan
 * est relu : un lot démarré ou clos depuis le tour n'est plus « prêt ». `attendent` : les lots déjà dits ailleurs dans la sortie (en revue…).
 */
export function lotsHorsMoteur(
  parent: string, entries: TourEntry[], d: Pick<Vu, 'finis' | 'incertains' | 'ailleurs'>, o: { home: string; attendent: { project: string; lot: string }[] },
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
  const dossier = v.etat.dossier ?? dirname(cfg.file);
  const dits = new Set(o.attendent.map((w) => cleLot(w.project, w.lot)));
  return entries.flatMap((e): LotHorsMoteur[] => {
    const prets = e.prets ?? e.row.free ?? [];
    if (!e.dir || e.row.error || !prets.length) return [];
    // `projet` : le nom du tour, celui des lignes affichées ; l'état et les machines se lisent sous le nom que le moteur lui donne
    const projet = e.row.project;
    const nom = nomAuMoteur(dossier, e.dir);
    try {
      const racine = gitRoot(e.dir) ?? e.dir;
      const plan = new Map(planLoader(racine)().lots().map((l) => [l.id, l]));
      const reglage = porteDuTirage(racine);
      const ici = lotsQuiTournentIci(o.home, racine);
      const ailleurs = v.ailleurs.get(nom) ?? [];
      return prets.flatMap((f): LotHorsMoteur[] => {
        const lot = plan.get(f.id);
        if (lot?.status !== 'todo' || dits.has(cleLot(projet, f.id))) return [];
        const filtre = drawFilter(lot, reglage);
        const tourne = ici.has(lot.id) || ailleurs.some((r) => r.lot === lot.id);
        const reason = raisonDe(v, nom, lot, { racine: resolve(racine), reglage: filtre && `écarté par le tirage du projet : ${filtre}`, tourne });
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
 * lancement se reconnaît au dépôt où il a été fait ; sans dépôt noté, comme un refus, au nom exact que le moteur donne au projet (`nomAuMoteur`) :
 * dossier du moteur inconnu, aucune commande n'est conseillée d'après un nom.
 */
export function retenuParLeMoteur(home: string, root: string, lot: string, passe?: Passe): string | null {
  const etat = lireEtat(home);
  const racine = resolve(root);
  const dossier = dossierDuMoteur(etat, racine);
  const sienne = dossier === null ? null : cleLot(nomAuMoteur(dossier, racine), lot);
  const l = etat.lances.filter((x) => x.lot === lot && (x.depot ? resolve(x.depot) === racine : cleLot(x.projet, x.lot) === sienne)
    && !(x.fini && runOfPastPass(passe, x.a))).at(-1);
  if (l) {
    const cle = cleLot(l.projet, lot);
    const quand = `le moteur l'a lancé sur ${l.machine} le ${heure(l.a)} et ne le tirera plus`;
    return l.fini ? `${quand} — à taper pour qu'il le reprenne : cadence moteur oublier ${cle}`
      : `${quand} ; son run n'est pas vu fini — une fois ce run arrêté, à taper : cadence moteur oublier ${cle}`;
  }
  const refus = sienne === null ? 0 : etat.refus[sienne] ?? 0;
  return refus >= REFUS_MAX ? `lancement refusé ${refus} fois, le moteur ne le tirera plus — à taper pour qu'il le reprenne : cadence moteur oublier ${sienne}` : null;
}
