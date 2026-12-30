// L924 : les étapes de la publication, que `cadence release` imprime, et que `cadence release --suite` joue elle-même, dans l'ordre, arrêtée au
// premier rouge. Vécu 27-11 : l'étape de l'éval recopiée sans son enveloppe de rejeu (scripts/eval-plugin.mjs), un cas à 0,83 par aléa a retiré
// le tag, 2,10 $ et 7 min perdus. Jouée par la commande, une étape ne se recopie plus : ni son enveloppe, ni son `|| git tag -d` ne peuvent tomber.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RafError } from '../plan/plan.js';
import { tagPousse } from '../repo/tenue.js';
import { CODE_NON_JUGEE } from '../../scripts/eval-plugin.mjs';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

/** Ce que les étapes lisent de la release : la version et ce que le dépôt publie. */
export interface InfoSuite {
  version: string;
  pluginName: string | null;
  marketplaceName: string | null;
  packageName: string;
  isPrivate: boolean;
  hasEvalScript: boolean;
  /** Le dépôt a scripts/eval-plugin.mjs, qui rejoue une fois un cas sous le seuil avant de faire échouer l'éval. */
  hasEvalReplay: boolean;
  /** Le dépôt a un script npm `service` (la copie de cadence en service, scripts/mise-en-service.mjs, L964). */
  hasServiceScript: boolean;
}

/** Ce qui joue les commandes : le vrai (`executantReel`), ou celui d'un test. `capture` rend la sortie standard au lieu de l'afficher. */
export interface Executant {
  lancer(argv: string[], capture?: boolean): { code: number; sortie: string };
  attendre(ms: number): void;
}

/** Une étape : sa ligne imprimée, et, quand la commande peut la jouer, son jeu (null = verte, sinon la raison du rouge). */
interface Etape {
  texte: string;
  /** Rouge à cette étape : le tag provisoire est retiré (porte, éval) ; la release n'a pas eu lieu. */
  retireTag?: boolean;
  jouer?: (x: Executant) => string | null;
}

/** Les points de reprise de `cadence release --suite` sans patch|minor|major : l'index de la première étape à jouer. */
export type Depuis = 'commit' | 'tag' | 'porte' | 'push' | 'ci';

// L'enveloppe de l'éval qui rejoue une fois un cas sous le seuil (un seul run sous le seuil sur six suffisait à arrêter une release)
export const EVAL_REPLAY = 'scripts/eval-plugin.mjs';
// bin/cadence.js est à deux niveaux de src/release/ comme de dist/release/
const CADENCE_BIN = fileURLToPath(new URL('../../bin/cadence.js', import.meta.url));

const simple = (argv: string[]) => (x: Executant): string | null => {
  const r = x.lancer(argv);
  return r.code === 0 ? null : `${argv.join(' ')} : code ${r.code}`;
};

/** L'éval (L1287) : un code 3 dit qu'aucun cas n'est rouge mais qu'un au moins n'a pas pu être jugé ; le tag est retiré comme au rouge. */
const evaluation = (argv: string[]) => (x: Executant): string | null => {
  const r = x.lancer(argv);
  if (r.code === 0) return null;
  const cause = r.code === CODE_NON_JUGEE ? `non jugée (code ${r.code}) — connexion, limite d'usage ou délai, pas un défaut du plugin : relancer après correction de la cause` : `code ${r.code}`;
  return `${argv.join(' ')} : ${cause}`;
};

const enChaine = (...jeux: Array<(x: Executant) => string | null>) => (x: Executant): string | null => {
  for (const j of jeux) {
    const e = j(x);
    if (e) return e;
  }
  return null;
};

/** La porte du dépôt sur le commit de version, par le cadence de ce paquet (pas celui du PATH). */
const porte = (x: Executant): string | null => {
  const r = x.lancer([process.execPath, CADENCE_BIN, 'verify', '--gate', '--sha', 'HEAD']);
  return r.code === 0 ? null : `cadence verify --gate --sha HEAD : code ${r.code}`;
};

