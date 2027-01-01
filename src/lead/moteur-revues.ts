// L1167/t2 (D-66, salon étape 2) : le moteur fait la revue de chaque run FINI dans une session jetable sans tête (`claude -p --agent
// cadence:code-reviewer`), dans un worktree jetable au bout de la branche du run, au plus `moteur.revues` à la fois. Le fichier de revue est
// celui que lit scripts/revue-auto.mjs : `<parent du dépôt>/.cadence/revues/<dépôt>-<lot, « / » en « _ »>.md`, en-tête `projet:`, `lot:`, `sha:`,
// `date:` jusqu'à `---`, puis le rapport terminé par « VERDICT: conforme | non conforme | indécis » ; la revue qu'il remplace est gardée en
// `<fichier>.prec.md`. Au salon ne monte qu'une ligne par revue : « REVUE <projet>:<lot> : <verdict> → <fichier> » (journal, type `revue`).
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitRoot, resolveCommit, tryGit } from '../git.js';
import { activeLock, holderAlive, releaseLock, takeLock } from '../porte/lock.js';
import { resolvePorte } from '../porte/porte-config.js';
import { copyDeps, ignoredDeps, isCopiedDep } from '../porte/worktree.js';
import { RafError } from '../plan/plan-types.js';
import { processStart } from '../proc.js';
import { PASSE_MAX } from '../review/second-reviewer.js';
import { depotPrincipal } from '../../scripts/runs-du-lot.mjs';
import { conforme, nonConforme } from '../../scripts/revue-cle.mjs';
import { blocSousLots, consigneRevue, defautsMajeurs, revueNormalisee, sousLotsDeRevue, type Defaut } from '../../scripts/echanges-ia.mjs'; // L1195 : revue en JSON (cadence.revue/1)
import { specsDuLot } from '../../scripts/garde-spec.mjs';
import { cleLot, ecrireEtat, journaliser, recuperationEnAttente, type EtatMoteur, type Lance } from './moteur-etat.js';

/** Ce qu'une revue jetable relit : le dépôt principal du lot, le lot, la tête de la branche du run, le fichier de revue à écrire. */
export interface TravailRevue {
  depot: string;
  lot: string;
  branche: string;
  sha: string;
  fichier: string;
}

/** Lance la revue hors du passage (processus détaché) ; rend son porteur, que les passages suivants regardent vivre. */
export type LancerRevue = (t: TravailRevue, env: NodeJS.ProcessEnv) => { pid: number; start?: string };

interface SuiviRevues {
  now: Date;
  env: NodeJS.ProcessEnv;
  home: string;
  etat: EtatMoteur;
  lignes: string[];
  /** Revues jetables tenues à la fois (`moteur.revues`). */
  places: number;
  /** Le dossier d'un projet du tour (son dépôt quand le lancement ne l'a pas noté). */
  dirDe: (projet: string) => string;
  lancer: LancerRevue;
}

/** Une revue tient plus longtemps que ce délai : sa session est tuée, le fichier dit « indécis » (mesure de t2 : FINI → verdict < 1 h). */
const DELAI_REVUE_MS = 50 * 60_000;

/** L1139 : le dépôt dont une revue porte le nom, comme scripts/revue-auto.mjs : le principal d'un worktree (son `.git` est un fichier), sinon le dossier tel quel. */
const depotNomme = (depot: string): string => (statSync(join(depot, '.git'), { throwIfNoEntry: false })?.isFile() ? depotPrincipal(depot) : depot);

/** Le fichier de revue du lot, à côté du dépôt principal de `depot` (même nom que revue-auto.mjs). */
export function fichierRevue(depot: string, lot: string): string {
  const d = depotNomme(depot);
  return join(dirname(d), '.cadence', 'revues', `${basename(d)}-${lot.replaceAll('/', '_')}.md`);
}

/** La dernière ligne `VERDICT:` d'un rapport (gras retiré), sans le préfixe ; '' sans elle. */
function verdictDe(texte: string): string {
  const l = texte.split('\n').map((x) => x.replace(/\*/g, '').trim()).filter((x) => x.startsWith('VERDICT:')).at(-1);
  return l ? l.slice('VERDICT:'.length).trim() : '';
}

