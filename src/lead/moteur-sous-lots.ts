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

/**
 * Un sous-lot qui porte un cas : au plan (`id` ; ouvert ou abandonné, un sous-lot clos ne compte pas, le cas est revenu), en attente, ou à ajouter
 * (`neuf`, ses notes). `textes` : ce qu'il dit, écritures en attente comprises ; `avis` : ceux (revue, second avis) dont un défaut l'a reconnu ici.
 */
interface Connu { titre: string; textes: string[]; avis: Set<boolean>; id?: string; neuf?: string[] }

const uneLigne = (t: unknown): string => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '');
const parent = (r: Pick<Revue, 'lot'>): string => r.lot.split('/')[0]!;

/** Les défauts hors fiche du fichier de revue. */
export const horsFicheDe = (fichier: string): Defaut[] => (existsSync(fichier) ? sousLotsDeRevue(readFileSync(fichier, 'utf8')) : []);

/** Le début du titre d'un sous-lot : le fichier sans ses numéros de ligne (ils bougent d'une passe à l'autre ; le lieu complet est dans la note). */
function tete(r: Pick<Revue, 'lot'>, d: Defaut): string {
  const ou = uneLigne(d.ou).replace(/:\d+(?:[-:]\d+)*/g, '');
  return `Hors fiche de ${parent(r)}${ou ? ` (${ou})` : ''} : `;
}

/** Le scénario entier ; sans scénario, la commande qui le montre. */
const scenario = (d: Defaut): string => uneLigne(d.scenario) || uneLigne(d.preuve);
const titre = (r: Pick<Revue, 'lot'>, d: Defaut): string => `${tete(r, d)}${scenario(d)}`;
/** Vrai pour un défaut du second avis (moteur-revues.ts préfixe ses ids) : son `D1` n'est pas celui de la revue. */
const duSecondAvis = (d: Defaut): boolean => d.id.startsWith('avis2-');

const preuve = (d: Defaut): string => `preuve : ${uneLigne(d.preuve)} ;`;
/** La preuve et ce qu'elle a montré : ce qui reconnaît un cas redit en d'autres mots. */
const montre = (d: Defaut): string => `${preuve(d)} sortie : ${uneLigne(d.sortie)}`;
const formulation = (d: Defaut): string => `scénario : ${scenario(d)}`;

/** La note d'un défaut sur le sous-lot `sous` ; titré en d'autres mots, elle garde aussi les siens. */
const note = (r: Pick<Revue, 'sha' | 'lot'>, d: Defaut, sous: string): string => `défaut ${d.id} de la revue auto ${r.sha.slice(0, 9)} de ${r.lot}, hors de sa fiche${d.ou ? `, ${uneLigne(d.ou)}` : ''} ; `
  + `${montre(d)}${sous === titre(r, d) ? '' : ` ; ${formulation(d)}`}`;

/** `texte` porte-t-il `morceau` en entier, et non comme le début d'un plus long ? `suites` : ce qui peut le suivre dans une note. */
const porte = (texte: string, morceau: string, suites: string[]): boolean => texte.split(morceau).slice(1).some((s) => s === '' || suites.some((x) => s.startsWith(x)));

/** Les sous-lots du lot déjà au plan ou en attente. */
function connus(r: Omit<Revue, 'cli'>): Connu[] {
  const attente = readPending(r.depot).map((w) => w.argv);
  const avis = (t: string): Set<boolean> => new Set(r.horsFiche.filter((d) => titre(r, d) === t).map(duSecondAvis));
  const auPlan = planLoader(r.depot)().lots().filter((l) => l.parent === parent(r) && l.status !== 'done').map((l) => ({
    titre: l.title, id: l.id, avis: avis(l.title),
    textes: [...l.notes.map((n) => n.text), ...attente.filter((a) => a[0] === 'note' && a.includes(l.id)).flat()],
  }));
  const enAttente = attente.flatMap((a) => {
    const t = a[0] === 'add' ? a.find((x) => x.startsWith(`Hors fiche de ${parent(r)} `)) : undefined;
    return t === undefined ? [] : [{ titre: t, textes: a, avis: avis(t) }];
  });
  return [...auPlan, ...enAttente];
}

