// L1167/t4 (D-66, salon étape 3) : le moteur intègre le lot dont la revue jetable (moteur-revues.ts) a rendu « conforme » : il reporte les commits de
// la branche gardée du run (jusqu'au sha relu) sur la branche courante du dépôt principal, joue les tests ciblés du lot (`cadence verify --gate --sha
// <tête> --tests …`, ceux que le lot a touchés), note la revue et clôt le lot (`raf review`, `raf done`) et commite le plan (la commande que raf done
// donne). Au salon ne monte qu'une ligne : « INTÉGRÉ <projet>:<lot> … » ou, au premier écueil (arbre modifié, conflit, test rouge, raf refusé),
// « SUITE <projet>:<lot> au lead : <cause> », la branche remise à son état d'avant.
import { spawnSync } from 'node:child_process';
import { dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentBranch, gitRoot, PROGRAM_COMMIT_VAR, tryGit } from '../git.js';
import { conforme } from '../../scripts/revue-cle.mjs';
import { cleLot, ecrireEtat, journaliser, type EtatMoteur, type Lance } from './moteur-etat.js';

/** Joue `raf` ou `cadence` (ceux de ce paquet) dans `cwd` ; rend le code et la sortie (stdout et stderr). Remplaçable par les tests. */
export type Cli = (bin: 'raf' | 'cadence', args: string[], cwd: string, env: NodeJS.ProcessEnv) => { code: number; sortie: string };

/** Les tests ciblés tiennent au plus ce délai (une porte entière n'est pas jouée ici). */
const DELAI_TESTS_MS = 20 * 60_000;

