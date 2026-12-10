// La base de formatage gelée au premier passage, en run (L1070/t1, revue r2). La porte l'écrivait dans le worktree sans la commiter : l'arbre n'était
// plus égal au commit jugé (aucun verdict noté), la base partait avec le worktree (chaque lot re-mesurait son départ, et un fichier mal formaté commité
// hors porte était gelé sans bruit), et le rebase cassait dès qu'elle arrivait sur la cible. Le run la gèle donc lui-même AVANT sa porte, à la mesure
// du départ (la même que celle de la porte : gelerAuPremierPassage), et la commite seule en un commit du lot : la porte juge le commit qui sera
// intégré, base comprise, et la cible la reçoit avec le lot. Le commit porte un trailer : le run le retire avant un rebase ou une reprise de session
// (v2/src/run/regenerer.ts, comme une régénération), puis le geste est rejoué sur la cible à jour — si la base y est arrivée, il n'y a plus rien à geler.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandePorte, lireAnalyse, mesurerOutil, outilsAuDepart } from './analyse.mjs';
import { nommerFichiers } from './arbre-non-commite.mjs';
import { avecFormateurs } from './formatage.mjs';
import { ecrireGels, gelerAuPremierPassage, LIGNE_GEL } from './formatage-gel.mjs';
import { lireSiPresent } from './lot-de-config.mjs';
import { jouerSousPlafond, plafondDuRun } from './plafond-memoire.mjs';
import { lireRef, serialiser } from './qualite.mjs';

/** Trailer du commit de gel : `<trailer>: <id du run>`. */
export const TRAILER_GEL = 'Cadence-Run-Gel';
const SCRIPT = fileURLToPath(import.meta.url);
const GEL_MS = 30 * 60_000; // la mesure d'un outil est déjà bornée à 20 min (mesurerOutil)
const COMMITEE = 'base de formatage gelée au premier passage, commitée par le run avant la porte (L1070)';
const cite = (s) => (/^[\w./@+=,:-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
const fin = (texte) => `${texte ?? ''}`.trim().split('\n').slice(-3).join(' ⏎ ');

/** Au détail d'un run intégré : la ligne de ses commits de gel arrivés sur la cible (aucune sans commit). */
export const lignesGelCommite = (commits) => (commits.length ? [`${COMMITEE} : commit ${commits.join(', ')}`] : []);

/**
 * Avant la porte d'un run (`cmds`, ses commandes ; rien sans l'étape analyse contre `cible`) : joue le gel seul dans le worktree, sous le plafond mémoire
 * de la porte, puis commite — seules, hooks du dépôt compris — les bases gelées que git ne suit pas : celle que le geste vient d'écrire, ou une base non
 * suivie déjà là et ÉGALE à la mesure du départ (la session a joué cadence analyse) ; une base différente est laissée à la porte, qui la juge.
 * Rend les lignes à dire au journal. Un échec (formateur muet, commit refusé) ne laisse rien derrière lui et est dit : la porte jouée ensuite tranche.
 */
export function commiterLeGel({ worktree, cible, cmds, lot, id }) {
  if (!cmds.includes(commandePorte(cible))) return [];
  const commande = [process.execPath, SCRIPT, cible].map(cite).join(' ');
  const { r } = jouerSousPlafond(plafondDuRun(worktree), commande, { cwd: worktree, encoding: 'utf8', timeout: GEL_MS, maxBuffer: 64 << 20 });
  let gels;
  try { gels = r.status === 0 ? JSON.parse(r.stdout.trim().split('\n').at(-1)) : null; } catch { gels = null; }
  if (!gels) return [`base de formatage non gelée avant la porte (L1070) : ${fin(r.stderr) || r.error?.message || `code ${r.status}`} — la porte le dira`];
  const git = (...a) => spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd: worktree, encoding: 'utf8' });
  const neufs = gels.filter((g) => git('status', '--porcelain', '--untracked-files=all', '--', g.fichier).stdout.startsWith('?? '));
  if (!neufs.length) return [];
  const fichiers = neufs.map((g) => g.fichier);
  const dites = r.stderr.split('\n').filter((l) => l.startsWith(LIGNE_GEL)).join('\n');
  const message = `chore${lot ? `(${lot})` : ''}: gèle la base de formatage au premier passage (cadence run ${id})\n\n${dites}\n\n${TRAILER_GEL}: ${id}`;
  const add = git('add', '--', ...fichiers);
  const commit = add.status === 0 ? git('commit', '-q', '-m', message, '--', ...fichiers) : add;
  if (commit.status !== 0) { // le plus souvent un hook pre-commit du dépôt, ou un .gitignore qui couvre la base
    git('reset', '-q', '--', ...fichiers);
    for (const g of neufs.filter((x) => x.ecrite)) rmSync(join(worktree, g.fichier), { force: true });
    const refus = fin(`${commit.stdout}${commit.stderr}`);
    return [`base de formatage gelée NON commitée avant la porte (L1070) : ${nommerFichiers(fichiers)} — git : ${refus} — la porte l'écrira, non versionnée`];
  }
  return [`${COMMITEE} : commit ${git('rev-parse', '--short', 'HEAD').stdout.trim()} (${nommerFichiers(fichiers)})`];
}