/** Un verdict tranché : conforme ou non conforme (« indécis », ou pas de ligne VERDICT — session tuée au délai ou par le quota — ne l'est pas). */
const tranche = (v: string): boolean => conforme(v) || nonConforme(v);

const enCoursDe = (l: Lance): boolean => !!l.revue?.pid && !l.revue.verdict && holderAlive(l.revue.pid, l.revue.start);

/**
 * Le passage des revues : d'abord les revues dont la session est morte rendent leur verdict (lu dans leur fichier, une ligne au salon) ;
 * puis les lots finis sans revue en lancent une, tant que moins de `places` tournent ; sans place (mur de quota : 0), un verdict déjà écrit est
 * rendu quand même, il ne coûte pas de session (L1325). Un lot sans branche de run, ou déjà dans la branche
 * courante de son dépôt (intégré), n'est pas relu : la ligne du passage le dit, rien ne monte au salon.
 */
export function revues(p: SuiviRevues): void {
  for (const l of p.etat.lances.filter((x) => x.revue?.pid && !x.revue.verdict && !enCoursDe(x))) rendre(p, l);
  let tenues = p.etat.lances.filter(enCoursDe).length;
  for (const l of p.etat.lances.filter((x) => x.fini && !x.revue)) {
    if (demarrer(p, l, tenues < p.places)) tenues++;
  }
}

/** Le verdict d'une revue finie : la dernière ligne VERDICT de son fichier, sinon « indécis » (session coupée avant la fin). */
function rendre(p: SuiviRevues, l: Lance): void {
  const r = l.revue!;
  const lu = existsSync(r.fichier) ? verdictDe(readFileSync(r.fichier, 'utf8')) : '';
  r.verdict = lu || 'indécis (session de revue arrêtée sans ligne VERDICT)';
  r.fin = p.now.toISOString();
  journaliser(p.home, { a: r.fin, type: 'revue', projet: l.projet, lot: l.lot, cause: r.verdict, fichier: r.fichier });
  ecrireEtat(p.home, p.etat);
  p.lignes.push(`REVUE ${cleLot(l.projet, l.lot)} : ${r.verdict} → ${r.fichier}`);
}

/** La branche du run local, sinon celle qu'un `recuperer` distant rapatrie (`lot/<lot>`, exemple de docs/moteur.md), son sha s'il existe. */
function brancheDuLot(depot: string, l: Lance): { branche: string; sha: string | null } {
  const candidates = [...(l.run ? [`cadence/run-${l.run}`] : []), `lot/${l.lot}`];
  const branche = candidates.find((b) => resolveCommit(depot, b)) ?? candidates.join(' ni ');
  return { branche, sha: resolveCommit(depot, branche) };
}

/** Pourquoi le lot n'est pas relu (branche introuvable, avec l'échec de sa récupération L1096 ; déjà intégré), sinon null. */
function sansRevue(depot: string, l: Lance, branche: string, sha: string | null): string | null {
  if (!sha) {
    const recup = l.recuperation ? ` (récupération en échec ${l.recuperation.essais} fois : ${l.recuperation.cause})` : '';
    return `branche ${branche} introuvable dans ${depot}${recup}`;
  }
  return tryGit(depot, ['merge-base', '--is-ancestor', sha, 'HEAD']) !== null ? 'déjà intégré' : null;
}

/** La classe d'un verdict, liste fermée (scripts/revue-cle.mjs) : une fin de ligne ajoutée (« (second avis) ») ne la change pas. */
const classe = (v: string): 'conforme' | 'non conforme' | 'non tranché' => (conforme(v) ? 'conforme' : nonConforme(v) ? 'non conforme' : 'non tranché');