/**
 * Le sous-lot qui porte déjà ce cas : même titre (fichier et scénario entier) ; sinon, redit en d'autres mots par l'autre avis ou une autre passe, même
 * fichier, même preuve et même sortie. Un avis ne redit pas deux fois : ses deux ids sont deux cas.
 */
function memeCas(tous: Connu[], r: Pick<Revue, 'lot'>, d: Defaut): Connu | undefined {
  return tous.find((c) => c.titre === titre(r, d))
    ?? tous.find((c) => !c.avis.has(duSecondAvis(d)) && c.titre.startsWith(tete(r, d)) && c.textes.some((x) => porte(x, montre(d), [' | ', ' ; scénario : '])));
}

/** `c` dit-il déjà la preuve de ce défaut et, titré en d'autres mots, sa formulation ? */
const dejaDit = (c: Connu, r: Pick<Revue, 'lot'>, d: Defaut): boolean => c.textes.some((x) => x.includes(preuve(d)))
  && (c.titre === titre(r, d) || c.textes.some((x) => porte(x, formulation(d), [' | '])));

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

/**
 * Ce qui manque au plan, relu maintenant : un ajout par cas neuf (ses preuves en note) ; d'un cas qui a déjà son sous-lot, ce qu'il n'en dit pas
 * encore (preuve, formulation), en note ou joint à son ajout en attente. Les ajouts à joindre viennent d'abord : un raf joué applique l'attente.
 */
function gestes(r: Omit<Revue, 'cli'>): Geste[] {
  if (!r.horsFiche.length) return [];
  const tous = connus(r), joints: Geste[] = [], notes: Geste[] = [];
  for (const d of r.horsFiche) {
    const c = memeCas(tous, r, d), sous = c?.titre ?? titre(r, d), texte = note(r, d, sous);
    if (!c) {
      tous.push({ titre: sous, textes: [texte], avis: new Set([duSecondAvis(d)]), neuf: [texte] });
      continue;
    }
    c.avis.add(duSecondAvis(d));
    if (!c.neuf && dejaDit(c, r, d)) continue;
    c.textes.push(texte);
    if (c.neuf) c.neuf.push(texte);
    else if (c.id) notes.push({ titre: sous, args: ['note', c.id, '--', texte] });
    else joints.push({ titre: sous, joindre: texte });
  }
  const neufs = tous.filter((c) => c.neuf);
  const planned = neufs.length ? fenetre(r)?.args ?? [] : [];
  const ajouts = neufs.map((c) => ({ titre: c.titre, args: ['add', '--under', parent(r), ...planned, `--note=${c.neuf!.join(' | ')}`, '--', c.titre] }));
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

/** L'id au plan du sous-lot titré `t`, ouvert ou abandonné. */
const idAuPlan = (lots: Lot[], r: Pick<Revue, 'lot'>, t: string): string | undefined => lots.find((l) => l.parent === parent(r) && l.title === t && l.status !== 'done')?.id;

/** Joue un geste : `id`, le sous-lot écrit au plan ; `attend`, son écriture est en attente ; ni l'un ni l'autre quand il est refusé, la cause gardée. */
function jouer(r: Revue, g: Geste, sansFenetre: string | undefined): { id?: string; attend?: boolean } {
  if ('joindre' in g) return { attend: joindre(r, g.titre, g.joindre) };
  if (g.args[0] === 'add' && sansFenetre) {
    r.refusSousLot = sansFenetre;
    return {};
  }
  const avant = readPending(r.depot).length, x = r.cli('raf', g.args, r.depot, r.env);
  if (x.code !== 0) {
    r.refusSousLot = `raf ${g.args[0]} refusé : ${uneLigne(x.sortie)}`;
    return {};
  }
  const id = idAuPlan(planLoader(r.depot)().lots(), r, g.titre);
  return readPending(r.depot).length > avant ? { attend: true } : { id };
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
    const { id, attend } = jouer(r, g, sansFenetre);
    if (attend) enFile.add(g.titre);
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
