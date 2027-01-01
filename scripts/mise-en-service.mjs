#!/usr/bin/env node
// Mise en service : le `raf` et le `cadence` du PATH vivent dans une copie séparée du dépôt de travail
// (un worktree git détaché, construit là), mise à jour par le lead après revue, jamais par une session de vague.
//   node scripts/mise-en-service.mjs <sha | v<x.y.z>> [--root dossier] [--bin-dir dossier] [--repo dépôt] [--mod-dir dossier]
// <root>/releases/<sha12> : un worktree détaché par version mise en service ; <root>/service : lien vers la version en cours ;
// <bin-dir>/raf et <bin-dir>/cadence : liens vers <root>/service/bin/*.js.
// <mod-dir> (défaut ~/.claude/mods/cadence-hud) : copie locale du mod cadence-hud, recopiée depuis plugins/cadence-hud de la version.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { copiesTenues, noterTenues, servieLe } from './copies-tenues.mjs';
import { lireDerives } from './derives-du-plan.mjs';
import { gitSpawnSync, gitSync } from './git-tampon.mjs';
import { passeClose } from './passage-clos.mjs';
import { noterRefus } from './refus-journal.mjs';

const git = (repo, ...args) => gitSync(args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// vrai quand git sort à 0 (execFileSync levait sur un code non nul, un signal ou un lancement impossible : status null)
const gitOk = (repo, ...args) => gitSpawnSync(args, { cwd: repo, stdio: 'ignore' }).status === 0;

/** Posé à la fin d'une installation réussie : sans lui, le dossier de la version n'est pas servi. */
const COMPLETE = '.mise-en-service-ok';

/** Versions gardées en plus de celle qui est servie : les 3 mises en service juste avant elle (retour en arrière). */
const KEPT_BEFORE = 3;

export const defaultRoot = () => join(homedir(), '.local', 'share', 'cadence');
export const defaultBinDir = () => join(homedir(), '.local', 'bin');
/** Copie locale du mod cadence-hud, celle que CLAUDE_CODE_PLUGIN_DIRS fait charger à Claude Code. */
export const defaultModDir = () => join(homedir(), '.claude', 'mods', 'cadence-hud');

/** Recopie le mod de la version mise en service ; `.claude-plugin/types` (généré par Claude Code dans la copie) n'est ni copié ni effacé. */
function rsyncMod(source, modDir) {
  execFileSync('rsync', ['-a', '--delete', '--exclude=/.claude-plugin/types', `${source}/`, `${modDir}/`], { stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * Met à jour la copie locale du mod depuis `<dir>/plugins/cadence-hud`. Une copie absente n'est pas créée (une machine sans le mod
 * n'en reçoit pas) ; un échec est rendu dans `error`, jamais levé : la version est déjà en service.
 */
function mettreAJourMod({ dir, modDir, syncMod }) {
  const source = join(dir, 'plugins', 'cadence-hud');
  if (!existsSync(source)) return { updated: false, dir: modDir, reason: 'sans source' };
  if (!existsSync(modDir)) return { updated: false, dir: modDir, reason: 'absente' };
  try {
    syncMod(source, modDir);
    return { updated: true, dir: modDir };
  } catch (e) {
    return { updated: false, dir: modDir, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Statut des lots du plan du dépôt, tel que HEAD le porte (plan: de cadence.yaml, sinon .cadence/raf.yaml),
 * archive comprise : la même lecture fusionnée que `Plan.lots()` — les lots de `<dossier du plan>/archive/<année>.yaml` sont des lots du plan.
 * Rend aussi le chemin du plan (L1180), le nom du projet (`project:`) et les lots eux-mêmes (L1290).
 */
function planStatuses(repo) {
  let planFile = '.cadence/raf.yaml';
  if (existsSync(join(repo, 'cadence.yaml'))) {
    const cfg = parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8')) ?? {};
    if (typeof cfg.plan === 'string') planFile = cfg.plan;
    else if (cfg.plan && typeof cfg.plan.path === 'string') planFile = cfg.plan.path;
  }
  const lire = (file) => parse(git(repo, 'show', `HEAD:${file}`));
  const archiveDir = `${dirname(planFile)}/archive`;
  let years = [];
  try {
    years = git(repo, 'ls-tree', '--name-only', `HEAD:${archiveDir}`).split('\n').filter((f) => /^\d{4}\.yaml$/.test(f)).sort();
  } catch {
    years = []; // pas de dossier d'archive sous HEAD
  }
  const courant = lire(planFile);
  const lots = [...years.flatMap((y) => lire(`${archiveDir}/${y}`)?.lots ?? []), ...(courant?.lots ?? [])];
  const status = new Map(lots.map((l) => [String(l.id), String(l.status)]));
  return { status, parId: new Map(lots.map((l) => [String(l.id), l])), planFile, projet: courant?.project };
}

/**
 * Un commit qui ne compte pour aucun lot : « plan: … », ou (L1180) un commit dont chaque fichier est du plan — même définition que `planSideAt`
 * (src/plan/plan-side.ts) : le plan, `.cadence/**`, `plan.onWrite.files` et `plan.generated` du cadence.yaml de ce commit, jamais cadence.yaml.
 */
function horsLots(repo, commit, subject, planFile) {
  let d = { produits: [], generes: [] };
  try {
    d = lireDerives(parse(git(repo, 'show', `${commit}:cadence.yaml`))?.plan);
  } catch {
    // pas de cadence.yaml lisible à ce commit : le plan et .cadence/ seuls
  }
  const side = (f) => f === planFile || f.startsWith('.cadence/') || d.produits.includes(f) || d.generes.some((g) => f === g || f.startsWith(`${g}/`));
  const files = git(repo, 'diff-tree', '--no-commit-id', '--name-only', '-r', '--root', commit).split('\n').filter(Boolean);
  return /^plan:/.test(subject) || (files.length > 0 && files.every((f) => f !== 'cadence.yaml' && side(f)));
}

/** Sha actuellement en service (nom du dossier de la version), ou undefined. */
function servedSha(root) {
  try {
    const target = readlinkSync(join(root, 'service'));
    return target.split('/').pop();
  } catch {
    return undefined;
  }
}

/** Refuse (lève) un sha qui n'est pas le code accepté ; retourne le sha complet. */
export function checkAccepted(repo, rev) {
  let sha;
  try {
    sha = git(repo, 'rev-parse', '--verify', `${rev}^{commit}`);
  } catch {
    const fetch = RELEASE_TAG.test(rev) ? ` (tag d'une version publiée absent d'ici : git fetch --tags d'abord)` : '';
    throw new Error(`mise en service refusée : « ${rev} » n'est pas un commit du dépôt${fetch}`);
  }
  if (!gitOk(repo, 'merge-base', '--is-ancestor', sha, 'HEAD')) {
    throw new Error(`mise en service refusée : ${sha.slice(0, 7)} n'est pas un ancêtre de HEAD (code non accepté)`);
  }
  return sha;
}

/** Les lots qu'un sujet cite : la portée « type(L1, L2/t3): » décide seule ; sans portée citant un lot, tout le sujet est lu (« fix: L3/t1 »). Le lot d'un autre projet (« beta:L2 ») n'en est pas un. */
function lotsCites(subject, projet) {
  const LOT = /(?<![\w-])L\d+(?![\w.]*\w)/g;
  const sujet = projet ? subject.replace(/(?<=[(,\s])([\w.-]+):L\d+/g, (cite, nom) => (nom === projet ? cite : '')) : subject;
  const scope = /^[a-z]+\(([^)]*)\)!?:/.exec(sujet)?.[1] ?? '';
  return scope.match(LOT) ?? sujet.match(LOT) ?? [];
}

/** <commit> est-il exactement ce que `git revert <cible>` écrit sur son parent ? L'arbre décide, pas le titre ; un conflit ou un git sans --merge-base (< 2.40) : non. */
function annuleEnEntier(repo, commit, cible) {
  try {
    return git(repo, 'merge-tree', '--write-tree', `--merge-base=${cible}`, `${commit}^`, `${cible}^`) === git(repo, 'rev-parse', `${commit}^{tree}`);
  } catch {
    return false;
  }
}

/** Les commits sous <sha> : jour et date d'auteur (L1290), sujet, et shas complets que le corps dit annuler (« This reverts commit … », écrit par git revert). */
function historique(repo, sha) {
  const log = git(repo, 'log', '--format=%H%x01%cs%x01%aI%x01%s%x01%B%x02', sha);
  return new Map(log.split('\u0002').filter((r) => r.trim()).map((r) => {
    const [commit, day, authored, subject, corps] = r.trim().split('\u0001');
    return [commit, { day, authored, subject, cibles: [...new Set([...corps.matchAll(/This reverts commit ([0-9a-f]{40})/g)].map((m) => m[1]))] }];
  }));
}

/**
 * Les lots cités par les commits (scope « type(L123): ») entre le sha déjà en service et <sha> (le seul <sha>, au premier service) doivent être rendus
 * (done, ou passage clos d'un lot récurrent, L1290) ; tout autre lot, abandonné ou remis à faire, passe si chacun de ses commits est annulé par un
 * git revert présent sous <sha> (L1358).
 * L1361 : une annulation dont la cible est hors de ces commits fait regarder tous les commits du lot sous <sha> ; et une annulation se reconnaît
 * au titre par défaut de git, ou à son contenu quand le titre est autre (« revert(L851): … »).
 */
export function checkLotsDone(repo, sha, served) {
  const { status, parId, planFile, projet } = planStatuses(repo);
  const range = served && gitOk(repo, 'merge-base', '--is-ancestor', served, sha) ? [`${served}..${sha}`] : ['-1', sha];
  const open = new Set();
  const aAnnuler = new Map(); // lot non rendu -> shas de ses commits, qui doivent tous être annulés
  const SEP = '\u0001';
  const log = git(repo, 'log', `--format=%H${SEP}%cs${SEP}%aI${SEP}%s`, ...range);
  for (const line of log.split('\n')) {
    const [commit, day, authored, subject] = line.split(SEP);
    if (!subject || horsLots(repo, commit, subject, planFile)) continue;
    for (const id of lotsCites(subject, projet).filter((i) => !passeClose(parId.get(i), { sha: commit, day, authored }))) {
      if (status.get(id) !== 'done') aAnnuler.set(id, [...(aAnnuler.get(id) ?? []), commit]);
    }
  }
  if (aAnnuler.size) {
    const commits = historique(repo, sha);
    const reverted = new Set([...commits.values()].flatMap((c) => c.cibles));
    const duMemeLot = (id, c) => commits.has(c) && lotsCites(commits.get(c).subject, projet).includes(id);
    // un commit annulant n'est pas du travail du lot ; annuler une annulation (rétablir), ou le travail d'un autre lot sous un titre à soi, en est
    // (reste, mineur laissé de la revue de L1358 : « Revert "Revert "…"" » compte comme une annulation)
    const estAnnulation = (id, c) => {
      const { subject, cibles } = commits.get(c);
      if (/^Revert "/.test(subject)) return !cibles.some((t) => commits.has(t) && !/^Revert "/.test(commits.get(t).subject) && estAnnulation(id, t));
      return cibles.length === 1 && duMemeLot(id, cibles[0]) && !estAnnulation(id, cibles[0]) && annuleEnEntier(repo, c, cibles[0]);
    };
    for (const [id, vus] of aAnnuler) {
      // sans cible écrite, on ne sait pas ce qui est annulé ; une cible qui ne cite pas ce lot (seulement nommé par le titre) ne dit rien de lui
      const cibleHorsPlage = vus.some((c) => estAnnulation(id, c) && (!commits.get(c).cibles.length || commits.get(c).cibles.some((t) => !vus.includes(t) && duMemeLot(id, t))));
      // L1290 : le travail d'un passage clos reste accepté, aussi quand tous les commits du lot sont regardés
      const duLot = cibleHorsPlage
        ? [...commits].filter(([c, { subject, day, authored }]) => lotsCites(subject, projet).includes(id)
          && !passeClose(parId.get(id), { sha: c, day, authored }) && !horsLots(repo, c, subject, planFile)).map(([c]) => c)
        : vus;
      if (duLot.some((c) => !reverted.has(c) && !estAnnulation(id, c))) open.add(`${id} (${status.get(id) ?? 'absent du plan'})`);
    }
  }
  if (open.size) {
    throw new Error(`mise en service refusée : lot non accepté au-dessous de ${sha.slice(0, 7)} — ${[...open].join(', ')} (raf done d'abord, après la revue)`);
  }
}

/** Tag d'une version publiée : `v<x.y.z>`, préversion admise. */
const RELEASE_TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/**
 * Le commit que le registre npm donne pour `<name>@<version>` : `npm view <name>@<version> gitHead --json`, 10 s au plus.
 * Rend `{ gitHead }` (sha complet) ou `{ raison }` : version inconnue du registre, version publiée sans gitHead, registre injoignable.
 */
function npmGitHead(name, version) {
  const r = spawnSync('npm', ['view', `${name}@${version}`, 'gitHead', '--json'], { encoding: 'utf8', timeout: 10_000 });
  if (r.status !== 0) return { raison: /"E404"/.test(r.stdout) ? `le registre npm ne connaît pas ${name}@${version}` : 'registre npm injoignable' };
  try {
    return { gitHead: JSON.parse(r.stdout) };
  } catch {
    return {}; // publiée sans gitHead : npm n'imprime rien
  }
}

/**
 * `<rev>` est-il le tag d'une version PUBLIÉE ? Un tag `v<x.y.z>` du dépôt dont le package.json porte <x.y.z> et qui pointe
 * EXACTEMENT le commit publié : le sha du tag égale le gitHead que le registre npm donne pour `<nom>@<x.y.z>` (`gitHeadPublie(name, version)`,
 * injectable, rend `{ gitHead }` ou `{ raison }`). Un tag annoté ne prouve rien (les releases posent un tag léger), un tag déplacé sur un autre
 * commit non plus. Rend null (pas un tag de version), `{ version, ref, proof }` (publiée) ou `{ version, ref, refus }` (tag de version sans
 * preuve : registre injoignable, gitHead absent ou différent — la porte des lots s'applique, `refus` dit pourquoi).
 * Une version publiée a déjà passé les gardes de publication : la porte des lots ne lui est pas rejouée (un sha quelconque la garde).
 */
export function versionPubliee(repo, rev, gitHeadPublie = npmGitHead) {
  const m = RELEASE_TAG.exec(rev);
  if (!m) return null;
  const ref = `refs/tags/${rev}`;
  if (!gitOk(repo, 'rev-parse', '--verify', '--quiet', ref)) return null;
  let pkg;
  let sha;
  try {
    pkg = JSON.parse(git(repo, 'show', `${ref}:package.json`));
    sha = git(repo, 'rev-parse', '--verify', `${ref}^{commit}`);
  } catch {
    return null;
  }
  if (!pkg || pkg.version !== m[1] || typeof pkg.name !== 'string') return null;
  const { gitHead, raison } = gitHeadPublie(pkg.name, m[1]);
  if (gitHead === sha) return { version: m[1], ref, proof: 'registre npm' };
  const ecart = /^[0-9a-f]{40}$/.test(gitHead)
    ? `le tag ${rev} pointe ${sha.slice(0, 7)}, le registre npm donne ${gitHead.slice(0, 7)} pour ${pkg.name}@${m[1]}`
    : `le registre npm ne donne pas de gitHead pour ${pkg.name}@${m[1]}`;
  return { version: m[1], ref, refus: raison || ecart };
}

/** Les gardes d'entrée : un ancêtre de HEAD et la porte des lots, sauf pour le tag d'une version publiée, qui passe seul. Rend le sha, la version publiée ou null, et `refus`
 * quand un tag de version n'a pas eu l'exception.
 * L964 : une version publiée passe même quand HEAD ne la contient pas (dépôt du lead pas encore tiré après `git fetch --tags`, branche d'un run) :
 * le commit publié a passé banc, porte et évals, et le tour donne `git fetch --tags && npm run service -- v<x.y.z>` sans pull. */
function porte(repo, rev, root, gitHeadPublie) {
  const tag = versionPubliee(repo, rev, gitHeadPublie);
  if (tag?.proof) return { sha: git(repo, 'rev-parse', '--verify', `${tag.ref}^{commit}`), published: tag };
  const sha = checkAccepted(repo, tag ? tag.ref : rev);
  const served = servedSha(root);
  const servedFull = served && existsSync(join(root, 'releases', served)) ? git(join(root, 'releases', served), 'rev-parse', 'HEAD') : undefined;
  const refus = tag ? `exception « version publiée » non appliquée à v${tag.version} : ${tag.refus} ; la porte des lots s'applique` : undefined;
  try {
    checkLotsDone(repo, sha, servedFull);
  } catch (e) {
    throw new Error([e.message, refus].filter(Boolean).join('\n'));
  }
  return { sha, published: null, refus };
}

function replaceLink(target, link) {
  mkdirSync(dirname(link), { recursive: true });
  const tmp = `${link}.tmp-${process.pid}`;
  rmSync(tmp, { force: true });
  symlinkSync(target, tmp);
  renameSync(tmp, link); // atomique : jamais de lien manquant en cours de route
}

/**
 * L1389 : après la bascule, le lien ne dit plus quelle copie un processus vivant a chargée : notée ici, juste avant. Une note qui ne s'écrit pas lève,
 * rien n'a changé. Rend la seconde lecture, à jouer juste après la bascule, pour un processus parti entre les deux. Rien au premier service.
 */
function noterAvantBascule({ root, releases, ancienne, nouvelle }) {
  if (!ancienne) return () => {};
  const tenue = { root, releases, ancienne, nouvelle, servieDepuis: servieLe(join(releases, ancienne, COMPLETE)) };
  try {
    noterTenues(tenue);
  } catch (e) {
    throw new Error(`mise en service interrompue, rien n'a changé : la copie que tient un processus vivant n'a pas pu être notée (${e.message})`);
  }
  return () => noterTenues({ ...tenue, apres: true });
}

/**
 * Construit <sha> dans <root>/releases/<sha12> puis bascule <root>/service et les liens du bin-dir.
 * Un tag `v<x.y.z>` qui pointe le commit publié (voir `versionPubliee`) passe sans la porte des lots ; tout autre rev la passe.
 * Met aussi à jour la copie locale du mod cadence-hud (`modDir`). `install(dir)` (défaut : npm ci sans scripts puis tsc) est injectable pour les tests, comme
 * `syncMod(source, modDir)`, `inUse(releases)` (copies à ne pas retirer) et `launchDirs` (dossiers de lancement dont on lit les vagues non terminées, voir
 * `copiesDesVaguesNonFinies`).
 */
export function mettreEnService({ repo, rev, root = defaultRoot(), binDir = defaultBinDir(), install = installAndBuild, inUse = copiesUtilisees, launchDirs = lanceursConnus(repo), modDir = defaultModDir(), syncMod = rsyncMod, gitHeadPublie = npmGitHead }) {
  const { sha, published, refus } = porte(repo, rev, root, gitHeadPublie);

  const releases = join(root, 'releases');
  const dir = join(releases, sha.slice(0, 12));
  mkdirSync(releases, { recursive: true });
  // un dossier sans marqueur est une installation interrompue (Ctrl-C, kill) : on le refait, on ne le sert jamais
  if (!existsSync(join(dir, COMPLETE))) {
    if (existsSync(dir)) {
      gitOk(repo, 'worktree', 'remove', '--force', dir);
      rmSync(dir, { recursive: true, force: true });
      gitOk(repo, 'worktree', 'prune');
    }
    git(repo, 'worktree', 'add', '--detach', dir, sha);
    try {
      install(dir);
      writeFileSync(join(dir, COMPLETE), `${sha}\n`);
    } catch (e) {
      gitOk(repo, 'worktree', 'remove', '--force', dir);
      throw new Error(`mise en service interrompue, rien n'a changé : ${e instanceof Error ? e.message : e}`);
    }
  }
  // L1389 : la copie servie est relue ici, l'installation a duré des minutes
  const noterApres = noterAvantBascule({ root, releases, ancienne: servedSha(root), nouvelle: sha.slice(0, 12) });
  // le marqueur date la dernière mise en service de la version (pas son installation) : l'ordre de mise en service décide de la rétention
  const now = new Date();
  utimesSync(join(dir, COMPLETE), now, now);
  replaceLink(dir, join(root, 'service'));
  for (const [name, js] of [['raf', 'raf.js'], ['cadence', 'cadence.js']]) replaceLink(join(root, 'service', 'bin', js), join(binDir, name));
  // La version est déjà en service : une purge qui échoue (droits, fichier tenu) est un avertissement, jamais un échec de la mise en service.
  let purge;
  try {
    noterApres();
    purge = purger({ repo, releases, current: sha.slice(0, 12), inUse: (r) => new Set([...inUse(r), ...copiesTenues(root), ...copiesDesVaguesNonFinies(r, launchDirs)]) });
  } catch (e) {
    purge = { removed: 0, kept: 0, freedBytes: 0, error: e instanceof Error ? e.message : String(e) };
  }
  return { sha, dir, fingerprint: fingerprint(dir), purge, mod: mettreAJourMod({ dir, modDir, syncMod }), published, refus };
}

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/**
 * Rend `note(path)` qui ajoute à `used` le nom de la copie de `releases` que `path` désigne (la copie elle-même ou un
 * chemin dessous). /proc/<pid>/cwd et /proc/<pid>/exe donnent toujours le chemin réel : si `releases` (ou une copie) passe
 * par un lien symbolique (--root, home), on compare aussi au chemin résolu, sinon le processus ne serait pas vu.
 */
function noteurDeCopies(releases, used) {
  const roots = [...new Set([releases, real(releases)])];
  let copies = [];
  try {
    copies = readdirSync(releases).map((name) => ({ name, path: real(join(releases, name)) }));
  } catch {
    /* dossier absent : rien à retenir */
  }
  return (path) => {
    for (const root of roots) {
      if (path.startsWith(`${root}/`)) used.add(path.slice(root.length + 1).split('/')[0]);
    }
    for (const copy of copies) {
      if (path === copy.path || path.startsWith(`${copy.path}/`)) used.add(copy.name);
    }
  };
}

/** Dossiers de lancement connus : le dépôt, et le dossier de chaque vague que le registre de l'orchestrateur (waves/<pid>.json, vivante ou non) a gardé. */
export function lanceursConnus(repo, env = process.env) {
  const dirs = new Set([repo]);
  const home = env.CADENCE_HOME || join(env.HOME || homedir(), '.cadence', 'orchestrate');
  try {
    for (const n of readdirSync(join(home, 'waves'))) {
      if (!n.endsWith('.json')) continue;
      try {
        const cwd = JSON.parse(readFileSync(join(home, 'waves', n), 'utf8')).cwd;
        if (typeof cwd === 'string' && cwd) dirs.add(cwd);
      } catch {
        /* fichier illisible : ignoré */
      }
    }
  } catch {
    /* pas de registre */
  }
  return [...dirs];
}

/**
 * Copies visées par `tool/node_modules` de l'instantané d'une vague NON terminée (suspendue, interrompue, en cours) des
 * dossiers de lancement donnés (`<dossier>/.cadence/runs/<vague>/`) : `orchestrate --resume` relance cet instantané, qui
 * charge ses dépendances par ce lien. Seules les vagues de ces dossiers sont connues : le registre ne garde pas les vagues
 * mortes, il n'y a pas de recherche sur tout le disque ; une vague d'ailleurs est réparée à la reprise (`--resume` relie le lien pendu).
 */
export function copiesDesVaguesNonFinies(releases, launchDirs) {
  const used = new Set();
  const note = noteurDeCopies(releases, used);
  for (const launch of launchDirs) {
    const runs = join(launch, '.cadence', 'runs');
    let waves = [];
    try {
      waves = readdirSync(runs);
    } catch {
      continue;
    }
    for (const id of waves) {
      try {
        if (JSON.parse(readFileSync(join(runs, id, 'wave.json'), 'utf8')).status === 'done') continue;
      } catch {
        if (!existsSync(join(runs, id, 'wave.json'))) continue; // pas une vague
        // wave.json illisible : une vague illisible n'est pas terminée, on la protège
      }
      try {
        const modules = join(runs, id, 'tool', 'node_modules');
        note(resolve(dirname(modules), readlinkSync(modules)));
      } catch {
        /* pas d'instantané, ou pas un lien */
      }
    }
  }
  return used;
}

/**
 * Dossiers des copies dont un processus vivant dépend : son cwd, son binaire ou un argument de sa ligne de commande
 * (`node …/bin/raf.js`), résolus par realpath ; et, pour chacun de ces chemins, le `node_modules` d'un dossier
 * ancêtre qui est un lien (l'instantané d'une vague, `tool/node_modules`, renvoie à la copie qui l'a lancée).
 * Un chemin qui passe par le lien `service` y mène à la copie servie MAINTENANT : celle qu'il a chargée est notée à la bascule (copies-tenues.mjs, L1389).
 */
export function copiesUtilisees(releases) {
  const used = new Set();
  const noteDirect = noteurDeCopies(releases, used);
  const note = (path) => {
    if (!path.startsWith('/')) return;
    noteDirect(path);
    try {
      noteDirect(realpathSync(path));
    } catch {
      /* chemin disparu ou argument qui n'en est pas un */
    }
    for (let dir = dirname(path); dir !== dirname(dir); dir = dirname(dir)) {
      try {
        const modules = join(dir, 'node_modules');
        if (lstatSync(modules).isSymbolicLink()) {
          noteDirect(resolve(dir, readlinkSync(modules)));
          noteDirect(realpathSync(modules));
        }
      } catch {
        /* pas de node_modules ici */
      }
    }
  };
  let pids = [];
  try {
    pids = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  } catch {
    return used; // pas de /proc (hors Linux) : rien à détecter
  }
  for (const pid of pids) {
    for (const link of ['cwd', 'exe']) {
      try {
        note(readlinkSync(join('/proc', pid, link)));
      } catch {
        /* processus disparu ou illisible */
      }
    }
    try {
      for (const arg of readFileSync(join('/proc', pid, 'cmdline'), 'utf8').split('\0')) note(arg);
    } catch {
      /* idem */
    }
  }
  return used;
}

/** Place occupée par un dossier (blocs alloués, liens non suivis). */
function diskUsage(path) {
  const st = lstatSync(path);
  let total = st.blocks * 512;
  if (st.isDirectory()) for (const name of readdirSync(path)) total += diskUsage(join(path, name));
  return total;
}

/**
 * Garde la version servie et les KEPT_BEFORE mises en service avant elle (ordre du marqueur), retire les autres
 * (git worktree remove + prune) sauf celles qu'un processus vivant utilise. Les dossiers sans marqueur (installation
 * interrompue) ne comptent pas parmi les versions gardées.
 */
function purger({ repo, releases, current, inUse }) {
  const dated = [];
  const incomplete = [];
  for (const name of readdirSync(releases)) {
    if (!lstatSync(join(releases, name)).isDirectory()) continue;
    try {
      dated.push({ name, at: statSync(join(releases, name, COMPLETE)).mtimeMs });
    } catch {
      incomplete.push(name);
    }
  }
  dated.sort((x, y) => (x.name === current ? -1 : y.name === current ? 1 : y.at - x.at || x.name.localeCompare(y.name)));
  const candidates = [...dated.slice(1 + KEPT_BEFORE).map((v) => v.name), ...incomplete];
  const used = candidates.length ? inUse(releases) : new Set();
  const purge = { removed: 0, kept: 0, freedBytes: 0 };
  for (const name of candidates) {
    if (used.has(name)) {
      purge.kept++;
      continue;
    }
    const path = join(releases, name);
    purge.freedBytes += diskUsage(path);
    gitOk(repo, 'worktree', 'remove', '--force', path);
    rmSync(path, { recursive: true, force: true });
    purge.removed++;
  }
  gitOk(repo, 'worktree', 'prune');
  return purge;
}

/** La phrase de la sortie : ce que la purge a retiré et la place rendue. */
export function direPurge({ removed, kept, freedBytes, error }) {
  if (error) return `avertissement : purge des anciennes copies interrompue (${error}) ; la nouvelle version est en service, les copies restantes seront reprises à la prochaine mise en service`;
  const unit = freedBytes >= 1024 ** 3 ? [1024 ** 3, 'Go'] : [1024 ** 2, 'Mo'];
  const size = `${(freedBytes / unit[0]).toFixed(1).replace('.', ',')} ${unit[1]}`;
  const tail = kept ? ` ; ${kept} gardée${kept > 1 ? 's' : ''}, un processus ou une vague non terminée l'utilise encore` : '';
  if (!removed) return `purge : aucune copie retirée${tail}`;
  return `purge : ${removed} ${removed > 1 ? 'copies retirées' : 'copie retirée'}, ${size} libérés${tail}`;
}

/** La phrase de la sortie : ce qu'il est advenu de la copie locale du mod cadence-hud. */
export function direMod({ updated, dir, reason, error }) {
  if (error) return `avertissement : mod cadence-hud non mis à jour (${error}) ; la version est en service, la copie locale (${dir}) garde l'ancien mod`;
  if (updated) return `mod cadence-hud : copie locale mise à jour (${dir})`;
  if (reason === 'absente') return `mod cadence-hud : copie locale absente (${dir}), non mise à jour`;
  return 'mod cadence-hud : absent de cette version, copie locale inchangée';
}

function installAndBuild(dir) {
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: dir, stdio: 'inherit' });
  run('npm', ['ci', '--ignore-scripts']);
  run('npx', ['tsc', '-p', 'tsconfig.build.json']);
  run('npx', ['tsc', '-p', 'v2/tsconfig.json']); // 2.0.2 : cadence run (v2/dist), comme prepare
}

/** Empreinte du code en service : tout ce que raf/cadence chargent (bin, dist, package.json), hors node_modules. */
export function fingerprint(dir) {
  const hash = createHash('sha256');
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (lstatSync(p).isDirectory()) walk(p);
      else hash.update(p.slice(dir.length)).update(readFileSync(p));
    }
  };
  for (const part of ['bin', 'dist']) if (existsSync(join(dir, part))) walk(join(dir, part));
  hash.update(readFileSync(join(dir, 'package.json')));
  return hash.digest('hex');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const root = opt('--root');
  const binDir = opt('--bin-dir');
  const modDir = opt('--mod-dir');
  const repo = opt('--repo') ?? process.cwd();
  const [rev] = args;
  if (!rev) {
    console.error('usage : node scripts/mise-en-service.mjs <sha | v<x.y.z> publiée> [--root dossier] [--bin-dir dossier] [--repo dépôt] [--mod-dir dossier]');
    process.exit(2);
  }
  try {
    const r = mettreEnService({ repo, rev, ...(root && { root: resolve(root) }), ...(binDir && { binDir: resolve(binDir) }), ...(modDir && { modDir: resolve(modDir) }) });
    if (r.published) console.log(`version publiée ${r.published.version} (${r.published.proof}) : porte des lots non rejouée, ses gardes de publication sont passées`);
    if (r.refus) console.log(r.refus);
    console.log(`en service : ${r.sha.slice(0, 7)} dans ${r.dir}\nempreinte : ${r.fingerprint}`);
    (r.mod.error ? console.error : console.log)(direMod(r.mod));
    (r.purge.error ? console.error : console.log)(direPurge(r.purge)); // une purge ratée : avertissement sur stderr, code de sortie 0 (la version est en service)
  } catch (e) {
    const motif = e instanceof Error ? e.message : String(e);
    console.error(motif);
    noterRefus({ type: 'mise-en-service', depot: resolve(repo), version: rev, motif }); // L1363 : lu par cadence inquisition, rien sans sa clé
    process.exit(1);
  }
}