// L1076 (revue r3 de L1070) : un commit de gel refusé (hook) laisse la porte écrire la base, non suivie ; si la cible la reçoit entre-temps (un autre lot),
// git refuse le rebase (« untracked working tree files would be overwritten ») et le run le prenait pour un conflit sans fichier. Seule la base du formatage
// est retirée : jamais intégrée (non suivie), elle n'a plus d'objet quand la cible porte la sienne, versionnée, que la porte rejouée lira au départ.
// Revue r1 : elle est mise de côté (dans le dossier git du worktree), pas effacée, et remise en place si le rebase n'aboutit pas (un autre fichier non suivi
// bloque le checkout, conflit abandonné) ; la présence sur la cible se lit sans charger le blob (une base de 4 Mio dépassait le tampon : ENOBUFS).
const BASE_FORMAT = /^\.cadence\/analyse\/format-[^/]+\.json$/;
const DE_COTE = 'cadence-gels-l1076';
const gitIci = (worktree) => (...a) => spawnSync('git', ['-c', 'core.quotePath=false', ...a], { cwd: worktree, encoding: 'utf8' });
const cheminGit = (worktree, nom) => resolve(worktree, gitIci(worktree)('rev-parse', '--git-path', nom).stdout.trim());
const enRebase = (worktree) => ['rebase-merge', 'rebase-apply'].some((d) => existsSync(cheminGit(worktree, d)));
/** Même mesure (JSON relu, clés triées) : deux écritures d'une même base sont égales ; un JSON illisible n'égale que lui-même, octet pour octet. */
const memeMesure = (a, b) => { try { return serialiser(JSON.parse(a)) === serialiser(JSON.parse(b)); } catch { return a === b; } };

/** La base de `sha` comparée au fichier `f` du worktree : identique (empreinte ou mesure), différente, ou non comparée (blob illisible). */
function comparer(git, worktree, sha, f) {
  if (git('rev-parse', `${sha}:${f}`).stdout.trim() === git('hash-object', '--', f).stdout.trim()) return ', identique';
  const taille = Number(git('cat-file', '-s', `${sha}:${f}`).stdout.trim()) || 0;
  const leur = spawnSync('git', ['cat-file', 'blob', `${sha}:${f}`], { cwd: worktree, encoding: 'utf8', maxBuffer: taille + 1024 });
  if (leur.status !== 0 || leur.error) return `, non comparée (${leur.error?.message ?? fin(leur.stderr)}) : celle de la cible fait foi`;
  return memeMesure(readFileSync(join(worktree, f), 'utf8'), leur.stdout) ? ', identique' : ', différente de celle du worktree : celle de la cible fait foi';
}

/**
 * Avant un rebase du worktree sur `cible` (un sha ou une ref, lu une fois) : met de côté les bases de formatage non suivies que `cible` porte. Tout autre
 * fichier non suivi est laissé (le rebase le dira). Rend les lignes à dire au journal, une par base ; `remettreGelsDeCote` la rend si le rebase n'aboutit pas.
 */