/**
 * L1325 (revue du 31-12) : relecture du fichier de revue juste avant d'agir sur le verdict rendu de `l` (intégration, lancement de la correction) :
 * entre le rendu et l'action, un mur de quota peut tenir des jours et la revue être refaite à la main. Rend ce qui sépare le verdict rendu du
 * fichier tel qu'il est (`dit` ; `enCours` : une revue tient le verrou, son verdict vient), null s'il tient. Liste fermée : verrou, fichier, en-tête,
 * lot, sha, classe de la dernière ligne VERDICT. Sans fichier, le verdict est inconnu : il ne tient pas.
 */
export function revueRefaite(l: Lance): { dit: string; enCours?: true } | null {
  const r = l.revue;
  if (!r?.verdict || !r.sha) return null;
  const tenu = activeLock(verrouDe(r.fichier));
  if (tenu) return { dit: `revue en cours, pid ${tenu.pid}`, enCours: true };
  if (!existsSync(r.fichier)) return { dit: 'le fichier de revue n\'existe plus' };
  const e = lireEcrite(r.fichier);
  if (!e) return { dit: 'le fichier n\'a plus d\'en-tête' };
  if (e.lot !== l.lot) return { dit: `le fichier est la revue de ${e.lot || 'aucun lot'}, pas de ${l.lot}` };
  if (e.sha !== r.sha) return { dit: `le fichier relit le sha ${e.sha.slice(0, 9)}, pas ${r.sha.slice(0, 9)}` };
  if (classe(e.verdict) === classe(r.verdict)) return null;
  return { dit: e.verdict ? `le fichier dit « ${e.verdict} »` : 'le fichier n\'a pas de ligne VERDICT' };
}

/** Lance la revue d'un lot fini s'il y a une place (`libre`), ou rend celle déjà écrite ; rend vrai si une session tourne. Sans branche de run (`cadence/run-<id>`, `lot/<lot>`) ou déjà intégré : noté sans revue. */
function demarrer(p: SuiviRevues, l: Lance, libre: boolean): boolean {
  const depot = l.depot ?? gitRoot(p.dirDe(l.projet)) ?? p.dirDe(l.projet);
  const { branche, sha } = brancheDuLot(depot, l);
  // L1096 : la branche manque et sa récupération sera rejouée : la revue attend (arrivée malgré l'échec, elle est relue tout de suite)
  if (!sha && recuperationEnAttente(l)) return false;
  const a = p.now.toISOString();
  const sans = sansRevue(depot, l, branche, sha);
  const fichier = fichierRevue(depot, l.lot);
  // une revue du lot déjà en cours (lancée à la main par `cadence moteur revoir`) : pas une seconde ; le passage suivant regarde de nouveau
  const tenu = sans ? null : activeLock(verrouDe(fichier));
  if (tenu) {
    p.lignes.push(`revue de ${cleLot(l.projet, l.lot)} déjà en cours (pid ${tenu.pid}) : pas relancée`);
    return false;
  }
  // une revue tranchée déjà écrite au même sha (lancée à la main, L1167/t3) : son verdict est rendu, pas une seconde session
  const ecrite = sans ? null : lireEcrite(fichier);
  if (ecrite && ecrite.lot === l.lot && ecrite.sha === sha && tranche(ecrite.verdict)) {
    l.revue = { a, fichier, sha: sha! };
    rendre(p, l);
    return false;
  }
  if (!libre) return false;
  if (sans) {
    l.revue = { a, fichier, sans };
    p.lignes.push(`pas de revue pour ${cleLot(l.projet, l.lot)} : ${sans}`);
  } else {
    l.revue = { a, fichier, sha: sha!, ...p.lancer({ depot, lot: l.lot, branche, sha: sha!, fichier }, p.env) };
    p.lignes.push(`revue lancée ${cleLot(l.projet, l.lot)} (${branche} ${sha!.slice(0, 9)}) → ${fichier}`);
  }
  ecrireEtat(p.home, p.etat);
  return !sans;
}

