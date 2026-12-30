// Revue L1094 (second avis, 12-12) : un run lancé à la main sur une machine de la clé `moteur:`, fini et encore à intégrer, disparaissait du tirage
// dès que la commande d'état de sa machine échouait (sonde SSH coupée) ; son lot, `todo` au plan, était reproposé. Le dernier relevé lu de
// chaque machine est gardé ici ; une machine illisible garde les lots de son dernier relevé.
// Seconde revue (12-12) : plus de verrou. Chaque relevé est un fichier à lui, jamais réécrit (`<CADENCE_HOME>/moteur/runs-vus/<machine>/<instant>-…json`),
// et le relevé gardé est celui dont la lecture a commencé le plus tard. Avant, un fichier unique sous verrou : de deux tirages qui se chevauchaient,
// celui qui voyait le run fini abandonnait son écriture quand l'autre tenait le verrou, et la reprise simultanée d'un verrou mort perdait un relevé.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Un run vu sur une machine : la clé `projet:lot`, ce qu'en dit le tirage, l'id du run s'il en a un ; `enCours` : il n'était pas fini à ce relevé ;
 * `question` (revue L1120) : il attend une réponse (la bande du HUD ne le compte pas parmi ce qui tourne).
 */
export interface RunVuGarde {
  cle: string;
  /** L1346 : tous les lots d'une fournée, porteur (celui de `cle`) en premier ; absent d'un run d'un seul lot. */
  lots?: string[];
  quoi: string;
  run?: string;
  /** Le début du run, quand il est connu (L1290). */
  debut?: string;
  enCours?: true;
  question?: true;
}

/** Le dernier relevé lu d'une machine : quand sa lecture a commencé (ISO), et les lots de ses runs. */
interface Releve {
  lu: string;
  runs: RunVuGarde[];
}

const dossier = (home: string): string => join(home, 'moteur', 'runs-vus');
/** Le dossier d'une machine : son id encodé derrière un préfixe (jamais « .. », jamais un séparateur). */
const dossierMachine = (home: string, machine: string): string => join(dossier(home), `m-${encodeURIComponent(machine)}`);
const NOM = /^(\d+)-.+\.json$/;
/** Les fichiers de relevé d'un dossier, du plus récent (instant du début de lecture, puis nom) au plus ancien ; dossier absent : aucun. */
function fichiers(dir: string): string[] {
  let noms: string[];
  try {
    noms = readdirSync(dir);
  } catch {
    return [];
  }
  const instant = (n: string): number => Number(NOM.exec(n)![1]);
  return noms.filter((n) => NOM.test(n)).sort((a, b) => instant(b) - instant(a) || (a < b ? 1 : a > b ? -1 : 0));
}

/** Retire un fichier s'il est là ; ne lève jamais (dossier en lecture seule, chemin qui n'est pas un dossier). */
const retirer = (f: string): void => {
  try {
    rmSync(f, { force: true });
  } catch { /* le fichier reste : un relevé plus ancien n'est jamais préféré au plus récent */ }
};

const absent = (e: unknown): boolean => (e as NodeJS.ErrnoException)?.code === 'ENOENT';

/**
 * Le relevé le plus récent d'un dossier de machine, ou null. Un fichier listé puis retiré avant d'être lu (un écrivain plus récent vient de faire
 * le ménage) fait relire la liste : le lecteur ne conclut jamais « aucun relevé » d'une liste périmée. Un fichier illisible est passé.
 */
function dernier(dir: string): Releve | null {
  for (let essai = 0; essai < 5; essai++) {
    const lus = premierLu(dir);
    if (lus !== 'disparu') return lus;
  }
  return null;
}

/** Le premier relevé lisible de la liste, du plus récent au plus ancien ; null : aucun ; 'disparu' : un fichier listé n'est plus là, la liste est périmée. */
function premierLu(dir: string): Releve | null | 'disparu' {
  for (const f of fichiers(dir)) {
    const r = lire(join(dir, f));
    if (r !== null) return r;
  }
  return null;
}

/** Un fichier de relevé : son relevé, null s'il est illisible, 'disparu' s'il n'est plus là. */
function lire(file: string): Releve | null | 'disparu' {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8')) as Releve;
    return typeof r?.lu === 'string' && Array.isArray(r.runs) ? r : null;
  } catch (e) {
    return absent(e) ? 'disparu' : null;
  }
}

/** Les relevés gardés, machine → relevé le plus récent ; absent ou illisible : aucun. */
export function lireRunsVus(home: string): Map<string, Releve> {
  let machines: string[];
  try {
    machines = readdirSync(dossier(home));
  } catch {
    return new Map();
  }
  return new Map(machines.filter((d) => d.startsWith('m-')).flatMap((d): [string, Releve][] => {
    const r = dernier(join(dossier(home), d));
    try {
      return r ? [[decodeURIComponent(d.slice(2)), r]] : [];
    } catch {
      return [];
    }
  }));
}

/**
 * Le ménage d'un dossier de machine : les relevés plus anciens que le plus récent lisible sont retirés. Revue L1120 : un fichier illisible (coupé, mal
 * formé) est retiré aussi ; avant, plus récent que tout relevé, il restait le seul gardé et chaque relevé neuf était retiré aussitôt écrit.
 */
function menage(dir: string): void {
  let garde = false;
  for (const f of fichiers(dir)) {
    const lu = garde ? null : lire(join(dir, f));
    if (lu === 'disparu') continue;
    if (garde || lu === null) retirer(join(dir, f));
    else garde = true;
  }
}

/**
 * Garde les relevés `releves` (machine → relevé lu ce passage), chacun dans un fichier neuf posé d'un coup (écrit à côté, puis renommé) : une
 * lecture lente qui finit après une plus récente ne l'écrase pas (le plus récent par le début de lecture est le relevé gardé, quel que soit l'ordre
 * des écritures), et deux écrivains simultanés ne s'attendent ni ne se perdent. Les fichiers plus anciens que le relevé gardé sont retirés. Rend
 * false quand un relevé n'a pas pu être écrit (disque plein, dossier en lecture seule) : le relevé gardé reste celui d'avant.
 */
export function garderRunsVus(home: string, releves: Map<string, Releve>): boolean {
  let ok = true;
  for (const [machine, r] of releves) {
    const instant = Date.parse(r.lu);
    if (Number.isNaN(instant)) continue;
    const dir = dossierMachine(home, machine);
    const nom = `${instant}-${process.pid}-${randomBytes(4).toString('hex')}`;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${nom}.tmp`), `${JSON.stringify(r)}\n`);
      renameSync(join(dir, `${nom}.tmp`), join(dir, `${nom}.json`));
    } catch {
      ok = false;
      retirer(join(dir, `${nom}.tmp`));
      continue;
    }
    menage(dir);
  }
  return ok;
}
