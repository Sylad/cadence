// L1128, L1150 : la maquette qu'un humain a validée pour un lot vaut pour les runs suivants du même lot (passe de correction après revue, run relancé) tant
// que les fichiers d'écran du lot n'ont pas changé en dehors de ses propres runs. Avant, la garde L875 redemandait une maquette à chaque passe : le run
// finissait en attente, « maquette non soumise », sur un écran déjà validé et livré.
// Rien ne se lit dans un texte : l'état des runs du lot (`maquette`, `ecrans`, `integre`, `tete`, `branche`) et les blobs de git. Dans le doute (réponse sans aucun
// code après elle, objet git disparu), la maquette est redemandée. JavaScript, comme maquette-du-run.mjs : v2 l'importe hors de son rootDir.
import { existsSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';
import { consigneMaquette, maquetteDemandee } from './maquette-du-run.mjs';
import { lotDuPlan } from './nouveautes-du-run.mjs';
import { runsDuDepot } from './runs-du-lot.mjs';

/** Les fichiers qui font un écran : pages, styles, composants et gabarits. Un écran écrit en .ts ou .js seul n'est pas reconnu : ses changements ne périment rien. */
const ECRAN = new Set(('htm html xhtml css scss sass less styl vue svelte jsx tsx astro mdx cshtml razor twig hbs handlebars mustache ejs pug haml slim liquid '
  + 'njk jinja jinja2 j2 erb heex phtml jsp ftl').split(' '));
const estFichierEcran = (f) => ECRAN.has(extname(f).slice(1).toLowerCase()) || f.toLowerCase().endsWith('.blade.php');

/** La sortie de git, ou null s'il refuse (commit disparu, dépôt illisible). */
function lire(cwd, ...args) {
  const r = gitSpawnSync(args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
}

/** Les noms d'une sortie `-z` de git, [] quand il refuse ; un journal sans format peut laisser une fin de ligne devant le premier nom d'un commit. */
const noms = (cwd, ...args) => (lire(cwd, ...args) ?? '').split('\0').map((f) => f.replace(/^\n+/, '')).filter(Boolean);

/** Les fichiers d'écran que les commits propres à `ref` ont touchés depuis sa bifurcation d'avec `depuis` ; null sans aucun commit propre, ou illisible. */
export function ecransTouches(cwd, depuis, ref) {
  if (!Number(lire(cwd, 'rev-list', '--count', `${depuis}..${ref}`) ?? 0)) return null;
  return lire(cwd, 'diff', '--name-only', '--no-renames', '-z', `${depuis}...${ref}`)?.split('\0').filter(estFichierEcran) ?? null;
}

/** Le contenu (blob) de chaque fichier au commit `ref` ; un fichier absent n'y est pas ; null si le commit est illisible. */
function contenus(cwd, ref, fichiers) {
  if (!fichiers.length) return new Map();
  const r = lire(cwd, '--literal-pathspecs', 'ls-tree', '--full-tree', '-r', '-z', ref, '--', ...fichiers);
  return r === null ? null : new Map(r.split('\0').filter(Boolean).map((l) => [l.slice(l.indexOf('\t') + 1), l.split(/[ \t]/)[2]]));
}

/** Où lire les commits du run : intégré, sa tête notée à la fin ou à la clôture, sinon sa branche (un run à sa porte, ou tué, n'a pas encore de tête). */
const refDuRun = (e) => e.integre || e.tete || e.clos?.tete || (e.branche && `refs/heads/${e.branche}`);
/** Ce que le run a touché : noté à la fin de chaque session (`ecrans`), relu dans git pour un run d'avant L1128. */
const ecransDuRun = (cwd, e) => e.ecrans ?? (e.base && refDuRun(e) ? ecransTouches(cwd, e.base, refDuRun(e)) : null);

/** Les runs du lot et de ses sous-tâches, du plus ancien au plus récent, hors `id`. */
function runsDuLotEntier(repo, { dossier, lot, id }) {
  const ids = new Set([lot, ...(lotDuPlan(repo, lot)?.tasks ?? []).map((t) => `${lot}/${t?.id}`)]);
  return runsDuDepot(dossier, repo).filter((e) => ids.has(e.lot) && e.id !== id).sort((a, b) => String(a.debut).localeCompare(String(b.debut)));
}

/**
 * Pour chaque fichier d'écran du lot, les contenus que le lot connaît : celui de son dernier run intégré qui l'a touché, et, pour un run rendu sans
 * intégration, le sien (repris à la main) ou, si rien d'intégré ne le précède, celui d'où il partait. null : un commit illisible.
 */
function contenusConnus(cwd, runs) {
  const connus = new Map();
  for (const { e, ecrans } of runs) {
    const fin = contenus(cwd, refDuRun(e), ecrans), depart = e.integre ? new Map() : contenus(cwd, e.base, ecrans);
    if (!fin || !depart) return null;
    for (const f of ecrans) {
      const avant = e.integre ? [] : (connus.get(f) ?? [depart.get(f)]);
      connus.set(f, [...avant, fin.get(f)]);
    }
  }
  return connus;
}

/** Le travail d'un run non intégré est passé dans HEAD : un commit depuis sa base y a mis `blob` dans `f` (ou, sans blob, y a supprimé `f`). */
function repris(cwd, base, f, blob) {
  const filtre = blob ? `--find-object=${blob}` : '--diff-filter=D';
  return !!lire(cwd, '--literal-pathspecs', 'log', '--format=%H', filtre, `${base}..HEAD`, '--', f);
}

/**
 * Un écran écrit en .js ou .ts seul ne se reconnaît pas : le travail d'un run non intégré est ici quand aucun fichier qu'il a changé n'est resté tel
 * qu'avant lui, et que sa branche est fusionnée ou qu'au moins un de ses contenus est passé dans HEAD (copie, cherry-pick, squash). Ses fichiers sont
 * ceux de ses commits absents de HEAD : un rebase pendant le run en met d'autres entre sa base et sa tête.
 */
function travailRepris(cwd, base, ref) {
  const propres = new Set(noms(cwd, 'log', '--no-merges', '--no-renames', '--format=', '--name-only', '-z', `HEAD..${ref}`));
  const net = noms(cwd, 'diff', '--no-renames', '--name-only', '-z', `${base}...${ref}`), touches = propres.size ? net.filter((f) => propres.has(f)) : net;
  const [ici, fin, depart] = ['HEAD', ref, base].map((r) => contenus(cwd, r, touches));
  if (!touches.length || !ici || !fin || !depart || touches.some((f) => ici.get(f) === depart.get(f))) return false;
  return !propres.size || touches.some((f) => repris(cwd, base, f, fin.get(f)));
}

/**
 * La maquette déjà validée du lot, pour un run qui démarre dans `worktree` (son HEAD fait foi) : null s'il n'y en a pas, sinon le run qui l'a fait valider,
 * son dossier, et `changes`, les fichiers d'écran du lot changés depuis par autre chose que ses runs (vide : elle vaut encore ; null : git ne le dit pas).
 * `absent` : le run de la validation n'a pas été intégré et un de ses écrans est encore ici tel qu'avant lui (`diff` : la commande qui montre son travail).
 * Validée : l'humain a répondu et la session a codé ensuite. Une réponse sans commit après elle (corrections jamais reprises) ne prouve rien.
 */
function maquetteValidee(worktree, { dossier, lot, id }) {
  const runs = runsDuLotEntier(worktree, { dossier, lot, id }).map((e) => ({ e, ecrans: ecransDuRun(worktree, e) })).filter((r) => r.ecrans);
  const i = runs.findLastIndex(({ e }) => e.lot === lot && e.maquette?.etat === 'repondue' && !e.maquette.validee_par);
  if (i < 0) return null;
  const suite = runs.slice(i).filter(({ e }) => !e.maquette || e.maquette.etat === 'repondue'); // un run arrêté avant la validation n'a rien fait valider
  const connus = contenusConnus(worktree, suite), ici = connus && contenus(worktree, 'HEAD', [...connus.keys()]);
  const changes = ici ? [...connus].filter(([f, c]) => !c.includes(ici.get(f))).map(([f]) => f).sort() : null;
  const { e, ecrans } = runs[i], avant = e.integre || !ici ? null : contenus(worktree, e.base, ecrans);
  const absent = avant && (ecrans.length ? ecrans.some((f) => ici.get(f) === avant.get(f)) : !travailRepris(worktree, e.base, refDuRun(e)));
  return { run: e.id, dossier: e.maquette.dossier, changes, ...(absent ? { absent: { diff: `git diff ${e.base} ${refDuRun(e)}` } } : {}) };
}

/** La ligne du journal : la maquette validée est reprise, ou pourquoi elle est redemandée. */
function ligneMaquetteValidee(lot, v) {
  if (v.changes?.length === 0) return `maquette du lot ${lot} déjà validée au run ${v.run} : pas redemandée (fichiers d'écran du lot inchangés depuis)`;
  const cause = v.changes ? `fichiers d'écran du lot changés depuis (${v.changes.slice(0, 5).join(', ')}${v.changes.length > 5 ? `, et ${v.changes.length - 5} de plus` : ''})`
    : 'un commit d\'un run du lot ne se lit plus dans git';
  return `la maquette validée au run ${v.run} ne vaut plus : ${cause} ; une maquette est redemandée`;
}

/** Le paragraphe du brief d'un run dont la maquette est déjà validée ; un dossier retiré depuis n'est pas cité. */
function consigneMaquetteValidee(lot, { run, dossier, absent }) {
  const page = join(dossier, 'index.html');
  const ecran = absent ? `Mais le run ${run} n'a pas été intégré : son écran n'est pas dans ce worktree (son travail : \`${absent.diff}\`), code-le d'après la maquette`
    : 'Et l\'écran existe : travaille à partir de l\'écran en place';
  return `Maquette déjà validée au run ${run}${existsSync(page) ? ` : \`${page}\`` : ' (son dossier n\'est plus là)'}. Le lot ${lot} ajoute un écran, l'humain a répondu `
    + `à sa maquette et la session l'a codée ensuite : ne refais pas de maquette et n'en pose pas la question. ${ecran} et de la demande ci-dessus. `
    + 'Si la demande ci-dessus conteste cette maquette, la demande l\'emporte. N\'écris pour ce lot ni fiche d\'écran (`fiche.yaml`) ni tests d\'acceptation scellés.\n\n';
}

/** L'étape posée dans l'état du run `e` et son paragraphe du brief : franchie d'avance si un run du lot a déjà fait valider la maquette et que l'écran n'a pas changé. */
export function poserEtape(e, lot, quand, out) {
  const demandee = maquetteDemandee(e.worktree, quand), v = maquetteValidee(e.worktree, { dossier: dirname(e.fichier), lot, id: e.id });
  if (v) out(`cadence run ${e.id} : ${ligneMaquetteValidee(lot, v)}`);
  const vaut = v?.changes?.length === 0;
  e.maquette = vaut ? { ...demandee, etat: 'repondue', dossier: v.dossier, validee_par: v.run } : demandee;
  return vaut ? consigneMaquetteValidee(lot, v) : consigneMaquette(lot, demandee.dossier);
}