/** La revue jetable dans un processus détaché : `cadence moteur revoir …`, sortie dans `<fichier>.log`. */
export const lancerDetache: LancerRevue = (t, env) => {
  mkdirSync(dirname(t.fichier), { recursive: true });
  const log = openSync(`${t.fichier.slice(0, -'.md'.length)}.log`, 'w');
  const cli = fileURLToPath(new URL('../../bin/cadence.js', import.meta.url));
  const c = spawn(process.execPath, [cli, 'moteur', 'revoir', t.depot, t.lot, t.branche, t.sha, t.fichier], { detached: true, stdio: ['ignore', log, log], env });
  c.unref();
  const start = processStart(c.pid!);
  return { pid: c.pid!, ...(start ? { start } : {}) };
};

/** Le verrou d'une revue en cours du lot, à côté de son fichier : une revue tenue n'est pas relancée, ni par le moteur ni à la main. */
export const verrouDe = (fichier: string): string => `${fichier.slice(0, -'.md'.length)}.verrou`;

/** Une revue déjà écrite : l'en-tête (`lot`, `sha`, `passe`) et le verdict (dernière ligne VERDICT) ; null sans en-tête lisible. */
interface RevueEcrite { lot: string; sha: string; passe: number; verdict: string; texte: string }
function lireEcrite(f: string): RevueEcrite | null {
  if (!existsSync(f)) return null;
  const texte = readFileSync(f, 'utf8'), lignes = texte.split('\n'), fin = lignes.indexOf('---');
  if (fin < 0) return null;
  const champ = (k: string) => lignes.slice(0, fin).find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1).trim() ?? '';
  const passe = Number(champ('passe'));
  return { lot: champ('lot'), sha: champ('sha'), passe: Number.isInteger(passe) && passe >= 1 ? passe : 1, verdict: verdictDe(texte), texte };
}

/**
 * La passe de cette revue et, à partir de la 2e, la revue non conforme qu'elle reprend : la dernière revue du lot à un autre sha (le fichier, sinon
 * sa `.prec.md` quand le fichier est une revue rejouée au même sha ou non tranchée). Non conforme : passe d'après ; conforme ou absente : 1re passe.
 * Une revue indécise ou sans VERDICT (tuée au délai, par le quota) ne compte pas : elle ne remet pas la passe à 1 (L1167/t3). Rejouée au même sha,
 * la revue garde la passe qu'elle rejoue.
 */
function passeDe(t: TravailRevue): { passe: number; precedente?: RevueEcrite } {
  const meme = (r: RevueEcrite | null) => !!r && r.lot === t.lot;
  const ici = lireEcrite(t.fichier);
  const avant = [ici, lireEcrite(precDe(t.fichier))].filter(meme).find((r) => r!.sha !== t.sha && tranche(r!.verdict)) ?? undefined;
  if (avant && nonConforme(avant.verdict)) return { passe: avant.passe + 1, precedente: avant };
  return { passe: meme(ici) && ici!.sha === t.sha ? ici!.passe : 1 };
}

/**
 * Revue 1 de L1104 : d'où part le diff du périmètre fermé. Le sha de la revue précédente quand la branche relue le prolonge ; sinon (code reporté
 * sur la branche courante par le moteur, ou lot à refaire : la correction repart de cette branche) le point où la branche relue l'a quittée —
 * `git diff <sha d'avant> HEAD` y compterait les lots intégrés entre-temps. La branche courante peut avoir avancé depuis : ce point ne bouge pas.
 */
function baseDuPerimetre(depot: string, sha: string, precedent: string): string {
  if (tryGit(depot, ['merge-base', '--is-ancestor', precedent, sha]) !== null) return precedent;
  return tryGit(depot, ['merge-base', 'HEAD', sha]) || precedent;
}

const precDe = (fichier: string): string => `${fichier.slice(0, -'.md'.length)}.prec.md`;

/** La revue précédente, vue de la consigne : le sha relu alors, la base du périmètre fermé, sa copie dans le worktree. */
type Precedente = { sha: string; base: string; fichier: string };