export function retirerGelsNonSuivis(worktree, cible) {
  const git = gitIci(worktree);
  const sha = git('rev-parse', '--verify', '-q', `${cible}^{commit}`).stdout.trim();
  if (!sha) return [];
  const lignes = [];
  for (const f of git('ls-files', '-z', '--others', '--exclude-standard', '--', '.cadence/analyse').stdout.split('\0').filter((x) => BASE_FORMAT.test(x))) {
    if (git('cat-file', '-e', `${sha}:${f}`).status !== 0) continue; // la cible ne la porte pas : le rebase passe, la base reste à la porte
    const dit = comparer(git, worktree, sha, f), copie = join(cheminGit(worktree, DE_COTE), f);
    try {
      mkdirSync(dirname(copie), { recursive: true });
      copyFileSync(join(worktree, f), copie); // une copie plus ancienne du même chemin est remplacée : celle du worktree est la plus récente
    } catch (e) {
      lignes.push(`base de formatage non suivie gardée (L1076) : ${f} — mise de côté impossible (${e.message}) : le rebase sur ${sha.slice(0, 7)} la trouvera`);
      continue;
    }
    rmSync(join(worktree, f), { force: true });
    lignes.push(`base de formatage non suivie retirée avant le rebase (L1076) : ${f} — ${sha.slice(0, 7)} la porte déjà, versionnée${dit}`);
  }
  return lignes;
}

/**
 * Hors d'un rebase en cours : rend au worktree chaque base mise de côté dont la place est libre et que HEAD ne suit pas (le rebase n'a pas abouti) ;
 * oublie celles que HEAD porte (rebase passé : celle de la cible fait foi) ou qu'un fichier plus récent remplace. Rend les lignes à dire au journal.
 */
function remettreGelsDeCote(worktree) {
  const dossier = cheminGit(worktree, DE_COTE);
  if (!existsSync(dossier) || enRebase(worktree)) return [];
  const git = gitIci(worktree), lignes = [];
  for (const f of readdirSync(dossier, { recursive: true }).map(String).filter((x) => BASE_FORMAT.test(x))) {
    const ici = join(worktree, f);
    if (!existsSync(ici) && git('cat-file', '-e', `HEAD:${f}`).status !== 0) {
      try {
        mkdirSync(dirname(ici), { recursive: true }); copyFileSync(join(dossier, f), ici);
        lignes.push(`base de formatage non suivie remise en place (L1076) : ${f} — le rebase n'a pas abouti`);
      } catch (e) {
        lignes.push(`base de formatage non suivie NON remise en place (L1076) : ${f} — ${e.message} ; sa copie reste dans ${join(dossier, f)}`);
        continue;
      }
    }
    rmSync(join(dossier, f), { force: true });
  }
  return lignes;
}

/** Abandonne un rebase en cours (une résolution coupée ou ratée), puis rend les bases mises de côté (`remettreGelsDeCote`) ; rend les lignes au journal. */
export function abandonnerRebase(worktree) {
  if (enRebase(worktree)) gitIci(worktree)('rebase', '--abort');
  return remettreGelsDeCote(worktree);
}

/** Le gel seul, sans rien juger : les bases que la porte `--contre <contre>` gèlerait au premier passage (les outils, le départ et la mesure de la porte). */
async function gelerSeul(cwd, contre) {
  const { parse } = await import('yaml');
  const y = join(cwd, 'cadence.yaml');
  const outils = avecFormateurs(lireAnalyse(existsSync(y) ? parse(readFileSync(y, 'utf8'))?.analyse : undefined, 'cadence.yaml'), (f) => lireSiPresent(cwd, f));
  const ref = lireRef(resolve(cwd), contre);
  return gelerAuPremierPassage({ racine: cwd, outils, ref, departs: outilsAuDepart(ref, parse), contre, mesurer: mesurerOutil }).gels;
}

// `node gel-du-run.mjs <cible>` dans le worktree : écrit les bases gelées qui manquent, dit chacune sur stderr (la ligne de la porte), et rend sur stdout,
// en JSON, celles dont le fichier de l'arbre est égal à la mesure du départ (`ecrite` : par ce passage).
if (process.argv[1] === SCRIPT) {
  const cwd = process.cwd();
  try {
    const gels = await gelerSeul(cwd, process.argv[2]);
    const absentes = new Set(gels.filter((g) => !existsSync(g.fichier)).map((g) => g.fichier));
    ecrireGels({ out: (l) => console.error(l) }, gels);
    const egales = gels.filter((g) => readFileSync(g.fichier, 'utf8') === serialiser(g.mesure));
    console.log(JSON.stringify(egales.map((g) => ({ fichier: relative(cwd, g.fichier), ecrite: absentes.has(g.fichier) }))));
  } catch (e) {
    console.error(`analyse : ${e.message}`);
    process.exitCode = 2;
  }
}
