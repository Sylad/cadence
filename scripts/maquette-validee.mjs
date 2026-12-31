// L1128, L1150 : la maquette qu'un humain a validée pour un lot vaut pour les runs suivants du même lot (passe de correction après revue, run relancé) tant
// que les fichiers d'écran du lot n'ont pas changé en dehors de ses propres runs. Avant, la garde L875 redemandait une maquette à chaque passe : le run
// finissait en attente, « maquette non soumise », sur un écran déjà validé et livré.
// Aucun texte libre n'est interprété : l'état des runs du lot (`maquette`, `ecrans`, `integre`, `tete`, `branche`) et les blobs de git ; d'un sujet de commit, la
// seule portée, pour un état d'avant L1342. Dans le doute (réponse sans aucun code après elle, objet git disparu), la maquette est redemandée.
// JavaScript, comme maquette-du-run.mjs : v2 l'importe hors de son rootDir.
import { existsSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';
import { consigneMaquette, maquetteDemandee } from './maquette-du-run.mjs';
import { DOSSIER_NOUVEAUTES, formatDuPlan, nomsDuRun } from './nouveautes-du-run.mjs';
import { TRAILER_GEL, TRAILER_REGENERATION } from './regeneration.mjs';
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
function ecransTouches(cwd, depuis, ref) {
  if (!Number(lire(cwd, 'rev-list', '--count', `${depuis}..${ref}`) ?? 0)) return null;
  return lire(cwd, 'diff', '--name-only', '--no-renames', '-z', `${depuis}...${ref}`)?.split('\0').filter(estFichierEcran) ?? null;
}

/** Ce qu'une session écrit à côté du code : contrat, carte, plan, changelog et ses fragments, Nouveautés. Un plan illisible reste compté comme du code. */
function horsCode(cwd) {
  let plan = '';
  try { plan = relative(cwd, formatDuPlan(cwd).fichier); } catch { /* cadence.yaml illisible */ }
  return ['.cadence', 'changelog.d', 'CHANGELOG.md', DOSSIER_NOUVEAUTES, ...(plan && !plan.startsWith('..') ? [plan] : [])].map((f) => `:(top,exclude,literal)${f}`);
}

/**
 * L1342 : l'étape maquette `m` d'un run, avec `codee` : la session a commité du code depuis la première réponse de l'humain. Lu dans les commits propres
 * au run (`ref`, absents de `cible`) avant l'intégration : après, ceux que la cible a reçus ne s'en distinguent plus. Un commit suit la réponse par sa date
 * d'auteur, à la seconde (le rebase refait la date de commit), ou, si elle est plus ancienne (`commit --amend` d'une ébauche), par un contenu qu'aucun
 * commit de la tête d'alors (`tete_reponse`) ne porte. Les commits de cadence run (régénération, gel) ne sont pas de la session. Sans commit propre
 * (QA après livraison) ou illisible, rien ne change. `garder` : parmi ces commits, ceux dont le sujet est retenu.
 */
export function noterCode(cwd, cible, m, ref = 'HEAD', garder = () => true) {
  if (!m?.reponses?.length || !Number(lire(cwd, 'rev-list', '--count', `${cible}..${ref}`) ?? 0)) return m;
  // Une ligne par commit : sa date d'auteur, une espace, son sujet.
  const session = (...plage) => lire(cwd, 'log', '--no-merges', '--format=%aI %s', '--invert-grep', `--grep=^${TRAILER_REGENERATION}: `, `--grep=^${TRAILER_GEL}: `,
    ...plage, `^${cible}`, '--', ':/', ...horsCode(cwd))?.split('\n').filter((l) => l && garder(l.slice(l.indexOf(' ') + 1)));
  const commits = session(ref), reponse = Math.floor(Date.parse(m.reponses[0]) / 1000) * 1000;
  if (!commits) return m;
  const change = () => !!m.tete_reponse && !!session('--cherry-pick', '--right-only', `${m.tete_reponse}...${ref}`)?.length;
  return { ...m, codee: commits.some((l) => Date.parse(l.split(' ')[0]) >= reponse) || change() };
}

/** Les fichiers d'écran du run `e` (L1150) et si sa session a codé la maquette, notés dans son état avant que la cible contienne ses commits. */
export function noterEcran(e) {
  if (e.lot) e.ecrans = ecransTouches(e.worktree, e.cible, 'HEAD') ?? e.ecrans;
  e.maquette = noterCode(e.worktree, e.cible, e.maquette);
}

/** La tête du run à la première réponse de l'humain, notée dans l'étape `m` : ce qui était déjà commité avant elle (noterCode). */
export function noterTete(cwd, m) {
  const tete = m?.reponses?.length === 1 && !m.tete_reponse ? lire(cwd, 'rev-parse', 'HEAD')?.trim() : '';
  return tete ? { ...m, tete_reponse: tete } : m;
}
/** Les noms que cite la portée d'un sujet conventionnel : « fix(L1, L2/t1): … » donne L1 et L2/t1. */
const portee = (sujet) => /^\w+\(([^)]*)\)!?:/.exec(sujet)?.[1].split(',').map((n) => n.trim()) ?? [];