/**
 * La consigne de la session. À partir de la 2e passe, le périmètre est fermé (D-92) : les points de la revue précédente non conforme (copiée dans
 * le worktree) et `git diff <base> HEAD`, rien d'autre ; `base` : le sha relu alors, ou le départ de la correction (`baseDuPerimetre`). L1195 : la
 * revue rendue aussi en JSON ; `attendus`, les défauts majeurs JSON de la revue précédente, chacun à vérifier par son id.
 * L1133 : `fiches`, les fiches du lot au commit relu, à lire : un cas qu'elles n'écrivent pas part en sous-lot.
 */
const consigne = (t: TravailRevue, dir: string, passe: number, o: { precedente?: Precedente; attendus: string[]; fiches: string[] }): string => [
  `Revue du lot ${t.lot} du dépôt ${dir}, passe ${passe} : worktree jetable au commit ${t.sha}, tête de la branche ${t.branche} du run.`,
  ...(o.precedente ? [
    `Périmètre fermé (D-92) : la revue précédente, non conforme, au commit ${o.precedente.sha}, est dans ${o.precedente.fichier} : lis-la en entier.`,
    ...(o.precedente.base === o.precedente.sha ? [] : [`Ce commit n'est pas un ancêtre de HEAD : son code a été reporté sur la branche du dépôt (ou le lot refait), la correction en part au commit ${o.precedente.base}.`]),
    `Relis seulement \`git diff ${o.precedente.base} HEAD\` et juge seulement si chacun de ses points est corrigé, sans régression dans ce diff ; aucun point neuf hors de ce diff.`,
  ] : ['Lis toi-même les commits du lot et ce que le plan en attend.']),
  'Tu peux lancer les tests ciblés des fichiers touchés (les dépendances du dépôt sont copiées dans le worktree) ; ne modifie rien dans ce worktree.',
  'Une reproduction se joue dans un dossier temporaire neuf hors du worktree, retiré ensuite (L1130).',
  consigneRevue(o.attendus, o.fiches),
  'Termine par une ligne seule : « VERDICT: conforme », « VERDICT: non conforme » ou « VERDICT: indécis ».',
].join('\n');

/** Les dépendances non suivies du dépôt copiées dans le worktree jetable, comme `cadence verify --gate` : `porte.worktreeDeps`, sinon les
 * `node_modules` de tout niveau et le `.venv`. Rend la ligne à dire si la copie échoue (la revue joue quand même). */
async function copierDependances(depot: string, dir: string): Promise<string | null> {
  try {
    const declarees = resolvePorte(join(depot, 'cadence.yaml')).worktreeDeps;
    await copyDeps(depot, dir, declarees ? declarees.filter((n) => existsSync(join(depot, n))) : ignoredDeps(depot).filter(isCopiedDep));
    return null;
  } catch (e) {
    return `dépendances non copiées dans le worktree (${(e as Error).message.split('\n')[0]}) : les tests ciblés peuvent échouer`;
  }
}

/** Joue `cadence relecture` (le second avis) dans `cwd` ; remplaçable par les tests. */
export type Relire = (args: string[], cwd: string, env: NodeJS.ProcessEnv) => void;
const relireCadence: Relire = (args, cwd, env) => {
  const cli = fileURLToPath(new URL('../../bin/cadence.js', import.meta.url));
  spawnSync(process.execPath, [cli, ...args], { cwd, env, stdio: 'ignore', timeout: DELAI_REVUE_MS });
};