const cliPaquet: Cli = (bin, args, cwd, env) => {
  const js = fileURLToPath(new URL(`../../bin/${bin}.js`, import.meta.url));
  const r = spawnSync(process.execPath, [js, ...args], { cwd, env, encoding: 'utf8', timeout: DELAI_TESTS_MS, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status ?? 1, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}` };
};

interface SuiviIntegrations {
  now: Date;
  env: NodeJS.ProcessEnv;
  home: string;
  etat: EtatMoteur;
  lignes: string[];
  dirDe: (projet: string) => string;
  cli?: Cli;
}

/** Un fichier de test qu'un lanceur de tests sait jouer seul (pas un utilitaire rangé sous test/). */
const FICHIERS_DE_TEST = [/\.(test|spec)\.[cm]?[jt]sx?$/, /_test\.(py|go)$/, /(^|\/)test_[^/]*\.py$/];

/** Le passage des intégrations : chaque lot à la revue conforme, pas encore intégré, l'est (ou monte au lead). */
export function integrations(p: SuiviIntegrations): void {
  for (const l of p.etat.lances.filter((x) => x.revue?.sha && x.revue.verdict && conforme(x.revue.verdict) && !x.integration)) integrer(p, l);
}

function integrer(p: SuiviIntegrations, l: Lance): void {
  const depot = l.depot ?? gitRoot(p.dirDe(l.projet)) ?? p.dirDe(l.projet);
  const a = p.now.toISOString(), lot = cleLot(l.projet, l.lot);
  const r = reporter({ depot, lot: l.lot, sha: l.revue!.sha!, fichier: l.revue!.fichier, env: p.env, cli: p.cli ?? cliPaquet });
  if ('suite' in r) {
    l.integration = { a, suite: r.suite };
    journaliser(p.home, { a, type: 'suite', projet: l.projet, lot: l.lot, cause: r.suite });
    p.lignes.push(`SUITE ${lot} au lead : ${r.suite}`);
  } else {
    l.integration = { a, sha: r.sha };
    journaliser(p.home, { a, type: 'integre', projet: l.projet, lot: l.lot, cause: r.dit });
    p.lignes.push(`INTÉGRÉ ${lot} : ${r.dit}`);
  }
  ecrireEtat(p.home, p.etat);
}

const court = (sha: string): string => sha.slice(0, 9);
/** La dernière ligne non vide d'une sortie, pour la cause d'une suite. */
const derniere = (s: string): string => s.trim().split('\n').filter((x) => x.trim()).at(-1)?.trim() ?? '';

interface Report { depot: string; lot: string; sha: string; fichier: string; env: NodeJS.ProcessEnv; cli: Cli }
type Issue = { sha: string; dit: string } | { suite: string };

/** Joue `args` (git ou sh) dans le dépôt, commit marqué programme de cadence ; rend la cause d'un échec, null s'il réussit. */
function jouer(r: Report, cmd: string, args: string[]): string | null {
  const c = spawnSync(cmd, args, { cwd: r.depot, env: { ...r.env, [PROGRAM_COMMIT_VAR]: '1' }, encoding: 'utf8' });
  return c.status === 0 ? null : derniere(`${c.stdout ?? ''}${c.stderr ?? ''}`) || `code ${c.status}`;
}

/**
 * Le report sur la branche courante du dépôt des commits de la branche relue jusqu'à `sha`, puis tests ciblés, raf review, raf done et commit du plan.
 * Au premier écueil, la branche revient à son commit d'avant (`git reset --hard` : l'arbre suivi était propre au départ) et la cause est rendue.
 */
function reporter(r: Report): Issue {
  const { depot, sha } = r;
  const branche = currentBranch(depot);
  if (!branche) return { suite: `${depot} en HEAD détachée : rien reporté` };
  if (tryGit(depot, ['status', '--porcelain', '--untracked-files=no']) !== '') return { suite: `arbre de ${depot} modifié (ou illisible) : rien reporté` };
  const avant = tryGit(depot, ['rev-parse', 'HEAD'])!;
  const base = tryGit(depot, ['merge-base', avant, sha]);
  if (!base) return { suite: `${court(sha)} sans ancêtre commun avec ${branche} : rien reporté` };
  // les commits de la branche relue absents de la branche courante (un commit déjà repris à l'identique est sauté)
  const commits = (tryGit(depot, ['rev-list', '--reverse', '--no-merges', '--right-only', '--cherry-pick', `${avant}...${sha}`]) ?? '').split('\n').filter(Boolean);
  const echec = commits.length ? jouer(r, 'git', ['cherry-pick', ...commits]) : null;
  const suite = echec
    ? `report de ${commits.length} commit(s) de ${court(sha)} sur ${branche} en échec (${echec})`
    : apresReport(r, branche, base);
  if (typeof suite !== 'string') return { sha: suite.sha, dit: `${commits.length} commit(s) reporté(s) sur ${branche} ${suite.dit}` };
  tryGit(depot, ['cherry-pick', '--abort']);
  tryGit(depot, ['reset', '-q', '--hard', avant]);
  return { suite: `${suite} ; ${branche} remise à ${court(avant)}` };
}

/** Après le report : tests ciblés, raf review (sur le lot parent d'une sous-tâche, raf refuse la sienne), raf done, commit du plan. Rend la cause d'un échec. */
function apresReport(r: Report, branche: string, base: string): string | { sha: string; dit: string } {
  const { depot, lot, sha, env, cli } = r;
  const tete = tryGit(depot, ['rev-parse', 'HEAD'])!;
  const tests = (tryGit(depot, ['-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=d', base, sha]) ?? '').split('\n')
    .filter((f) => FICHIERS_DE_TEST.some((x) => x.test(f)));
  const t = tests.length ? cli('cadence', ['verify', '--gate', '--sha', tete, '--tests', tests.join(',')], depot, env) : null;
  if (t && t.code !== 0) return `tests ciblés ${t.code === 1 ? 'rouges' : 'non joués'} (${derniere(t.sortie)})`;
  const verdict = `conforme : revue auto ${court(sha)} (${relative(dirname(depot), r.fichier)}), reporté sur ${branche} ${court(tete)}`;
  const rv = cli('raf', ['review', lot.split('/')[0]!, verdict], depot, env);
  if (rv.code !== 0) return `raf review refusé (${derniere(rv.sortie)})`;
  const done = cli('raf', ['done', lot], depot, env);
  if (done.code !== 0) return `raf done refusé (${derniere(done.sortie)})`;
  // la commande de commit que raf done donne (plan, archive, fichiers dérivés, plan.regenerate), jouée telle quelle
  const commande = done.sortie.split('\n').filter((x) => /^\s+(\(.*\) && )?git add -- /.test(x)).at(-1)?.trim();
  const refus = commande ? jouer(r, 'sh', ['-c', commande]) : null;
  if (refus) return `commit du plan refusé (${refus})`;
  const fin = tryGit(depot, ['rev-parse', 'HEAD'])!;
  const joues = tests.length ? `${tests.length} test(s) ciblé(s) verts` : 'aucun test ciblé touché';
  return { sha: fin, dit: `${court(tete)}, ${joues}, plan à done ${commande ? `commité ${court(fin)}` : 'sans commit'}` };
}