/** Le run du workflow lancé par le push du tag : il met quelques secondes à paraître ; null s'il n'est pas venu en deux minutes. */
function runDuTag(x: Executant, tag: string): string | null {
  for (let i = 0; i < 24; i++) {
    const r = x.lancer(['gh', 'run', 'list', '--branch', tag, '--limit', '1', '--json', 'databaseId', '--jq', '.[0].databaseId // empty'], true);
    const id = r.sortie.trim();
    if (r.code === 0 && /^\d+$/.test(id)) return id;
    x.attendre(5_000);
  }
  return null;
}

const suivreRun = (tag: string) => (x: Executant): string | null => {
  const id = runDuTag(x, tag);
  if (!id) return `aucun run du workflow pour ${tag} en deux minutes (gh run list --branch ${tag})`;
  const r = x.lancer(['gh', 'run', 'watch', id, '--exit-status']);
  return r.code === 0 ? null : `le run ${id} de publication est rouge (gh run view ${id} --log-failed) — le tag est poussé : ne pas le retirer`;
};

/** Le registre npm suit le run de quelques secondes à une minute : relu jusqu'à six fois. */
const versionPubliee = (pkg: string, version: string) => (x: Executant): string | null => {
  let lu = '';
  for (let i = 0; i < 6; i++) {
    const r = x.lancer(['npm', 'view', pkg, 'version'], true);
    lu = r.sortie.trim();
    if (r.code === 0 && lu === version) return null;
    x.attendre(10_000);
  }
  return `npm view ${pkg} version répond ${lu || 'rien'}, pas ${version}`;
};

/** Les étapes du lead, dans l'ordre ; `files` sont les fichiers du commit de version. */
function etapes(p: InfoSuite, files: string[], branch: string): Etape[] {
  const tag = `v${p.version}`;
  // Rouge à la porte ou à l'éval : le tag provisoire est retiré, la release n'a pas eu lieu. Le passage en clone neuf n'est pas
  // une étape du lead : la commande l'a joué elle-même, sur le commit de version et son tag, avant d'écrire (src/release/release-ci.ts).
  const untag = `{ git tag -d ${tag}; false; }`;
  const evalArgv = [...(p.hasEvalReplay ? ['node', EVAL_REPLAY] : []), 'npm', 'run', 'eval:plugin', '--', '--trust-plugin'];
  const plugin = `${p.pluginName}${p.marketplaceName ? `@${p.marketplaceName}` : ''}`;
  return [
    { texte: `git add ${files.join(' ')} && git commit -m "release: ${p.version}"`,
      jouer: enChaine(simple(['git', 'add', '--', ...files]), simple(['git', 'commit', '-m', `release: ${p.version}`])) },
    { texte: `git tag ${tag}    (tag local provisoire sur le commit de version : les tests qui lisent le dernier tag, comme test/changelog.test.ts, voient la version publiée ; retiré si une des deux étapes suivantes est rouge, jamais poussé avant)`,
      jouer: simple(['git', 'tag', tag]) },
    { texte: `cadence verify --gate --sha HEAD || ${untag}    (la suite et le build rejoués sur le commit de version, où le CHANGELOG n'a plus de [Unreleased] plein ; rouge = tag retiré, pas d'éval)`,
      retireTag: true, jouer: porte },
    ...(p.hasEvalScript ? [{
      texte: `${evalArgv.join(' ')} || ${untag}    (facturé ; ${p.hasEvalReplay ? 'un cas sous le seuil est rejoué une fois, runs « with » seuls (L740), et seul un cas rouge après ce rejeu' : 'un cas sous le seuil'} arrête la release et retire le tag ; si la lecture du rapport le juge faux, reposer le tag de l’étape 2 avant le push)`,
      retireTag: true, jouer: evaluation(evalArgv.map((a) => (a === 'node' ? process.execPath : a))),
    }] : []),
    { texte: `git push origin ${branch} ${tag}    (le tag provisoire devient le tag de la release ; il lance le workflow de publication)`,
      jouer: simple(['git', 'push', 'origin', branch, tag]) },
    { texte: 'gh run watch    (jusqu\'à la fin du run de publication)', jouer: suivreRun(tag) },
    ...(p.isPrivate || p.packageName === '' ? [] : [{ texte: `npm view ${p.packageName} version    (doit répondre ${p.version})`, jouer: versionPubliee(p.packageName, p.version) }]),
    ...(p.hasServiceScript ? [{ texte: `npm run service -- ${tag}    (la version publiée en service le jour même : son tag passe sans la porte des lots quand le registre donne son commit pour gitHead, L964)`,
      jouer: simple(['npm', 'run', 'service', '--', tag]) }] : []),
    ...(p.pluginName ? [
      ...(p.marketplaceName ? [{ texte: `claude plugin marketplace update ${p.marketplaceName}    (sans elle, le plugin installé reste à l'ancienne version)`,
        jouer: simple(['claude', 'plugin', 'marketplace', 'update', p.marketplaceName]) }] : []),
      { texte: `claude plugin update ${plugin}    (le plugin se lit depuis le dépôt poussé)`, jouer: simple(['claude', 'plugin', 'update', plugin]) },
      { texte: '/reload-plugins    (dans la session Claude Code ouverte, pour charger la nouvelle version)' },
    ] : []),
  ];
}