const heureLocale = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toTimeString().slice(0, 5)}`;

/**
 * La revue jetable (le corps de `cadence moteur revoir`) : refusée si une revue du lot est en cours (verrou à côté du fichier) ; garde la revue
 * d'avant en `.prec.md` (pas une revue rejouée au même sha), écrit l'en-tête (avec `passe:`), relit le lot dans un worktree jetable aux dépendances
 * copiées par `claude -p --agent cadence:code-reviewer` (lecture et commandes, pas d'écriture ; périmètre fermé à partir de la 2e passe), puis le
 * second avis de `cadence relecture --passe <passe>` (clé review.second du projet ; absente, il ne dit rien ; jamais au-delà de PASSE_MAX). Le
 * fichier finit toujours par une ligne VERDICT ; un second avis non conforme après une revue conforme ajoute la sienne (la dernière compte, comme
 * dans revue-auto.mjs).
 */
export async function revoir(travail: TravailRevue, env: NodeJS.ProcessEnv, now: Date, relire: Relire = relireCadence): Promise<string> {
  // le sha écrit en sha complet (un sha court tapé à la main) : `demarrer` le compare au sha complet de la branche (L1167/t3)
  const t = { ...travail, sha: resolveCommit(travail.depot, travail.sha) ?? travail.sha };
  mkdirSync(dirname(t.fichier), { recursive: true });
  const verrou = verrouDe(t.fichier);
  const pris = takeLock(verrou, { pid: process.pid, wave: `revue ${t.lot}`, started: now.toISOString() });
  if (!pris.ok) throw new RafError(`revue de ${t.lot} déjà en cours (pid ${pris.held.pid}, ${verrou}) : pas relancée`);
  try {
    const { passe, precedente } = passeDe(t);
    const ici = lireEcrite(t.fichier);
    // une revue non tranchée n'écrase pas la `.prec.md` : la dernière revue tranchée y reste, la passe suivante la reprend
    if (ici && !(ici.lot === t.lot && ici.sha === t.sha) && tranche(ici.verdict)) renameSync(t.fichier, precDe(t.fichier));
    writeFileSync(t.fichier, `projet: ${basename(depotNomme(t.depot))}\nlot: ${t.lot}\nsha: ${t.sha}\npasse: ${passe}\ndate: ${heureLocale(now)}\n---\n\n`);
    return await relireDans(t, env, passe, precedente, relire);
  } finally {
    releaseLock(verrou, process.pid);
  }
}

/**
 * L1133 : les fiches du lot dans le worktree de la revue, donc au commit relu : celles que `cadence spec pret` a déclarées prêtes, comme au brief du run.
 * Une fiche modifiée depuis (par la branche relue, peut-être) n'est plus prête : elle ne borne rien. Un plan ou un dossier illisible ne donne pas de fiche : rien ne part alors en sous-lot, tout majeur bloque.
 */
function fichesDe(dir: string, lot: string): string[] {
  try {
    return specsDuLot(dir, lot).filter((s) => s.prete).map((s) => s.fiche);
  } catch {
    return [];
  }
}

async function relireDans(t: TravailRevue, env: NodeJS.ProcessEnv, passe: number, precedente: RevueEcrite | undefined, relire: Relire): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'cadence-revue-'));
  try {
    if (tryGit(t.depot, ['worktree', 'add', '--detach', dir, t.sha]) === null) return ecrire(t.fichier, avecVerdict('', `indécis (worktree au commit ${t.sha} impossible)`));
    const deps = await copierDependances(t.depot, dir);
    if (deps) appendFileSync(t.fichier, `> ${deps}\n\n`);
    const prec = precedente ? { sha: precedente.sha, base: baseDuPerimetre(t.depot, t.sha, precedente.sha), fichier: join(dir, '.cadence-revue-precedente.md') } : undefined;
    if (prec) writeFileSync(prec.fichier, precedente!.texte);
    const fiches = fichesDe(dir, t.lot);
    const texte = consigne(t, dir, passe, { precedente: prec, attendus: defautsMajeurs(precedente?.texte).map((d) => d.id), fiches });
    const brief = join(dir, '.cadence-revue-brief.md');
    writeFileSync(brief, texte);
    const outils = ['--allowedTools', 'Read,Grep,Glob,Bash', '--disallowedTools', 'Edit,Write,NotebookEdit'];
    const r = spawnSync('claude', ['-p', '--agent', 'cadence:code-reviewer', ...outils, texte], { cwd: dir, env, encoding: 'utf8', timeout: DELAI_REVUE_MS, maxBuffer: 64 * 1024 * 1024 });
    // gardé hors du fichier jusqu'au second avis (L1167/t3) : lu entre les deux, le fichier n'a pas de ligne VERDICT (revue en cours), jamais un
    // « conforme » que le second avis peut encore contredire
    // L1195 : le JSON de la revue décide du verdict (un majeur prouvé : non conforme ; un défaut majeur de la passe d'avant sans suivi : indécis)
    const sortie = r.stdout ?? '';
    const premier = avecVerdict(sortie && `${sortie}${revueNormalisee(sortie, precedente?.texte, fiches)}`, `indécis (la session de revue n'a pas rendu de verdict : ${r.error?.message ?? r.signal ?? `code ${r.status}`})`);
    return ecrire(t.fichier, passe > PASSE_MAX ? premier : secondAvis(t, { dir, brief, env, passe, relire, precedente: precedente?.texte, fiches }, premier));
  } finally {
    if (tryGit(t.depot, ['worktree', 'remove', '--force', dir]) === null) rmSync(dir, { recursive: true, force: true });
  }
}

