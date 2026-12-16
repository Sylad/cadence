// L1186 (D-69, D-70) : le compteur du jour d'un dossier lead — « aujourd'hui : livrés N · clos M · poussés K · en correction C », et les lots conformes
// qui attendent un push. Une seule définition, lue par `cadence lead jour` (la bande cadence-hud l'appelle) et par la salle des machines (son en-tête) :
// les deux disent les mêmes chiffres. Rien n'y est propre à une machine ni à un dossier ; aucun accès réseau (le distant est la référence locale
// `origin/…`, telle que le dernier fetch ou push l'a laissée). Méthode : docs/lead.md#lead-jour.
import { basename, relative, sep } from 'node:path';
import type { Day } from '../dates.js';
import { gitRoot, readCommits, resolveCommit, tryGit, type Commit } from '../git.js';
import { planLoader } from '../plan/plan-config.js';
import { subjectRefs } from '../plan/link.js';
import { isNonConformingVerdict } from '../plan/verdict.js';
import { isOpen, type Lot, type Ref } from '../plan/plan.js';
import { findProjects, isProject, readDepth } from './lead.js';

/** Les commits du distant relus pour dire un lot clos poussé : ceux des 30 derniers jours (date de commit, qu'un rebase rafraîchit). */
const FENETRE_POUSSES_JOURS = 30;

export interface JourProjet {
  projet: string;
  /** Lots que le plan dit livrés aujourd'hui (`delivered.date`, écrit par `cadence deliver` ou `--constat`). */
  livres: string[];
  /** Lots clos aujourd'hui (`done`, `finished` du jour ; récurrents exclus). */
  clos: string[];
  /** Parmi les clos du jour : ceux dont un commit de travail est sur la branche distante, et aucun ne l'attend encore. */
  pousses: string[];
  /** Lots ouverts dont la dernière revue de code ou UX est non conforme. */
  enCorrection: string[];
  /** Lots clos (tout jour) dont un commit de travail est sur la branche locale et pas encore sur le distant. */
  aPousser: string[];
  /** La branche distante lue (`origin/main`) ; null sans distant connu : poussés et à pousser y restent vides. */
  distant: string | null;
  /** Le projet n'a pas pu être lu (plan illisible) : il ne compte pour rien, et le dit. */
  erreur?: string;
}

export interface CompteurJour {
  jour: Day;
  dossier: string;
  livres: number;
  clos: number;
  pousses: number;
  enCorrection: number;
  aPousser: number;
  /** Projets illisibles : leur part n'est pas comptée (la bande et la salle le disent, jamais un zéro muet). */
  illisibles: number;
  projets: JourProjet[];
}

/** Un commit d'entretien du plan (« plan: L3 clos ») ou du registre n'est le travail d'aucun lot : il ne dit ni poussé ni à pousser. */
const ENTRETIEN = /^(?:plan|registre)!?(?:\s*\([^)]*\))?\s*:/i;

/** Les lots qu'un commit de travail cite (même règle que `raf commits`, link.ts) ; aucun pour un commit d'entretien. */
function lotsCites(c: Commit, refsOf: (text: string) => Ref[]): Set<string> {
  if (ENTRETIEN.test(c.subject)) return new Set();
  return new Set(subjectRefs(c.subject, refsOf).refs.map((r) => r.lot));
}

/**
 * La branche distante de référence, lue sans réseau : `refs/remotes/origin/HEAD` (posée par clone ou `git remote set-head`), sinon origin/main,
 * puis origin/master ; null sans distant. La branche locale comparée : celle du même nom quand elle existe, sinon HEAD.
 */
function branches(root: string): { distant: string; locale: string } | null {
  const head = tryGit(root, ['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']);
  const distant = head && resolveCommit(root, `refs/remotes/${head}`) ? head
    : ['origin/main', 'origin/master'].find((b) => resolveCommit(root, `refs/remotes/${b}`) !== null) ?? null;
  if (!distant) return null;
  const nom = distant.slice(distant.indexOf('/') + 1);
  return { distant, locale: resolveCommit(root, `refs/heads/${nom}`) ? `refs/heads/${nom}` : 'HEAD' };
}

