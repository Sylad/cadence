// L1167/t2 (D-66, salon étape 2) : le moteur fait la revue de chaque run FINI dans une session jetable sans tête (`claude -p --agent
// cadence:code-reviewer`), dans un worktree jetable au bout de la branche du run, au plus `moteur.revues` à la fois. Le fichier de revue est
// celui que lit scripts/revue-auto.mjs : `<parent du dépôt>/.cadence/revues/<dépôt>-<lot, « / » en « _ »>.md`, en-tête `projet:`, `lot:`, `sha:`,
// `date:` jusqu'à `---`, puis le rapport terminé par « VERDICT: conforme | non conforme | indécis » ; la revue qu'il remplace est gardée en
// `<fichier>.prec.md`. Au salon ne monte qu'une ligne par revue : « REVUE <projet>:<lot> : <verdict> → <fichier> » (journal, type `revue`).
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitRoot, resolveCommit, tryGit } from '../git.js';
import { holderAlive } from '../porte/lock.js';
import { processStart } from '../proc.js';
import { cleLot, ecrireEtat, journaliser, type EtatMoteur, type Lance } from './moteur-etat.js';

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

/** Le fichier de revue du lot dans le dépôt principal `depot` (même nom que revue-auto.mjs). */
export const fichierRevue = (depot: string, lot: string): string =>
  join(dirname(depot), '.cadence', 'revues', `${basename(depot)}-${lot.replaceAll('/', '_')}.md`);

/** La dernière ligne `VERDICT:` d'un rapport (gras retiré), sans le préfixe ; '' sans elle. */
function verdictDe(texte: string): string {
  const l = texte.split('\n').map((x) => x.replace(/\*/g, '').trim()).filter((x) => x.startsWith('VERDICT:')).at(-1);
  return l ? l.slice('VERDICT:'.length).trim() : '';
}

const enCoursDe = (l: Lance): boolean => !!l.revue?.pid && !l.revue.verdict && holderAlive(l.revue.pid, l.revue.start);

/**
 * Le passage des revues : d'abord les revues dont la session est morte rendent leur verdict (lu dans leur fichier, une ligne au salon) ;
 * puis les lots finis sans revue en lancent une, tant que moins de `places` tournent. Un lot sans branche de run, ou déjà dans la branche
 * courante de son dépôt (intégré), n'est pas relu : la ligne du passage le dit, rien ne monte au salon.
 */