/** Les étapes imprimées, numérotées, comme le lead les lit. */
export function lignesEtapes(p: InfoSuite, files: string[], branch: string): string[] {
  return etapes(p, files, branch).map((e, i) => `  ${i + 1}. ${e.texte}`);
}

/** Où reprendre : la première étape du point de reprise (le commit, le tag, la porte, ou le suivi du run une fois le tag poussé). */
function indexDepuis(liste: Etape[], depuis: Depuis): number {
  if (depuis === 'commit') return 0;
  if (depuis === 'tag') return 1;
  if (depuis === 'porte') return 2;
  if (depuis === 'push') return liste.findIndex((e) => e.texte.startsWith('git push'));
  return liste.findIndex((e) => e.texte.startsWith('gh run watch'));
}

/** Le conseil de reprise après un rouge à l'étape `i` (0 = commit). */
function reprise(e: Etape, tag: string, i: number, push: number): string {
  if (e.retireTag) return `tag ${tag} retiré, la release n'a pas eu lieu ; le commit de version reste : corriger (un commit par-dessus, ou git commit --amend), puis cadence release --suite reprend au tag, posé sur HEAD (la correction comprise)`;
  if (i === 0) return 'rien n\'est commité : corriger, puis cadence release --suite reprend au commit de version';
  if (i === push) {
    return `le tag ${tag} reste sur HEAD, pas poussé ; la porte et l'éval de ce commit sont vertes (notées) : corriger la cause (réseau, droits), puis cadence release --suite reprend au push sans les rejouer — si la branche distante a avancé (refus non-fast-forward), le rebase change le commit : git tag -d ${tag}, git pull --rebase, puis cadence release --suite reprend au tag et rejoue porte et éval`;
  }
  if (i < push) return 'corriger, puis cadence release --suite reprend où elle s\'est arrêtée';
  return 'le tag est poussé : corriger la cause, puis cadence release --suite reprend au suivi du run (étapes déjà vertes comprises)';
}

/**
 * La garde d'avant le push a refusé (L1099) : le tag provisoire retiré, rien poussé. Le tag n'est dit retiré que si `git tag -d` l'a retiré (revue L1099) :
 * sinon il reste sur HEAD, et le message donne le geste. L'étape notée dit la cause du refus (lots non relus, plan ou config illisibles, projet frère
 * introuvable), pas toujours « lots sans revue ». Rend 1.
 */
