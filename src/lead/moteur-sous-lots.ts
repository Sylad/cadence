// L1133 : les défauts hors de la fiche d'un lot, que sa revue a rendus (bloc cadence.sous-lots/1 du fichier de revue, écrit par moteur-revues.ts),
// deviennent des sous-lots au plan : `raf add --under <lot> --note <preuve>` (une sous-tâche, `--parent`, empêcherait raf done du lot). Le moteur les
// crée avec la revue qu'il note, dans le même commit du plan ; ce qui n'a pas pu l'être (banc dû, plan modifié, raf refusé, intégration annulée)
// part en commandes sur la ligne du salon : aucun défaut mis à part par la revue ne disparaît sans être dit.
import { existsSync, readFileSync } from 'node:fs';
import { planLoader } from '../plan/plan-config.js';
import type { Lot } from '../plan/plan.js';
import { completePending, readPending } from '../repo/repo-held.js';
import { jourLocal } from './moteur-etat.js';
import { sousLotsDeRevue, type Defaut } from '../../scripts/echanges-ia.mjs';
import { argShell } from '../../scripts/porte-rapide.mjs';
import type { Cli } from './moteur-integration.js';

/** Ce qu'il faut pour ranger les défauts hors fiche d'une revue au plan. `horsFiche` : lus une fois, avec le verdict (le fichier peut changer ensuite). */
interface Revue { depot: string; lot: string; sha: string; horsFiche: Defaut[]; env: NodeJS.ProcessEnv; cli: Cli; refusSousLot?: string }

/**
 * Ce qui manque au plan pour le sous-lot `titre` : une écriture de raf (`args`), ou, quand son `raf add` attend encore (plan tenu), la note à y
 * joindre (`joindre`) : un second `raf add` créerait le même sous-lot deux fois.
 */
type Geste = { titre: string } & ({ args: string[] } | { joindre: string });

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

/**
 * Ce qui manque au plan, relu maintenant : un ajout par cas neuf (ses preuves en note), une note par preuve neuve d'un cas qui a déjà son sous-lot,
 * jointe à son ajout quand il attend encore. Les ajouts à joindre viennent d'abord : un raf joué applique l'attente.
 */
function gestes(r: Omit<Revue, 'cli'>): Geste[] {
  if (!r.horsFiche.length) return [];
  const lots = planLoader(r.depot)().lots(), attente = readPending(r.depot).map((w) => w.argv);
  const neufs = new Map<string, Defaut[]>(), notes: Geste[] = [], joints: Geste[] = [];
  for (const d of r.horsFiche) {
    const t = titre(r, d), la = memeCas(lots, r, t);
    if (enAttente(attente, t, d, la?.id)) continue;
    if (!la && attente.some((a) => a[0] === 'add' && a.includes(t))) joints.push({ titre: t, joindre: note(r, d) });
    else if (!la) neufs.set(t, [...(neufs.get(t) ?? []), d]);
    else if (!la.notes.some((n) => n.text.includes(preuve(d)))) notes.push({ args: ['note', la.id, '--', note(r, d)], titre: t });
  }
  const planned = neufs.size ? fenetre(r)?.args ?? [] : [];
  const ajouts = [...neufs].map(([t, ds]) => ({ args: ['add', '--under', parent(r), ...planned, `--note=${ds.map((d) => note(r, d)).join(' | ')}`, '--', t], titre: t }));
  return [...joints, ...ajouts, ...notes];
}

/** Les mots du `raf add` en attente du sous-lot `t`, `texte` joint à sa note ; null pour toute autre écriture. */
function joint(argv: string[], t: string, texte: string): string[] | null {
  if (argv[0] !== 'add' || !argv.includes(t)) return null;
  const i = argv.findIndex((a) => a === '--note' || a.startsWith('--note='));
  if (i < 0) return ['add', `--note=${texte}`, ...argv.slice(1)];
  const j = argv[i] === '--note' ? i + 1 : i;
  return argv.map((a, k) => (k === j ? `${a} | ${texte}` : a));
}

/** Joint `texte` au `raf add` en attente du sous-lot `t` ; faux, la cause gardée, quand ce n'est pas possible. */
function joindre(r: Revue, t: string, texte: string): boolean {
  try {
    if (completePending(r.depot, (argv) => joint(argv, t, texte))) return true;
    r.refusSousLot = 'raf add en attente appliqué entre-temps';
  } catch (e) {
    r.refusSousLot = (e as Error).message;
  }
  return false;
}

/**
 * Écrit au plan ce qui y manque et rend ce que la ligne du salon en dit. Un refus de raf n'arrête rien : la revue se note quand même, la cause est
 * gardée pour `resteSousLots`, qui donne les commandes.
 */
export function creerSousLots(r: Revue): string {
  const touches = new Set<string>(), enFile = new Set<string>();
  let aFaire: Geste[] = [];
  try {
    aFaire = gestes(r);
  } catch (e) {
    r.refusSousLot = (e as Error).message;
  }
  const sansFenetre = aFaire.length ? fenetre(r)?.refus : undefined;
  for (const g of aFaire) {
    if ('joindre' in g) {
      if (joindre(r, g.titre, g.joindre)) enFile.add(g.titre);
      continue;
    }
    if (g.args[0] === 'add' && sansFenetre) {
      r.refusSousLot = sansFenetre;
      continue;
    }
    const avant = readPending(r.depot).length, x = r.cli('raf', g.args, r.depot, r.env);
    if (x.code !== 0) {
      r.refusSousLot = `raf ${g.args[0]} refusé : ${uneLigne(x.sortie)}`;
      continue;
    }
    const id = memeCas(planLoader(r.depot)().lots(), r, g.titre)?.id;
    if (readPending(r.depot).length > avant) enFile.add(g.titre);
    else if (id) touches.add(id);
  }
  return `${touches.size ? `, hors fiche en sous-lot : ${[...touches].join(', ')}` : ''}${enFile.size ? `, ${enFile.size} sous-lot(s) hors fiche dans le plan en attente (raf attente)` : ''}`;
}

/** Les défauts hors fiche qui ne sont ni au plan ni en attente, une fois l'intégration finie : la cause et les commandes à coller ; vide sans eux. */
export function resteSousLots(r: Omit<Revue, 'cli'>): string {
  let reste: Geste[];
  try {
    reste = gestes(r);
  } catch (e) {
    return ` ; ${r.horsFiche.length} défaut(s) hors fiche non mis en sous-lot (${(e as Error).message})`;
  }
  const cause = r.refusSousLot ? `, ${r.refusSousLot}` : '';
  const commandes = reste.flatMap((g) => ('args' in g ? [g.args] : []));
  // sans commande qui les porte (le raf add attend encore), les notes à joindre sont dites en entier ; les commandes restent en fin de ligne
  const aJoindre = reste.flatMap((g) => ('joindre' in g ? [`sur « ${g.titre} » : ${g.joindre}`] : []));
  const attente = aJoindre.length ? ` ; hors fiche à noter après raf attente appliquer${commandes.length ? '' : cause}, ${aJoindre.join(' ; ')}` : '';
  if (!commandes.length) return attente;
  const ajuster = commandes.some((a) => a.includes('--planned')) ? ' (fenêtre --planned à ajuster)' : '';
  return `${attente} ; hors fiche à mettre en sous-lot${cause}${ajuster} : ${commandes.map((a) => `raf ${a.map(argShell).join(' ')}`).join(' ; ')}`;
}