/** Le rapport, suivi d'une ligne VERDICT `defaut` s'il n'en a pas. */
function avecVerdict(rapport: string, defaut: string): string {
  const r = rapport.endsWith('\n') || !rapport ? rapport : `${rapport}\n`;
  return verdictDe(r) ? r : `${r}\nVERDICT: ${defaut}\n`;
}

/** Ajoute `texte` au fichier ; rend le verdict du fichier. */
function ecrire(fichier: string, texte: string): string {
  appendFileSync(fichier, texte);
  return verdictDe(readFileSync(fichier, 'utf8'));
}

/**
 * L1133 : le second avis relit la même consigne, donc peut rendre des défauts hors fiche. Son JSON, lu comme celui de la revue, n'adoucit que ce cas : son
 * verdict devient conforme quand il ne reste que des hors fiche ; sinon sa ligne VERDICT compte, comme avant. Ses ids sont préfixés (`avis2-D1`) :
 * un `D1` de la revue est un autre défaut.
 */
function secondLu(texte: string, a: { precedente?: string; fiches: string[] }): { verdict: string; sousLots: Defaut[] } {
  const lu = `${texte}\n${revueNormalisee(texte, a.precedente, a.fiches)}`;
  const sousLots = sousLotsDeRevue(lu).map((d) => ({ ...d, id: `avis2-${d.id}` }));
  return { verdict: sousLots.length && conforme(verdictDe(lu)) ? verdictDe(lu) : verdictDe(texte), sousLots };
}

/** Ce que le second avis reçoit : où et comment il est joué, puis de quoi lire son JSON (la revue précédente, les fiches du lot). */
interface SecondAvis { dir: string; brief: string; env: NodeJS.ProcessEnv; passe: number; relire: Relire; precedente?: string; fiches: string[] }

/**
 * Le premier rapport `premier` suivi du second avis (`cadence relecture --passe <passe>`, sur la même consigne) : le texte à écrire au fichier ; ses
 * règles (passe, lot de doc, plafond) décident s'il est appelé. Appelé et non conforme contre une revue conforme, il l'emporte.
 */
function secondAvis(t: TravailRevue, a: SecondAvis, premier: string): string {
  const { dir, brief, env, passe, relire } = a;
  const rapport = join(dir, '.cadence-revue-second.md');
  relire(['relecture', t.lot, '--brief', brief, '--rapport', rapport, '--passe', String(passe)], dir, env);
  const texte = existsSync(rapport) ? readFileSync(rapport, 'utf8').trim() : '';
  if (!texte) return premier;
  const second = secondLu(texte, a);
  const sousLots = second.sousLots.length ? `\n${blocSousLots([...sousLotsDeRevue(premier), ...second.sousLots])}` : '';
  // cité en « > » : ses lignes VERDICT ne passent pas pour la dernière du fichier (un second avis conforme n'efface pas un non conforme)
  const cite = `${premier}\n## Second avis (cadence relecture)\n\n${texte.split('\n').map((l) => `> ${l}`).join('\n')}\n${sousLots}`;
  return /^conforme/.test(verdictDe(premier)) && /^non conforme/.test(second.verdict) ? `${cite}\nVERDICT: non conforme (second avis)\n` : cite;
}
