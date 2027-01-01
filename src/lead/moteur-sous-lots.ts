// L1133 : les défauts hors de la fiche d'un lot, que sa revue a rendus (bloc cadence.sous-lots/1 du fichier de revue, écrit par moteur-revues.ts),
// deviennent des sous-lots au plan : `raf add --under <lot> --note <preuve>` (une sous-tâche, `--parent`, empêcherait raf done du lot). Le moteur les
// crée avec la revue qu'il note, dans le même commit du plan ; ce qui n'a pas pu l'être (banc dû, plan modifié, raf refusé, intégration annulée)
// part en commandes sur la ligne du salon : aucun défaut mis à part par la revue ne disparaît sans être dit.
import { existsSync, readFileSync } from 'node:fs';
import { planLoader } from '../plan/plan-config.js';
import type { Lot } from '../plan/plan.js';
import { readPending } from '../repo/repo-held.js';
import { jourLocal } from './moteur-etat.js';
import { sousLotsDeRevue, type Defaut } from '../../scripts/echanges-ia.mjs';
import { argShell } from '../../scripts/porte-rapide.mjs';
import type { Cli } from './moteur-integration.js';

/** Ce qu'il faut pour ranger les défauts hors fiche d'une revue au plan. `horsFiche` : lus une fois, avec le verdict (le fichier peut changer ensuite). */
interface Revue { depot: string; lot: string; sha: string; horsFiche: Defaut[]; env: NodeJS.ProcessEnv; cli: Cli; refusSousLot?: string }

/** Une écriture de raf qui manque au plan : ses mots, et le titre du sous-lot qu'elle ajoute ou complète. */
interface Geste { args: string[]; titre: string }

const uneLigne = (t: unknown): string => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '');
const parent = (r: Pick<Revue, 'lot'>): string => r.lot.split('/')[0]!;

/** Les défauts hors fiche du fichier de revue. */
export const horsFicheDe = (fichier: string): Defaut[] => (existsSync(fichier) ? sousLotsDeRevue(readFileSync(fichier, 'utf8')) : []);

/**
 * Le titre du sous-lot, qui dit aussi si deux défauts sont le même cas : le fichier sans ses numéros de ligne (ils bougent d'une passe à l'autre ; le
 * lieu complet est dans la note) et le scénario entier ; sans scénario, la commande qui le montre.
 */
function titre(r: Pick<Revue, 'lot'>, d: Defaut): string {
  const ou = uneLigne(d.ou).replace(/:\d+(?:[-:]\d+)*/g, '');
  return `Hors fiche de ${parent(r)}${ou ? ` (${ou})` : ''} : ${uneLigne(d.scenario) || uneLigne(d.preuve)}`;
}

const preuve = (d: Defaut): string => `preuve : ${uneLigne(d.preuve)} ;`;
const note = (r: Pick<Revue, 'sha' | 'lot'>, d: Defaut): string => `défaut ${d.id} de la revue auto ${r.sha.slice(0, 9)} de ${r.lot}, hors de sa fiche${d.ou ? `, ${uneLigne(d.ou)}` : ''} ; `
  + `${preuve(d)} sortie : ${uneLigne(d.sortie)}`;

/** Les écritures en attente (plan tenu par un programme) portent-elles déjà ce défaut, titre et preuve ? */
const enAttente = (attente: string[][], t: string, d: Defaut, id?: string): boolean => attente.some((argv) => argv.some((a) => a.includes(preuve(d)))
  && (argv.includes(t) || (!!id && argv[0] === 'note' && argv.includes(id))));

/** La fenêtre qu'exige `plan.requirePlanned` d'un sous-lot dont le lot n'en a pas ; le moteur n'en choisit pas, le lead l'ajuste. */
function fenetre(r: Omit<Revue, 'cli'>): { refus: string; args: string[] } | null {
  try {
    planLoader(r.depot)().requireWindow({ under: parent(r) });
    return null;
  } catch (e) {
    const jour = r.env.RAF_TODAY ?? jourLocal(new Date().toISOString());
    return { refus: (e as Error).message, args: ['--planned', `${jour}..${jour}`] };
  }
}