function arretAvantPush(refus: string, { tag, i }: { tag: string; i: number }, x: Executant, out: (l: string) => void, etape: (texte: string) => void): number {
  const retire = x.lancer(['git', 'tag', '-d', tag]).code === 0;
  out(`✗ étape ${i + 1} non jouée : ${refus}`);
  out(retire
    ? `  tag ${tag} retiré, rien n'est poussé ; le commit de version reste : corriger la cause ci-dessus, puis cadence release --suite reprend au tag (porte et éval rejouées)`
    : `  rien n'est poussé, mais le tag ${tag} n'a pas pu être retiré (git tag -d ${tag} en échec) : le retirer à la main (git tag -d ${tag}) avant de corriger la cause ci-dessus, puis cadence release --suite reprend au tag`);
  etape(`suite arrêtée avant le push : ${refus.replace(/^[^—]*— /, '')}`.slice(0, 200));
  return 1;
}

/**
 * Joue les étapes à partir de `depuis`, arrêtée au premier rouge (le tag provisoire retiré quand l'étape le dit) ; `etape` avance la marque de
 * la publication (L956). Rend le code de sortie : 0 quand tout ce que la commande peut jouer est vert, 1 sinon.
 */
export function jouerSuite(
  p: InfoSuite, { files, branch, depuis, verte, avantPush }: {
    files: string[]; branch: string; depuis: Depuis; verte?: () => void;
    /** L1099 : la garde jouée juste avant le push (lots relus) ; un refus est rendu en texte, le tag provisoire est retiré. */
    avantPush?: () => string | null;
  },
  x: Executant, out: (l: string) => void, etape: (texte: string) => void,
): number {
  const liste = etapes(p, files, branch);
  const tag = `v${p.version}`;
  const debut = indexDepuis(liste, depuis);
  const push = liste.findIndex((e) => e.texte.startsWith('git push'));
  out(`suite jouée par la commande (--suite), de l'étape ${debut + 1} à ${liste.length}, arrêtée au premier rouge :`);
  const aLaMain: string[] = [];
  for (let i = debut; i < liste.length; i++) {
    const e = liste[i]!;
    // Porte et éval vertes sur le commit de version : notées avant le push, pour qu'une reprise après un push rouge ne les rejoue pas.
    if (i === push) {
      // Un lot intégré pendant la porte et l'éval, ou une revue devenue non conforme, est vu ici, avant que rien ne parte.
      const refus = avantPush?.() ?? null;
      if (refus !== null) return arretAvantPush(refus, { tag, i }, x, out, etape);
      verte?.();
    }
    const commande = e.texte.split('    (')[0]!;
    if (!e.jouer) {
      aLaMain.push(`  ${i + 1}. ${e.texte}`);
      continue;
    }
    out(`▶ ${i + 1}/${liste.length} ${commande}`);
    etape(`suite : étape ${i + 1}/${liste.length}, ${commande.split(' || ')[0]}`);
    const rouge = e.jouer(x);
    if (rouge === null) continue;
    const nonRetire = e.retireTag && x.lancer(['git', 'tag', '-d', tag]).code !== 0;
    out(`✗ étape ${i + 1} rouge : ${rouge}`);
    out(nonRetire
      ? `  le tag ${tag} n'a pas pu être retiré (git tag -d ${tag} en échec) : le retirer à la main (git tag -d ${tag}), corriger, puis cadence release --suite reprend au tag`
      : `  ${reprise(e, tag, i, push)}`);
    etape(`suite arrêtée à l'étape ${i + 1} (rouge)`);
    return 1;
  }
  out(`✓ publication ${p.version} jouée${aLaMain.length > 0 ? ' ; reste à la main :' : ''}`);
  aLaMain.forEach((l) => out(l));
  etape('suite jouée');
  return 0;
}

