// Les pièces d'un lot (L1187) : les documents que son texte au plan cite (maquette, spec, fiche, revue) et que son dépôt ne contient pas. Le run ne voit
// que le worktree et ses --piece ; vécu le 14-12 : L284 lancé par le moteur sans la maquette ni la spec que son plan citait, arrêté sur une question.
// Le moteur les donne à la commande `lancer` par `{pieces}` (`--piece a --piece b`), ou ne tire pas le lot et dit pourquoi.
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { gitRoot, tryGit } from '../git.js';
import { planLoader } from '../plan/plan-config.js';
import type { Lot } from '../plan/plan-types.js';
import type { MachineMoteur } from './moteur-config.js';
import { SURE } from './moteur-machines.js';

type Texte = Pick<Lot, 'title' | 'goal' | 'cas' | 'notes'>;
const DOCUMENT = /[^/]\.(?:md|markdown|html?|pdf|png|jpe?g|gif|webp|svg|txt)$/i;
/** Ce qui entoure un chemin dans une phrase ; un motif (`docs/*.md`) ou une variable (`$HOME/…`) coupés là ne désignent plus aucun fichier. */
const SEPARE = /[\s«»()[\]{}<>"'`,;|=*$→…]+/;

/** Un chemin de document cité ; `apres` : écrit collé derrière « x: », c'est « spec:~/x.md » ou un chemin d'une autre machine (`dark:/x.md`), on ne sait pas. */
interface Citation {
  chemin: string;
  apres: boolean;
}

/** Le mot sans sa ponctuation finale ni son n° de ligne (« capture.png:12. » → « capture.png »). */
function sansSuffixe(mot: string): string {
  let fin = mot.length;
  while (fin > 0 && '.:!?'.includes(mot[fin - 1]!)) fin--;
  const nu = mot.slice(0, fin);
  const ligne = nu.lastIndexOf(':');
  return ligne >= 0 && /^\d+$/.test(nu.slice(ligne + 1)) ? sansSuffixe(nu.slice(0, ligne)) : nu;
}

/** Les documents que le texte du lot cite, dans l'ordre, une fois chacun ; ni URL, ni ancre, ni n° de ligne. */
function citations(lot: Texte): Citation[] {
  const mots = [lot.title, lot.goal ?? '', ...(lot.cas ?? []), ...lot.notes.map((n) => n.text)].flatMap((t) => t.split(SEPARE)).filter((m) => !m.includes('://'));
  const vus = new Map<string, Citation>();
  for (const mot of mots) {
    const nu = sansSuffixe(mot.split('#')[0]!);
    const chemin = nu.slice(nu.lastIndexOf(':') + 1);
    if (DOCUMENT.test(chemin) && !vus.has(chemin)) vus.set(chemin, { chemin, apres: chemin !== nu });
  }
  return [...vus.values()];
}

const fichier = (f: string): boolean => {
  try {
    return statSync(f).isFile();
  } catch {
    return false;
  }
};

/** Les dossiers où chercher un chemin relatif hors du dépôt : ceux au-dessus de lui, jusqu'au dossier du lead compris. */
function parents(depot: string, lead: string): string[] {
  const l = [];
  for (let d = dirname(depot); d === lead || d.startsWith(`${lead}/`); d = dirname(d)) l.push(d);
  return l;
}

interface Pieces {
  /** Chemins absolus, dans l'ordre où le plan les cite. */
  chemins: string[];
  /** Chemins absolus cités hors du dépôt, sans fichier. */
  absentes: string[];
}

/**
 * Les pièces du lot dont le dépôt est `depot`, `lead` étant le dossier du cadence.yaml qui porte la clé `moteur:`. Un fichier suivi par git dans le dépôt
 * n'en est pas une (le run l'a dans son worktree) ; un fichier du dossier que git ne suit pas en est une. Un chemin relatif se cherche dans le dépôt, puis
 * au-dessus jusqu'à `lead`, puis à côté des pièces déjà trouvées (« maquette-B.html et criteres.md ») ; introuvable, il est ignoré : rien ne dit que c'est
 * un document à joindre (fichier à créer, exemple). Un chemin absolu hors du dépôt sans fichier est `absente`.
 */
export function piecesDuLot(lot: Texte, depot: string, lead: string): Pieces {
  const absentes: string[] = [];
  const vus: string[] = [];
  const relatifs: string[] = [];
  const haut = parents(depot, lead);
  const dedans = (f: string): boolean => f.startsWith(`${depot}/`);
  for (const { chemin: c, apres } of citations(lot)) {
    const abs = c.startsWith('~/') ? join(homedir(), c.slice(2)) : isAbsolute(c) ? resolve(c) : null;
    const f = abs ?? [depot, ...haut].map((d) => resolve(d, c)).find(fichier);
    if (f === undefined) relatifs.push(c);
    else if (fichier(f)) vus.push(f);
    else if (!dedans(f) && !apres) absentes.push(f);
  }
  const voisins = [...new Set(vus.filter((f) => !dedans(f)).map((f) => dirname(f)))];
  vus.push(...relatifs.flatMap((c) => voisins.map((d) => resolve(d, c)).find(fichier) ?? []));
  const suivis = suivisPar(depot, vus.filter(dedans));
  return { chemins: [...new Set(vus)].filter((f) => !suivis.has(f)), absentes };
}

/** Ceux de ces fichiers du dépôt que git suit ; git en échec : tous (rien ne dit qu'ils manqueraient au run). */
function suivisPar(depot: string, fichiers: string[]): Set<string> {
  if (!fichiers.length) return new Set();
  const out = tryGit(depot, ['-c', 'core.quotePath=false', 'ls-files', '--', ...fichiers.map((f) => `:(literal)${relative(depot, f)}`)]);
  return new Set(out === null ? fichiers : out.split('\n').filter(Boolean).map((f) => join(depot, f)));
}

/** Pourquoi le lot ne peut pas partir sur `m` avec ses pièces, ou null. */
export function sansPieces(m: Pick<MachineMoteur, 'id' | 'lancer'>, p: Pieces): string | null {
  if (p.absentes.length) return `cite une pièce introuvable : ${p.absentes.join(', ')}`;
  if (!p.chemins.length) return null;
  const hors = p.chemins.find((f) => !SURE.test(f));
  if (hors) return `cite une pièce au nom non sûr dans une commande (espace, accent…) : ${hors}`;
  if (m.lancer.includes('{pieces}')) return null;
  return `cite des pièces hors de son dépôt (${p.chemins.join(', ')}) et moteur.machines ${m.id} ne les passe pas : ajouter {pieces} à sa commande lancer`;
}

/** Ce qui remplace `{pieces}` : `--piece <chemin>` pour chacune, rien sans pièce (une correction ne reçoit que celles au nom sûr). */
export const optionsPieces = (p: Pieces): string => p.chemins.filter((f) => SURE.test(f)).map((f) => `--piece ${f}`).join(' ');

/** Les pièces du lot `id` du projet de `dir`, plan relu à cet instant (juste avant son lancement) ; plan illisible ou lot absent : aucune. */
export function piecesAuPlan(dir: string, id: string, lead: string): Pieces {
  const depot = resolve(gitRoot(dir) ?? dir);
  let lot: Lot | undefined;
  try {
    lot = planLoader(depot)().lots().find((l) => l.id === id);
  } catch { /* le tirage a déjà lu ce plan ; illisible à cet instant, le run le dira */ }
  return lot ? piecesDuLot(lot, depot, lead) : { chemins: [], absentes: [] };
}