/** Le sous-lot du lot qui porte ce cas : ouvert ou abandonné. Un sous-lot clos ne compte pas, le cas est revenu. */
const memeCas = (lots: Lot[], r: Pick<Revue, 'lot'>, t: string): Lot | undefined => lots.find((l) => l.parent === parent(r) && l.title === t && l.status !== 'done');

/** Ce qui manque au plan, relu maintenant : un ajout par cas neuf (ses preuves en note), une note par preuve neuve d'un cas qui a déjà son sous-lot. */
function gestes(r: Omit<Revue, 'cli'>): Geste[] {
  if (!r.horsFiche.length) return [];
  const lots = planLoader(r.depot)().lots(), attente = readPending(r.depot).map((w) => w.argv);
  const neufs = new Map<string, Defaut[]>(), notes: Geste[] = [];
  for (const d of r.horsFiche) {
    const t = titre(r, d), la = memeCas(lots, r, t);
    if (enAttente(attente, t, d, la?.id)) continue;
    if (!la) neufs.set(t, [...(neufs.get(t) ?? []), d]);
    else if (!la.notes.some((n) => n.text.includes(preuve(d)))) notes.push({ args: ['note', la.id, '--', note(r, d)], titre: t });
  }
  const planned = neufs.size ? fenetre(r)?.args ?? [] : [];
  return [...[...neufs].map(([t, ds]) => ({ args: ['add', '--under', parent(r), ...planned, `--note=${ds.map((d) => note(r, d)).join(' | ')}`, '--', t], titre: t })), ...notes];
}

/**
 * Écrit au plan ce qui y manque et rend ce que la ligne du salon en dit. Un refus de raf n'arrête rien : la revue se note quand même, la cause est
 * gardée pour `resteSousLots`, qui donne les commandes.
 */
export function creerSousLots(r: Revue): string {
  const touches = new Set<string>();
  let attente = 0, aFaire: Geste[] = [];
  try {
    aFaire = gestes(r);
  } catch (e) {
    r.refusSousLot = (e as Error).message;
  }
  const sansFenetre = aFaire.length ? fenetre(r)?.refus : undefined;
  for (const { args, titre: t } of aFaire) {
    if (args[0] === 'add' && sansFenetre) {
      r.refusSousLot = sansFenetre;
      continue;
    }
    const avant = readPending(r.depot).length, x = r.cli('raf', args, r.depot, r.env);
    if (x.code !== 0) {
      r.refusSousLot = `raf ${args[0]} refusé : ${uneLigne(x.sortie)}`;
      continue;
    }
    const id = memeCas(planLoader(r.depot)().lots(), r, t)?.id;
    if (readPending(r.depot).length > avant) attente++;
    else if (id) touches.add(id);
  }
  return `${touches.size ? `, hors fiche en sous-lot : ${[...touches].join(', ')}` : ''}${attente ? `, ${attente} sous-lot(s) hors fiche dans le plan en attente (raf attente)` : ''}`;
}

/** Les défauts hors fiche qui ne sont ni au plan ni en attente, une fois l'intégration finie : la cause et les commandes à coller ; vide sans eux. */
export function resteSousLots(r: Omit<Revue, 'cli'>): string {
  let reste: Geste[];
  try {
    reste = gestes(r);
  } catch (e) {
    return ` ; ${r.horsFiche.length} défaut(s) hors fiche non mis en sous-lot (${(e as Error).message})`;
  }
  if (!reste.length) return '';
  const ajuster = reste.some((x) => x.args.includes('--planned')) ? ' (fenêtre --planned à ajuster)' : '';
  return ` ; hors fiche à mettre en sous-lot${r.refusSousLot ? `, ${r.refusSousLot}` : ''}${ajuster} : ${reste.map((x) => `raf ${x.args.map(argShell).join(' ')}`).join(' ; ')}`;
}