/** Le vrai exécutant : les commandes jouées sans shell dans `root`, leur sortie sous les yeux du lead. */
export function executantReel(root: string): Executant {
  return {
    lancer(argv, capture = false) {
      const r = spawnSync(argv[0]!, argv.slice(1), { cwd: root, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
      return { code: r.status ?? 1, sortie: r.stdout ?? '' };
    },
    attendre(ms) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    },
  };
}

type Json = Record<string, unknown>;
const lireJson = (root: string, f: string): Json | null => {
  try {
    return JSON.parse(readFileSync(join(root, f), 'utf8')) as Json;
  } catch {
    return null;
  }
};

/** Ce que les étapes lisent, relu du dépôt (la reprise n'a pas le plan de la release). */
export function infoDuDepot(root: string): InfoSuite {
  const pkg = lireJson(root, 'package.json');
  if (!pkg || typeof pkg.version !== 'string') throw new RafError('release --suite : package.json illisible ou sans version');
  const plugin = existsSync(join(root, '.claude-plugin/plugin.json')) ? lireJson(root, '.claude-plugin/plugin.json') : null;
  const market = existsSync(join(root, '.claude-plugin/marketplace.json')) ? lireJson(root, '.claude-plugin/marketplace.json') : null;
  const scripts = (pkg.scripts ?? {}) as Json;
  const script = (n: string) => typeof scripts[n] === 'string';
  return {
    version: pkg.version,
    pluginName: plugin ? String(plugin.name as string | undefined ?? '') : null,
    marketplaceName: typeof market?.name === 'string' ? market.name : null,
    packageName: String(pkg.name as string | undefined ?? ''),
    isPrivate: pkg.private === true,
    hasEvalScript: script('eval:plugin'),
    hasEvalReplay: existsSync(join(root, EVAL_REPLAY)),
    hasServiceScript: script('service'),
  };
}

/** Le point de reprise, dit au lead. */
export const LIBELLES: Record<Depuis, string> = {
  commit: 'au commit de version', tag: 'au tag provisoire', porte: 'à la porte (tag posé sur HEAD)',
  push: 'au push (porte et éval vertes sur HEAD)', ci: 'au suivi du run (tag poussé)',
};

/** La section `## [version]` du CHANGELOG (ses entrées), vide sans elle : les issues à fermer de la release reprise. */
export function sectionDe(root: string, version: string): string {
  const f = join(root, 'CHANGELOG.md');
  if (!existsSync(f)) return '';
  const text = readFileSync(f, 'utf8');
  const head = new RegExp(`^## \\[${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\][^\\n]*\\n`, 'm').exec(text);
  if (!head) return '';
  const rest = text.slice(head.index + head[0].length);
  const next = /^## /m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

const git = (root: string, args: string[]) => gitSpawnSync(args, { cwd: root, encoding: 'utf8' });

/** La note « porte et éval vertes » de la release en cours : `<version> <sha>`, dans le dossier git du dépôt (pas dans l'arbre de travail). */
const fichierVerte = (root: string): string => resolve(root, git(root, ['rev-parse', '--git-path', 'cadence-release-verte']).stdout.trim());

/** Note la porte et l'éval vertes de `version` sur HEAD (appelée par jouerSuite juste avant le push). */
export function noterVerte(root: string, version: string): void {
  writeFileSync(fichierVerte(root), `${version} ${git(root, ['rev-parse', 'HEAD']).stdout.trim()}\n`);
}

const verteSurHead = (root: string, version: string, head: string): boolean => {
  try {
    return readFileSync(fichierVerte(root), 'utf8').trim() === `${version} ${head}`;
  } catch {
    return false;
  }
};

// Ce que le commit de version porte (src/release/release.ts, plan) : les fichiers de version, le CHANGELOG, whats-new, le plugin.json des
// plugins du marketplace, et les fragments de changelog.d/ retirés.
const FICHIERS_DE_VERSION = new Set(['package.json', 'package-lock.json', 'CHANGELOG.md', 'docs/whats-new.md', '.claude-plugin/plugin.json', '.claude-plugin/marketplace.json']);
const deVersion = (f: string, retire: boolean): boolean => FICHIERS_DE_VERSION.has(f) || f.endsWith('/.claude-plugin/plugin.json')
  || (retire && /^changelog\.d\/[^/]+\.md$/.test(f) && !/^changelog\.d\/(README|[._])/i.test(f));

/** Les fichiers du commit de version, lus dans `git status -z` (chemins accentués ou à espaces intacts) ; refus sur un fichier sans rapport. */
function fichiersDuCommit(root: string, version: string): string[] {
  const champs = git(root, ['status', '--porcelain', '-z', '--untracked-files=no']).stdout.split('\0');
  const files: string[] = [];
  const autres: string[] = [];
  for (let i = 0; i < champs.length; i++) {
    const c = champs[i]!;
    if (c.length < 4) continue;
    const xy = c.slice(0, 2);
    const f = c.slice(3);
    // un renommage ou une copie porte son ancien chemin dans le champ suivant ; la release n'en fait pas
    if (/[RC]/.test(xy)) {
      autres.push(f);
      i++;
      continue;
    }
    (deVersion(f, xy.includes('D')) ? files : autres).push(f);
  }
  if (autres.length > 0) {
    throw new RafError(`release --suite : fichiers suivis modifiés sans rapport avec la release : ${autres.join(', ')} — le commit de version ne tient que les fichiers de version ; les commiter ou les remiser d'abord`);
  }
  if (files.length === 0) throw new RafError(`release --suite : aucun fichier de version à commiter pour ${version} — cadence release patch|minor|major --suite la prépare et la joue`);
  return files.sort();
}

/**
 * `cadence release --suite` sans patch|minor|major : reprend une release préparée là où elle en est, lu dans git — version écrite et pas
 * commitée (formes de whats-new corrigées à la main), commit de version sans tag (porte ou éval rouge, tag retiré ; une correction commitée
 * par-dessus comprise), tag posé sur HEAD et pas poussé (au push si la porte et l'éval de HEAD sont notées vertes, sinon la porte rejouée), ou tag
 * poussé (le suivi du run et ce qui suit). Rend le point de reprise et les fichiers du commit de version.
 */
export function pointDeReprise(root: string, version: string): { depuis: Depuis; files: string[] } {
  const tag = `v${version}`;
  const head = git(root, ['rev-parse', 'HEAD']).stdout.trim();
  const tagSha = git(root, ['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`]);
  if (tagSha.status === 0) {
    if (tagPousse(root, version)) return { depuis: 'ci', files: [] };
    if (tagSha.stdout.trim() === head) return { depuis: verteSurHead(root, version, head) ? 'push' : 'porte', files: [] };
    throw new RafError(`release --suite : le tag ${tag} existe et n'est pas sur HEAD — rien à reprendre (git tag -d ${tag} s'il est de trop)`);
  }
  const avant = git(root, ['show', 'HEAD:package.json']);
  const vHead = avant.status === 0 ? String((JSON.parse(avant.stdout) as Json).version as string | undefined ?? '') : '';
  if (vHead === version) {
    // Le commit de version est dans l'historique (HEAD, ou sous une correction commitée par-dessus) et la version n'est pas taguée : reprise au tag.
    const sujets = git(root, ['log', '--format=%s', '--fixed-strings', `--grep=release: ${version}`]).stdout.split('\n');
    if (sujets.includes(`release: ${version}`)) return { depuis: 'tag', files: [] };
    throw new RafError(`release --suite : aucune release préparée à reprendre (package.json est à ${version} au commit HEAD, sans tag ${tag} ni commit « release: ${version} ») — cadence release patch|minor|major --suite la prépare et la joue`);
  }
  return { depuis: 'commit', files: fichiersDuCommit(root, version) };
}