/**
 * La session a codé la maquette. Un état d'avant L1342 ne le note pas : ses fichiers d'écran le disent. Sans eux (écran en .js ou .ts), ses commits depuis sa
 * base le disent, ceux dont la portée cite le lot (`noms`) : la cible arrivée par le rebase s'y mêle. Ni l'un ni l'autre : on ne sait pas, elle est redemandée.
 */
const codee = (cwd, noms, { e, ecrans }) => e.maquette.codee ?? (ecrans.length > 0
  || !!(e.base && noterCode(cwd, e.base, e.maquette, refDuRun(e), (sujet) => portee(sujet).some((n) => noms.has(n)))?.codee));

/** Le contenu (blob) de chaque fichier au commit `ref` ; un fichier absent n'y est pas ; null si le commit est illisible. */
function contenus(cwd, ref, fichiers) {
  if (!fichiers.length) return new Map();
  const r = lire(cwd, '--literal-pathspecs', 'ls-tree', '--full-tree', '-r', '-z', ref, '--', ...fichiers);
  return r === null ? null : new Map(r.split('\0').filter(Boolean).map((l) => [l.slice(l.indexOf('\t') + 1), l.split(/[ \t]/)[2]]));
}

/** Où lire les commits du run : intégré, sa tête notée à la fin ou à la clôture, sinon sa branche (un run à sa porte, ou tué : une tête notée date d'avant). */
const refDuRun = (e) => e.integre || (e.etat !== 'en-cours' && e.tete) || e.clos?.tete || (e.branche ? `refs/heads/${e.branche}` : e.tete);
/** L'état d'un run jamais intégré, relu dans ses commits absents d'ici : une session tuée n'a rien noté de ce qu'elle a commité. Repris ici, il reste tel quel. */
function relu(cwd, e) {
  const ref = !e.integre && refDuRun(e), ecrans = ref ? ecransTouches(cwd, 'HEAD', ref) : null;
  return ecrans ? { ...e, ecrans: [...new Set([...(e.ecrans ?? []), ...ecrans])], maquette: e.maquette?.codee ? e.maquette : noterCode(cwd, 'HEAD', e.maquette, ref) } : e;
}
/**
 * Ce que le run a touché : noté à la fin de chaque session (`ecrans`), relu dans git pour un run d'avant L1128 ; et ce que ses commits de régénération
 * (run.regenerate), joués après la session, ont écrit.
 */
function ecransDuRun(cwd, e) {
  const ref = e.base && refDuRun(e), notes = e.ecrans ?? (ref ? ecransTouches(cwd, e.base, ref) : null);
  if (!notes || !ref) return notes;
  const regeneres = noms(cwd, 'log', '--no-renames', '--format=', '--name-only', '-z', `--grep=^${TRAILER_REGENERATION}: ${e.id}$`, `${e.base}..${ref}`);
  return [...new Set([...notes, ...regeneres.filter(estFichierEcran)])];
}

