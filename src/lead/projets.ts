// L1118 (D-60) : `cadence projets` — les projets du dossier, dans l'ordre priority:, chacun avec son état (en pause, en cours, fini), sans le panneau
// des lots. Lecture seule, sans cache : chaque appel relit le cadence.yaml du dossier et le plan de chaque projet.
import { basename, join } from 'node:path';
import type { Day } from '../dates.js';
import { gitRoot } from '../git.js';
import { planLoader } from '../plan/plan-config.js';
import { RafError } from '../plan/plan-types.js';
import { readYamlKey } from '../config/yaml-keys.js';
import { planFacts, tourProjects, type TourProgress } from './lead.js';

/** `illisible` : le plan du projet n'a pas pu être lu ; `sans lot` : un plan vide (ni fini ni en cours). */
type EtatProjet = 'en pause' | 'en cours' | 'fini' | 'sans lot' | 'illisible';

interface LigneProjet {
  rang: number;
  /** Le nom que donne `lead tour` : le dossier, ou le chemin depuis le dossier à `depth:` 2 et plus. */
  nom: string;
  etat: EtatProjet;
  /** Lots faits, en cours, à faire (abandonnés et récurrents exclus, comme le tour) ; absent d'un projet illisible. */
  lots?: Pick<TourProgress, 'done' | 'doing' | 'todo'>;
  /** Première ligne de l'erreur de lecture du plan ; présent seulement quand `etat` vaut `illisible`. */
  erreur?: string;
}

interface Projets {
  version: 1;
  dossier: string;
  projets: LigneProjet[];
  /** Les noms de `pause:` qui ne désignent aucun projet du dossier (faute de frappe : le projet visé n'est PAS en pause) ; absent sinon. */
  pauseSansProjet?: string[];
  /** Les erreurs du cadence.yaml du dossier (priority:, depth:, pause:) ; absent sans. */
  erreurs?: string[];
  /** pause: n'a pas pu être lu (yaml illisible, ou pas une liste de noms) : aucun projet n'est dit en pause, à tort peut-être ; absent sinon. */
  pauseInconnue?: true;
}

/**
 * La clé `pause:` du cadence.yaml du dossier : les projets mis en pause, par leur nom (celui de `lead tour`, ou le nom de leur dossier).
 * Absente : aucun. Une liste vide est permise (tous relancés). Autre chose qu'une liste de noms est refusé, en nommant le fichier.
 */
function readPause(parent: string): string[] {
  const file = join(parent, 'cadence.yaml');
  const p = readYamlKey(file, 'pause');
  if (p == null) return [];
  if (!Array.isArray(p) || p.some((n) => typeof n !== 'string' || !n.trim())) throw new RafError(`${file} : pause doit être une liste de noms de projets`);
  return p.map((n: string) => n.trim());
}

/**
 * Un projet est en pause quand `pause:` le nomme exactement : son nom du tour (`groupe/shop`) ou le nom de son dossier (`shop`, qui met donc en
 * pause tous les projets de ce nom). Jamais par préfixe, à la différence de priority: : `shop` ne met pas `shop-web` en pause.
 */
const enPause = (p: { dir: string; name: string }, pause: string[]): boolean => pause.some((n) => n === p.name || n === basename(p.dir));

/** L'état d'un projet lisible : la pause d'abord, puis un lot ouvert (à faire ou en cours), sinon fini (au moins un lot fait) ou sans lot. */
function etatDe(progress: Pick<TourProgress, 'done' | 'doing' | 'todo'>, pause: boolean): EtatProjet {
  if (pause) return 'en pause';
  if (progress.doing + progress.todo > 0) return 'en cours';
  return progress.done > 0 ? 'fini' : 'sans lot';
}

const premiereLigne = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split('\n')[0]!;

/** Les projets du dossier, dans l'ordre du tour (priority: puis nom), avec leur état. */
export function projets(parent: string, today: Day, depth?: number): Projets {
  const { errors, projects } = tourProjects(parent, depth);
  let pause: string[] = [], pauseInconnue = false;
  try {
    pause = readPause(parent);
  } catch (e) {
    pauseInconnue = true;
    if (!errors.includes(premiereLigne(e))) errors.push(premiereLigne(e)); // un yaml illisible l'est pour les trois clés : une seule ligne
  }
  const lignes = projects.map((p, i): LigneProjet => {
    const paused = enPause(p, pause);
    try {
      const lots = planLoader(gitRoot(p.dir) ?? p.dir)().lots();
      const { done, doing, todo } = planFacts(lots, today).progress;
      return { rang: i + 1, nom: p.name, etat: etatDe({ done, doing, todo }, paused), lots: { done, doing, todo } };
    } catch (e) {
      // un plan illisible reste « en pause » s'il y est : la pause est un geste de l'humain, lue dans le cadence.yaml du dossier, pas dans le plan
      return { rang: i + 1, nom: p.name, etat: paused ? 'en pause' : 'illisible', erreur: premiereLigne(e) };
    }
  });
  const sansProjet = pause.filter((n) => !projects.some((p) => enPause(p, [n])));
  return {
    version: 1, dossier: parent, projets: lignes,
    ...(sansProjet.length ? { pauseSansProjet: sansProjet } : {}),
    ...(errors.length ? { erreurs: errors } : {}),
    ...(pauseInconnue ? { pauseInconnue: true as const } : {}),
  };
}

const compte = (n: number, mot: string) => `${n} ${mot}`;

/** Le texte de `cadence projets` : une ligne par projet, colonnes alignées, puis les ⚠ du cadence.yaml du dossier. */
export function projetsLignes(p: Projets): string[] {
  const out = [`projets de ${p.dossier} (ordre priority:)`];
  if (p.projets.length === 0) out.push('  aucun projet');
  const large = Math.max(0, ...p.projets.map((l) => l.nom.length));
  const largeEtat = Math.max(0, ...p.projets.map((l) => l.etat.length));
  const largeRang = String(p.projets.length).length;
  for (const l of p.projets) {
    const detail = l.lots
      ? [compte(l.lots.doing, 'en cours'), compte(l.lots.todo, 'à faire'), compte(l.lots.done, l.lots.done > 1 ? 'faits' : 'fait')].join(' · ')
      : `plan illisible : ${l.erreur}`;
    out.push(`  ${String(l.rang).padStart(largeRang)}. ${l.nom.padEnd(large)}  ${l.etat.padEnd(largeEtat)}  ${detail}`);
  }
  for (const n of p.pauseSansProjet ?? []) out.push(`⚠ pause: nomme « ${n} », qui n'est aucun projet du dossier : rien n'est en pause sous ce nom`);
  for (const e of p.erreurs ?? []) out.push(`⚠ ${e}`);
  if (p.pauseInconnue) out.push('⚠ état de pause inconnu : aucun projet n\'est dit en pause tant que pause: n\'est pas lisible');
  return out;
}