/** Le compte d'un projet ; une erreur de lecture du plan le rend illisible (ses comptes vides), jamais une exception. */
export function jourDuProjet(dir: string, today: Day, projet = basename(dir)): JourProjet {
  const vide: JourProjet = { projet, livres: [], clos: [], pousses: [], enCorrection: [], aPousser: [], distant: null };
  let lots: Lot[], refsOf: (text: string) => Ref[], root: string;
  try {
    root = gitRoot(dir) ?? dir;
    const plan = planLoader(root)();
    lots = plan.lots();
    refsOf = plan.refs;
  } catch (e) {
    return { ...vide, erreur: (e instanceof Error ? e.message : String(e)).split('\n')[0]! };
  }
  const out: JourProjet = { ...vide };
  const compte = lots.filter((l) => l.every === undefined);
  out.livres = compte.filter((l) => l.delivered?.date === today).map((l) => l.id);
  const closAujourdhui = compte.filter((l) => l.status === 'done' && l.finished === today);
  out.clos = closAujourdhui.map((l) => l.id);
  const nonConforme = (v: { verdict: string } | undefined) => v !== undefined && isNonConformingVerdict(v.verdict);
  out.enCorrection = compte.filter((l) => isOpen(l.status) && (nonConforme(l.review) || nonConforme(l.ux))).map((l) => l.id);

  const b = branches(root);
  if (!b) return out;
  out.distant = b.distant;
  const citesPar = (commits: Commit[]) => {
    const s = new Set<string>();
    for (const c of commits) for (const id of lotsCites(c, refsOf)) s.add(id);
    return s;
  };
  // en attente : sur la branche locale, pas sur le distant (plage entière, bornée par l'écart) ; poussés : sur le distant, dans la fenêtre
  const enAttente = citesPar(readCommits(root, { range: `refs/remotes/${b.distant}..${b.locale}` }));
  const surDistant = citesPar(readCommits(root, { range: `refs/remotes/${b.distant}`, since: `${FENETRE_POUSSES_JOURS} days ago` }));
  out.aPousser = compte.filter((l) => l.status === 'done' && !nonConforme(l.review) && !nonConforme(l.ux) && enAttente.has(l.id)).map((l) => l.id);
  out.pousses = closAujourdhui.filter((l) => surDistant.has(l.id) && !enAttente.has(l.id)).map((l) => l.id);
  return out;
}

/** Les projets du dossier, comme le tour : sous-dossiers jusqu'à `depth:` (un seul niveau si la clé est illisible), ou le dossier seul s'il est un projet. */
function projetsDe(parent: string): { dir: string; nom: string }[] {
  let depth = 1;
  try { depth = readDepth(parent); } catch { /* le tour dit déjà la clé invalide : un niveau */ }
  const dirs = findProjects(parent, depth);
  if (dirs.length === 0) return isProject(parent) ? [{ dir: parent, nom: basename(parent) }] : [];
  return dirs.map((dir) => ({ dir, nom: relative(parent, dir).split(sep).join('/') }));
}

/** Le compteur du jour d'un dossier (celui du lead : findLeadDir) : la somme de ses projets ; un même id dans deux projets compte deux fois. */
export function compteurDuJour(parent: string, today: Day): CompteurJour {
  const projets = projetsDe(parent).map((p) => jourDuProjet(p.dir, today, p.nom));
  const somme = (k: 'livres' | 'clos' | 'pousses' | 'enCorrection' | 'aPousser') => projets.reduce((n, p) => n + p[k].length, 0);
  return {
    jour: today, dossier: parent,
    livres: somme('livres'), clos: somme('clos'), pousses: somme('pousses'), enCorrection: somme('enCorrection'), aPousser: somme('aPousser'),
    illisibles: projets.filter((p) => p.erreur !== undefined).length,
    projets,
  };
}

/** La ligne du compteur, la même dans `lead jour`, la bande et la salle : les quatre chiffres toujours, l'attente de push et les illisibles quand il y en a. */
export function ligneDuJour(c: Pick<CompteurJour, 'livres' | 'clos' | 'pousses' | 'enCorrection' | 'aPousser' | 'illisibles'>): string {
  const base = `aujourd'hui : livrés ${c.livres} · clos ${c.clos} · poussés ${c.pousses} · en correction ${c.enCorrection}`;
  const attente = c.aPousser > 0 ? ` · conformes en attente de push : ${c.aPousser}` : '';
  const illisible = c.illisibles > 0 ? ` · ${c.illisibles} projet${c.illisibles > 1 ? 's' : ''} illisible${c.illisibles > 1 ? 's' : ''}` : '';
  return base + attente + illisible;
}