/** Les runs lancés sous un des noms `ids` (le lot et ses sous-tâches), du plus ancien au plus récent, hors `id`. */
function runsDesNoms(repo, ids, { dossier, id }) {
  return runsDuDepot(dossier, repo).filter((e) => ids.has(e.lot) && e.id !== id).sort((a, b) => String(a.debut).localeCompare(String(b.debut)));
}

/** Le travail d'un run non intégré est passé dans HEAD : un commit depuis sa base y a mis `blob` dans `f` (ou, sans blob, y a supprimé `f`). */
function repris(cwd, base, f, blob) {
  const filtre = blob ? `--find-object=${blob}` : '--diff-filter=D';
  return !!lire(cwd, '--literal-pathspecs', 'log', '--format=%H', filtre, `${base}..HEAD`, '--', f);
}

/**
 * Pour chaque fichier d'écran du lot, les contenus que le lot connaît : ceux de `socle`, puis celui de son dernier run intégré qui l'a touché, et, pour un
 * run rendu sans intégration, le sien (repris à la main) ou, tant qu'il n'est jamais passé dans HEAD, celui d'où il partait. null : un commit illisible.
 */
function contenusConnus(cwd, runs, socle) {
  const connus = new Map(socle);
  for (const { e, ecrans } of runs) {
    const fin = contenus(cwd, refDuRun(e), ecrans), depart = e.integre ? new Map() : contenus(cwd, e.base, ecrans);
    if (!fin || !depart) return null;
    for (const f of ecrans) {
      const avant = e.integre || repris(cwd, e.base, f, fin.get(f)) ? [] : (connus.get(f) ?? [depart.get(f)]);
      connus.set(f, [...avant, fin.get(f)]);
    }
  }
  return connus;
}

/**
 * Les contenus connus des écrans du lot depuis la validation au run `runs[i]`. L'écran validé est celui de tout le lot, pas seulement ce que ce run a
 * touché : un fichier écrit avant lui part de ce qu'il était à la fin de ce run, et de ce qu'en a fait un run d'avant fusionné seulement depuis.
 * null : un commit illisible.
 */
function contenusDepuisValidation(cwd, runs, i) {
  const franchi = ({ e }) => !e.maquette || e.maquette.etat === 'repondue'; // un run arrêté avant la validation n'a rien fait valider
  const suite = runs.slice(i).filter(franchi), avant = runs.slice(0, i).filter(franchi), vu = refDuRun(runs[i].e);
  const anciens = new Set(avant.flatMap((r) => r.ecrans).filter((f) => !runs[i].ecrans.includes(f))), socle = contenus(cwd, vu, [...anciens]);
  if (!socle) return null;
  const tardifs = avant.filter((r) => lire(cwd, 'merge-base', '--is-ancestor', refDuRun(r.e), vu) === null)
    .map((r) => ({ e: r.e, ecrans: r.ecrans.filter((f) => anciens.has(f)) }));
  return contenusConnus(cwd, [...tardifs, ...suite], [...anciens].map((f) => [f, [socle.get(f)]]));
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
 * Validée : l'humain a répondu et la session a codé ensuite (`codee`). Une réponse sans code après elle (corrections jamais reprises) ne prouve rien.
 */
function maquetteValidee(worktree, { dossier, lot, id }) {
  const { soi, tous, entier } = nomsDuRun(worktree, lot);
  const runs = runsDesNoms(worktree, tous, { dossier, id }).map((x) => relu(worktree, x)).map((e) => ({ e, ecrans: ecransDuRun(worktree, e) })).filter((r) => r.ecrans);
  const i = runs.findLastIndex((r) => soi.has(r.e.lot) && r.e.maquette?.etat === 'repondue' && !r.e.maquette.validee_par && codee(worktree, entier, r));
  if (i < 0) return null;
  const connus = contenusDepuisValidation(worktree, runs, i), ici = connus && contenus(worktree, 'HEAD', [...connus.keys()]);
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