export function revues(p: SuiviRevues): void {
  for (const l of p.etat.lances.filter((x) => x.revue?.pid && !x.revue.verdict && !enCoursDe(x))) rendre(p, l);
  let tenues = p.etat.lances.filter(enCoursDe).length;
  for (const l of p.etat.lances.filter((x) => x.fini && !x.revue)) {
    if (tenues >= p.places) return;
    if (demarrer(p, l)) tenues++;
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

/** Lance la revue d'un lot fini ; rend vrai si une session tourne. Sans branche de run (`cadence/run-<id>`, `lot/<lot>`) ou déjà intégré : noté sans revue. */
function demarrer(p: SuiviRevues, l: Lance): boolean {
  const depot = l.depot ?? gitRoot(p.dirDe(l.projet)) ?? p.dirDe(l.projet);
  // la branche du run local, sinon celle qu'un `recuperer` distant rapatrie (`lot/<lot>`, exemple de docs/moteur.md)
  const candidates = [...(l.run ? [`cadence/run-${l.run}`] : []), `lot/${l.lot}`];
  const branche = candidates.find((b) => resolveCommit(depot, b)) ?? candidates.join(' ni ');
  const sha = resolveCommit(depot, branche);
  const a = p.now.toISOString();
  const sans = !sha ? `branche ${branche} introuvable dans ${depot}` : tryGit(depot, ['merge-base', '--is-ancestor', sha, 'HEAD']) !== null ? 'déjà intégré' : null;
  const fichier = fichierRevue(depot, l.lot);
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

const consigne = (t: TravailRevue, dir: string): string => [
  `Revue du lot ${t.lot} du dépôt ${dir} : worktree jetable au commit ${t.sha}, tête de la branche ${t.branche} du run.`,
  'Lis toi-même les commits du lot et ce que le plan en attend ; tu peux lancer les tests ciblés des fichiers touchés ; ne modifie rien.',
  'Termine par une ligne seule : « VERDICT: conforme », « VERDICT: non conforme » ou « VERDICT: indécis ».',
].join('\n');

const heureLocale = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.toTimeString().slice(0, 5)}`;

/**
 * La revue jetable (le corps de `cadence moteur revoir`) : garde la revue d'avant en `.prec.md`, écrit l'en-tête, relit le lot dans un worktree
 * jetable par `claude -p --agent cadence:code-reviewer` (lecture et commandes, pas d'écriture), puis le second avis de `cadence relecture`
 * (clé review.second du projet ; absente, il ne dit rien). Le fichier finit toujours par une ligne VERDICT ; un second avis non conforme
 * après une revue conforme ajoute la sienne (la dernière compte, comme dans revue-auto.mjs).
 */
export function revoir(t: TravailRevue, env: NodeJS.ProcessEnv, now: Date): string {
  mkdirSync(dirname(t.fichier), { recursive: true });
  if (existsSync(t.fichier)) renameSync(t.fichier, `${t.fichier.slice(0, -'.md'.length)}.prec.md`);
  writeFileSync(t.fichier, `projet: ${basename(t.depot)}\nlot: ${t.lot}\nsha: ${t.sha}\ndate: ${heureLocale(now)}\n---\n\n`);
  const dir = mkdtempSync(join(tmpdir(), 'cadence-revue-'));
  try {
    if (tryGit(t.depot, ['worktree', 'add', '--detach', dir, t.sha]) === null) return finir(t.fichier, '', `indécis (worktree au commit ${t.sha} impossible)`);
    const brief = join(dir, '.cadence-revue-brief.md');
    writeFileSync(brief, consigne(t, dir));
    const outils = ['--allowedTools', 'Read,Grep,Glob,Bash', '--disallowedTools', 'Edit,Write,NotebookEdit'];
    const r = spawnSync('claude', ['-p', '--agent', 'cadence:code-reviewer', ...outils, consigne(t, dir)], { cwd: dir, env, encoding: 'utf8', timeout: DELAI_REVUE_MS, maxBuffer: 64 * 1024 * 1024 });
    const premier = finir(t.fichier, r.stdout ?? '', `indécis (la session de revue n'a pas rendu de verdict : ${r.error?.message ?? r.signal ?? `code ${r.status}`})`);
    return secondAvis(t, dir, brief, env, premier);
  } finally {
    if (tryGit(t.depot, ['worktree', 'remove', '--force', dir]) === null) rmSync(dir, { recursive: true, force: true });
  }
}

/** Ajoute le rapport au fichier, et une ligne VERDICT `defaut` s'il n'en a pas ; rend le verdict du fichier. */
function finir(fichier: string, rapport: string, defaut: string): string {
  appendFileSync(fichier, rapport.endsWith('\n') || !rapport ? rapport : `${rapport}\n`);
  if (!verdictDe(rapport)) appendFileSync(fichier, `\nVERDICT: ${defaut}\n`);
  return verdictDe(readFileSync(fichier, 'utf8'));
}

/** Le second avis (`cadence relecture`, sur la même consigne) ajouté au fichier ; non conforme contre une revue conforme, il l'emporte. */
function secondAvis(t: TravailRevue, dir: string, brief: string, env: NodeJS.ProcessEnv, premier: string): string {
  const rapport = join(dir, '.cadence-revue-second.md');
  const cli = fileURLToPath(new URL('../../bin/cadence.js', import.meta.url));
  spawnSync(process.execPath, [cli, 'relecture', t.lot, '--brief', brief, '--rapport', rapport], { cwd: dir, env, stdio: 'ignore', timeout: DELAI_REVUE_MS });
  const texte = existsSync(rapport) ? readFileSync(rapport, 'utf8').trim() : '';
  if (!texte) return premier;
  // cité en « > » : ses lignes VERDICT ne passent pas pour la dernière du fichier (un second avis conforme n'efface pas un non conforme)
  appendFileSync(t.fichier, `\n## Second avis (cadence relecture)\n\n${texte.split('\n').map((l) => `> ${l}`).join('\n')}\n`);
  if (/^conforme/.test(premier) && /^non conforme/.test(verdictDe(texte))) {
    appendFileSync(t.fichier, '\nVERDICT: non conforme (second avis)\n');
    return 'non conforme (second avis)';
  }
  return premier;
}
