import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { currentBranch, hasTrackedChanges, tagExists } from '../git.js';
import { RafError } from '../plan/plan.js';
import type { Day } from '../dates.js';
import { releaseIssueLines } from '../lead/issues.js';
import { commandesFumee, fumerPaquet } from './release-fumee.js';
import { ciAvantEcriture } from './release-ci.js';
import { etapePublication, noterPublication } from '../repo/tenue.js';
import {
  EVAL_REPLAY, executantReel, infoDuDepot, jouerSuite, LIBELLES, lignesEtapes, noterVerte, pointDeReprise, sectionDe,
  type Depuis, type Executant, type InfoSuite,
} from './release-suite.js';
import { hasEntries, nothingToRelease, pendingSources, releaseFileLine, removeFragments, versionSection } from '../news/changelog-fragments.js';
import { LONG_PARAGRAPH, SHORT_LINE_MAX, whatsNewStructureIssue, type WhatsNewDraft } from '../news/whats-new-forms.js';
import { brouillonWhatsNew, controleDesFormes, ecrireFormes } from '../news/whats-new-controle.js';

import { BUMPS, niveauDeLaRelease, type Bump } from './release-niveau.js';
import { garderPublication, refusPublication, type GardeCI } from './release-ci-main.js';
import { degelerApresPush, degelerSansEcrit, gelDeLaReprise, gelerLaRelease, teteAvant } from './release-gel.js';
import { lectures, refusSiChange, type Lectures } from './release-relu.js';
import type { ReviewGuard } from '../push/push-review.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';
import { readDocsConfig } from '../docsync/docs-config.js';
import { etatDocs, lignesPerimes } from '../docsync/docs-release.js';
import { noterRefus } from '../../scripts/refus-journal.mjs';

const PACKAGE = 'package.json';
const LOCK = 'package-lock.json';
const PLUGIN = '.claude-plugin/plugin.json';
const MARKETPLACE = '.claude-plugin/marketplace.json';
const CHANGELOG = 'CHANGELOG.md';
const WHATS_NEW = 'docs/whats-new.md';

type Json = Record<string, any>;

function nextVersion(current: string, bump: Bump): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!m) throw new RafError(`release : la version de ${PACKAGE} (${current}) n'est pas de la forme x.y.z, elle ne se calcule pas`);
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function readJson(root: string, file: string): Json {
  try {
    return JSON.parse(readFileSync(join(root, file), 'utf8')) as Json;
  } catch (e) {
    throw new RafError(`release : ${file} illisible (${(e as Error).message})`);
  }
}

/** Remplace la première capture d'un motif `(préfixe)(ancienne)(suffixe)` ; null si le motif est absent. */
const swap = (text: string, pattern: RegExp, version: string): string | null => (pattern.test(text) ? text.replace(pattern, `$1${version}$3`) : null);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Écart entre les dépendances de package.json et celles de la racine du lock : ce qu'un `npm install` ferait bouger. */
function lockDrift(pkg: Json, lock: Json): string[] {
  const root: Json = lock.packages?.[''] ?? {};
  const out: string[] = [];
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const want: Json = pkg[field] ?? {};
    const have: Json = root[field] ?? {};
    for (const name of new Set([...Object.keys(want), ...Object.keys(have)])) {
      if (want[name] !== have[name]) out.push(`${field}.${name} : ${PACKAGE} ${want[name] ?? '(absent)'}, ${LOCK} ${have[name] ?? '(absent)'}`);
    }
  }
  return out;
}

/** Les sections d'un CHANGELOG « Keep a Changelog » : le corps de [Unreleased] et le texte à partir de la section suivante. */
export function splitUnreleased(text: string): { before: string; body: string; after: string } {
  const head = /^## \[Unreleased\][^\n]*\n/m.exec(text);
  if (!head) throw new RafError(`release : ${CHANGELOG} n'a pas de section « ## [Unreleased] » à renommer`);
  const start = head.index + head[0].length;
  const next = /^## /m.exec(text.slice(start));
  const end = next ? start + next.index : text.length;
  return { before: text.slice(0, head.index), body: text.slice(start, end), after: text.slice(end) };
}

/**
 * Un titre de sous-section répété sous [Unreleased] (à la casse près ; refusé à la release et par la porte,
 * `test/changelog-unreleased-titres-l568.test.ts`) : la trace d'une fusion de lots qui a recopié la section ; publié,
 * il doublerait les entrées.
 */
export function refuseDuplicateTitles(body: string): void {
  const seen = new Set<string>();
  for (const [, title] of body.matchAll(/^### (.+?)\s*$/gm)) {
    const key = title.toLowerCase();
    if (seen.has(key)) throw new RafError(`release : la section [Unreleased] de ${CHANGELOG} porte « ### ${title} » plus d'une fois — une fusion de lots a recopié le titre ; n'en garder qu'un, avec les entrées une seule fois`);
    seen.add(key);
  }
}

/** Le package.json déclare le script npm `name`. */
const aLeScript = (pkg: { scripts?: Record<string, unknown> }, name: string): boolean => typeof pkg.scripts?.[name] === 'string';

interface Planned {
  version: string;
  /** Le corps de [Unreleased], celui qui devient la section de la version. */
  body: string;
  current: string;
  writes: Map<string, string>;
  /** Les fragments de changelog.d/ assemblés dans la section, que le commit de version retire. */
  removes: string[];
  /** Les fichiers du commit de version : ceux écrits, puis les fragments retirés. */
  files: string[];
  /** Revue L1106 : leurs textes tels que lus ici, relus avant d'écrire (src/release/release-relu.ts). */
  lus: Lectures;
  /** Les autres plugins du marketplace dont la version a monté (code changé depuis la dernière release). */
  autres: string[];
  pluginName: string | null; marketplaceName: string | null;
  packageName: string; isPrivate: boolean;
  hasEvalScript: boolean;
  /** Le dépôt a scripts/eval-plugin.mjs, qui rejoue une fois un cas sous le seuil avant de faire échouer l'éval. */
  hasEvalReplay: boolean;
  /** Ce que la release dit de son niveau (L1041) : celui que dicte le CHANGELOG, ou le niveau forcé et sa raison. */
  niveau: string;
  /** Le dépôt a un script npm `service` (la copie de cadence en service, scripts/mise-en-service.mjs) : la version publiée y est mise le jour même (L964). */
  hasServiceScript: boolean;
}

/** Un échec de git (hors dépôt, dépôt sans commit) est un refus, pas une trace de pile. */
const inGit = <T>(what: string, f: () => T): T => {
  try {
    return f();
  } catch (e) {
    throw new RafError(`release : ${what} impossible (${((e as Error).message.split('\n').find((l) => /^fatal|^error/i.test(l)) ?? (e as Error).message).trim()}) — la commande se lance dans un dépôt git qui a au moins un commit`);
  }
};

/** Calcule tous les fichiers de la release SANS rien écrire : un refus laisse l'arbre intact. */
/** Patch des autres plugins du marketplace dont le code a changé depuis v<current> sous la même version ; écrit leur plugin.json et le marketplace. */
function bumpAutresPlugins(
  root: string, current: string, pluginName: string | null, writes: Map<string, string>, put: (file: string, text: string) => void,
): string[] {
  const autres: string[] = [];
  let market = writes.get(MARKETPLACE)!;
  for (const p of (JSON.parse(market) as Json).plugins as Json[]) {
    const b = bumpAutrePlugin(root, current, pluginName, p);
    if (!b) continue;
    market = market.replace(new RegExp(`("name":\\s*"${escape(String(p.name))}"(?:[^{}]|\\{[^{}]*\\})*?"version":\\s*")([^"]*)(")`), `$1${b.neuve}$3`);
    put(b.fichier, b.texte); autres.push(`${p.name} ${b.vIci} → ${b.neuve} (code changé depuis v${current})`);
  }
  writes.set(MARKETPLACE, market);
  return autres;
}

function bumpAutrePlugin(
  root: string, current: string, pluginName: string | null, p: Json,
): { fichier: string; texte: string; vIci: string; neuve: string } | null {
  const src = typeof p.source === 'string' ? p.source.replace(/^\.\//, '').replace(/\/$/, '') : '';
  const fichier = `${src}/${PLUGIN}`;
  if (!src || p.name === pluginName || !existsSync(join(root, fichier))) return null;
  const change = gitSpawnSync(['diff', '--quiet', `v${current}`, 'HEAD', '--', src], { cwd: root }).status === 1;
  const avant = gitSpawnSync(['show', `v${current}:${fichier}`], { cwd: root, encoding: 'utf8' });
  const vAvant = avant.status === 0 ? String((JSON.parse(avant.stdout) as Json).version ?? '') : '';
  const vIci = String(readJson(root, fichier).version ?? '');
  if (!change || vIci !== vAvant || !/^\d+\.\d+\.\d+$/.test(vIci)) return null;
  const neuve = nextVersion(vIci, 'patch');
  return { fichier, vIci, neuve, texte: readFileSync(join(root, fichier), 'utf8').replace(/("version":\s*")[^"]*(")/, `$1${neuve}$2`) };
}

/** Chaque fichier écrit doit se relire avec la version attendue : un motif qui aurait touché un autre champ est un refus, pas une release fausse. */
function verifierRelecture(writes: Map<string, string>, version: string): void {
  for (const [file, text] of writes) {
    if (!file.endsWith('.json')) continue;
    let parsed: Json;
    try {
      parsed = JSON.parse(text) as Json;
    } catch {
      throw new RafError(`release : ${file} ne se relirait plus après la mise à jour de la version`);
    }
    if (file !== PLUGIN && file !== PACKAGE && file !== LOCK && file.endsWith(PLUGIN)) continue; // un autre plugin garde sa propre version
    const seen = file === MARKETPLACE ? parsed.plugins.some((p: Json) => p.version === version) : parsed.version === version;
    if (!seen) throw new RafError(`release : ${file} ne porte pas ${version} après la mise à jour`);
  }
}

function plan(root: string, bump: Bump, today: Day, forceNiveau?: string): Planned {
  if (!existsSync(join(root, PACKAGE))) throw new RafError(`release : ${PACKAGE} introuvable dans ${root}`);
  const pkg = readJson(root, PACKAGE);
  const current = String(pkg.version ?? '');
  const version = nextVersion(current, bump);
  if (inGit('la lecture de l\'état git', () => hasTrackedChanges(root, [WHATS_NEW]))) throw new RafError(`release : l'arbre de travail a des fichiers suivis modifiés (hors ${WHATS_NEW}, que le commit de version embarque) — le commit de version ne tient que les fichiers de version ; les commiter ou les remiser d'abord`);
  if (inGit('la lecture des tags', () => tagExists(root, `v${version}`))) throw new RafError(`release : la version ${version} est déjà taguée (v${version}) — rien à préparer`);

  const writes = new Map<string, string>();
  const files: string[] = [];
  const put = (file: string, text: string) => {
    writes.set(file, text);
    files.push(file);
  };
  const edit = (file: string, edits: Array<[RegExp | ((text: string) => RegExp), string]>): string => {
    let text = readFileSync(join(root, file), 'utf8');
    for (const [spec, label] of edits) {
      const next = swap(text, typeof spec === 'function' ? spec(text) : spec, version);
      if (next === null) throw new RafError(`release : ${file} n'a pas ${label} à mettre à jour`);
      text = next;
    }
    return text;
  };
  // Le champ de tête du fichier, à l'indentation du fichier (deux espaces, quatre, tabulation) : celle de sa première clé.
  const topVersion = (text: string) => new RegExp(`^(${escape(/^\{[ \t]*\r?\n([ \t]+)"/.exec(text)?.[1] ?? '  ')}"version":\\s*")([^"]*)(")`, 'm');

  put(PACKAGE, edit(PACKAGE, [[topVersion, 'de champ "version"']]));

  if (existsSync(join(root, LOCK))) {
    const lock = readJson(root, LOCK);
    if (lock.version !== current || (lock.packages?.['']?.version ?? current) !== current) {
      throw new RafError(`release : ${LOCK} (version ${lock.version}) n'est pas à la version de ${PACKAGE} (${current}) — un \`npm install\` le recale, à commiter à part`);
    }
    const drift = lockDrift(pkg, lock);
    if (drift.length > 0) throw new RafError(`release : ${LOCK} n'est pas à jour des dépendances de ${PACKAGE}, un \`npm install\` les ferait bouger — à commiter à part avant la release :\n  ${drift.join('\n  ')}`);
    const edits: Array<[RegExp | ((text: string) => RegExp), string]> = [[topVersion, 'de champ "version"']];
    if (lock.packages?.['']) edits.push([/("packages":\s*\{\s*"":\s*\{[^{}]*?"version":\s*")([^"]*)(")/, 'de version pour la racine de packages']);
    put(LOCK, edit(LOCK, edits));
  }

  let pluginName: string | null = null;
  let marketplaceName: string | null = null;
  if (existsSync(join(root, PLUGIN))) {
    pluginName = String(readJson(root, PLUGIN).name ?? '');
    put(PLUGIN, edit(PLUGIN, [[topVersion, 'de champ "version"']]));
  }
  if (existsSync(join(root, MARKETPLACE))) {
    const market = readJson(root, MARKETPLACE);
    marketplaceName = typeof market.name === 'string' ? market.name : null;
    // Le plugin du dépôt : celui qui porte le nom de plugin.json, sinon celui qui était à la version du paquet ; les
    // autres plugins du marketplace gardent la leur.
    const entries: Json[] = Array.isArray(market.plugins) ? market.plugins : [];
    const own = entries.find((p) => pluginName !== null && p?.name === pluginName) ?? entries.find((p) => p?.version === current);
    if (!own) throw new RafError(`release : ${MARKETPLACE} n'a pas de plugin ${pluginName ? `« ${pluginName} »` : `à la version ${current}`} à mettre à jour`);
    put(MARKETPLACE, edit(MARKETPLACE, [[new RegExp(`("name":\\s*"${escape(String(own.name))}"(?:[^{}]|\\{[^{}]*\\})*?"version":\\s*")([^"]*)(")`), `de version pour le plugin « ${own.name} »`]]));
  }

  // Les autres plugins du marketplace (le mod cadence-hud) : un code changé depuis la dernière release sous la même version est
  // une version que personne ne voit passer → patch, ici.
  const autres = writes.has(MARKETPLACE) && inGit('la lecture des tags', () => tagExists(root, `v${current}`)) ? bumpAutresPlugins(root, current, pluginName, writes, put) : [];

  if (!existsSync(join(root, CHANGELOG))) throw new RafError(`release : ${CHANGELOG} n'existe pas — la release renomme sa section [Unreleased], il faut donc un ${CHANGELOG} qui en porte une`);
  const changelog = readFileSync(join(root, CHANGELOG), 'utf8');
  const { before, body: own, after } = splitUnreleased(changelog);
  refuseDuplicateTitles(own);
  // Les fragments de changelog.d/ (un par lot) s'assemblent dans la section, à la suite
  // de ce que [Unreleased] porte encore, et sont retirés par le commit de version.
  const { body, removes } = versionSection(root, own);
  if (!hasEntries(body)) throw new RafError(nothingToRelease(root));
  // L1041 : le niveau suit les entrées en attente (Added → minor, Removed ou **Breaking** → major) ; plus bas, --force-niveau et sa raison, dite dans la section.
  const niveau = niveauDeLaRelease(bump, pendingSources(root, own), forceNiveau);
  // Une section [Unreleased] vide reste au-dessus : les lots suivants y écrivent (leurs fragments sont assemblés sous la version).
  put(CHANGELOG, `${before}## [Unreleased]\n\n## [${version}] - ${today}\n${niveau.note}${body}${after}`);
  files.push(...removes);

  verifierRelecture(writes, version);
  // relus avant d'écrire : une correction faite pendant la CI rejouée n'est ni écrasée ni retirée
  const lus = lectures(root, [...writes.keys(), ...removes]);

  return {
    lus,
    version,
    body,
    current,
    niveau: niveau.ligne,
    writes,
    removes,
    files,
    autres,
    pluginName,
    marketplaceName,
    packageName: String(pkg.name ?? ''),
    isPrivate: pkg.private === true,
    hasEvalScript: aLeScript(pkg, 'eval:plugin'),
    hasEvalReplay: existsSync(join(root, EVAL_REPLAY)),
    hasServiceScript: aLeScript(pkg, 'service'),
  };
}

/**
 * docs/whats-new.md porte la version sous deux formes : une ligne de la liste « In two lines » (≤ 240 caractères, en tête) et un
 * paragraphe long (en tête de « Version by version »). Écrites à la main ou par une session avant la commande, ou par la commande
 * elle-même quand elles manquent (src/news/whats-new-forms.ts). Rend les écarts, une ligne chacun ; vide quand les deux sont là, à leur place.
 */
function whatsNewIssues(text: string, version: string): string[] {
  const lines = text.split('\n');
  const issues: string[] = [];
  // « Version by version » coupe le fichier : la liste courte est avant, les paragraphes longs sont après. L'introduction n'est
  // pas toujours « le premier paragraphe de la section » : une ligne `**x.y.z**:` en tête est un paragraphe de version et compte dans l'ordre.
  const heading = lines.findIndex((l) => /^##\s+Version by version\s*$/.test(l));
  const split = heading < 0 ? lines.length : heading;
  const check = (form: string, absent: string, misplaced: string, pattern: RegExp, from: number, to: number, where: string, max?: number) => {
    const hits = lines.map((l, i) => ({ l, i, v: i >= from && i < to ? pattern.exec(l)?.[1] : undefined })).filter((x) => x.v !== undefined);
    const at = hits.findIndex((h) => h.v === version);
    if (at < 0) {
      issues.push(`${WHATS_NEW} : ${form} ${absent} — l'écrire ${where}`);
      return -1;
    }
    if (at > 0) issues.push(`${WHATS_NEW} : ${form} ${misplaced} (après la version ${hits[at - 1].v} ; la plus récente va en premier) — la déplacer ${where}`);
    if (max !== undefined && hits[at].l.length > max) issues.push(`${WHATS_NEW} : ${form} trop longue (${hits[at].l.length} caractères, ${max} au plus)`);
    return hits[at].i;
  };
  const own = check('ligne de « In two lines »', 'manquante', 'mal placée', /^- \*\*(\d+\.\d+\.\d+)\*\*:/, 0, split, 'en tête de la liste', SHORT_LINE_MAX);
  const longAt = check('paragraphe long', 'manquant', 'mal placé', LONG_PARAGRAPH, split, lines.length, 'en tête des paragraphes de version de « Version by version », après l’introduction');
  // L'introduction est ce qui précède le premier paragraphe de version ; un paragraphe d'un autre genre plus bas (le
  // paragraphe long glissé avant l'introduction) dit que la version n'est pas à sa place.
  if (longAt >= 0) {
    const sectionEnd = lines.findIndex((l, i) => i > longAt && /^##\s/.test(l));
    const intro = lines.findIndex((l, i) => i > longAt && (sectionEnd < 0 || i < sectionEnd) && l.trim() !== ''
      && lines[i - 1].trim() === '' && !LONG_PARAGRAPH.test(l));
    if (intro >= 0) issues.push(`${WHATS_NEW} : paragraphe long mal placé (avant le texte de la ligne ${intro + 1}, qui n’est pas un paragraphe de version) — le mettre après l’introduction de « Version by version »`);
  }
  // Le test « deux lignes » du dépôt lit toute la section « In two lines », jusqu'au prochain titre « ## », et toute ligne `- **x.y.z**` (deux-points ou non) :
  // les autres lignes que celle de la version qui sort comptent (un paragraphe long tombé dans cette liste fait échouer la publication).
  const start = Math.max(0, lines.findIndex((l) => /^##\s+In two lines\s*$/.test(l)));
  const next = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  const end = next < 0 ? lines.length : next;
  lines.slice(start, end).forEach((l, k) => {
    const i = start + k;
    const bullet = /^- \*\*(\d+\.\d+\.\d+)\*\*/.exec(l);
    if (bullet && i !== own && l.length > SHORT_LINE_MAX) issues.push(`${WHATS_NEW} : « In two lines » : la ligne de la version ${bullet[1]} fait ${l.length} caractères, ${SHORT_LINE_MAX} au plus — la raccourcir (le détail va dans « Version by version »)`);
    const long = /^\*\*(\d+\.\d+\.\d+)\*\*:/.exec(l);
    if (long) issues.push(`${WHATS_NEW} : « In two lines » : le paragraphe long de la version ${long[1]} n’y a pas sa place (ligne ${i + 1}) — le mettre dans « Version by version »`);
  });
  return issues;
}

/** La publication avance latest seul ; le canal stable (une version par semaine) se règle à part, par sa commande. */
function canalNote(p: InfoSuite): string[] {
  if (p.isPrivate || p.packageName === '') return [];
  return [`la publication avance le dist-tag latest seul ; le canal stable, s'il est tenu, avance à part : cadence release stable ${p.version} (une fois par semaine, après le banc du samedi ; un correctif bloquant avec --reason)`];
}


/**
 * Un docs/whats-new.md dont la structure n'est pas reconnue (titres absents, doublés ou inversés) refuse la commande avant
 * tout écrit, plutôt qu'elle écrive une forme au mauvais endroit. Sans fichier, rien à vérifier.
 */
function refuseUnknownWhatsNew(root: string): void {
  const path = join(root, WHATS_NEW);
  if (!existsSync(path)) return;
  const issue = whatsNewStructureIssue(readFileSync(path, 'utf8'));
  if (issue) throw new RafError(`release : ${WHATS_NEW} : structure non reconnue, ${issue} — attendu « ## In two lines » (liste courte) puis « ## Version by version » (introduction facultative, puis un paragraphe \`**x.y.z**:\` par version, la plus récente en tête) ; corriger le fichier, rien n'a été écrit`);
}

/**
 * Écrit les formes tirées des entrées (hors --dry-run, src/news/whats-new-controle.ts), puis vérifie les deux formes dans le texte que le commit
 * de version portera — le fichier du disque quand il a changé pendant la commande (revue L1106) ; vrai quand le commit de version est prêt.
 * Un fichier changé ne l'est jamais : la CI rejouée a lu un autre texte.
 */
function whatsNewReport(root: string, b: { draft: WhatsNewDraft; lu: string }, version: string, dryRun: boolean, out: (l: string) => void): boolean {
  const { texte, change } = ecrireFormes(root, b, version, dryRun, out);
  const issues = texte === null ? [] : whatsNewIssues(texte, version);
  if (texte !== null && issues.length === 0) out(`  ${WHATS_NEW} : les deux formes de ${version} sont là`);
  for (const i of issues) out(`  ${i}`);
  if (!change && issues.length === 0) return true;
  out(dryRun
    ? '  le commit de version ne serait pas prêt : corriger ou déplacer ces formes (à la main ou par une session) avant de lancer la commande'
    : `  le commit de version n'est pas prêt : ${change ? `relire ${WHATS_NEW} (et y écrire les formes qui manquent)` : 'corriger ces formes (à la main ou par une session)'}, puis suivre les étapes ci-dessous sans relancer la commande (elle changerait encore la version)`);
  return false;
}

/**
 * Une `cadence release` : ses arguments, et (L956) la marque de la publication dans le registre commun (`<home>/publications/`, src/repo/tenue.ts).
 * `suite` (L924) : la commande joue elle-même les étapes du lead ; `executant` les joue à la place des vraies commandes (tests).
 */
interface Demande {
  rest: string[]; dryRun: boolean; root: string; today: Day; out: (l: string) => void; marque?: { home: string; now: () => Date };
  suite?: boolean; executant?: Executant;
  /** `--force-niveau <raison>` (L1041) : publier sous le niveau que dicte le CHANGELOG, la raison écrite dans la section de la version. */
  forceNiveau?: string;
  /** L1099 (D-57) : la garde de revue, relue à chaque appel (null sans plan), jouée avant tout écrit, à la reprise et avant le push. */
  revues?: () => ReviewGuard | null;
  /** L1305 : la CI de la branche verte sur le code publié, relue avant tout écrit, à la reprise et avant le push ; absente (tests) : rien d'exigé. */
  ci?: GardeCI;
  /** L1112 : appelée juste avant la première écriture des fichiers de version (le gel n'est plus retiré par un refus qui suit). */
  apresEcriture?: () => void;
}

/** La première ligne d'un refus de la release, coupée : l'étape de la publication la dit au tour et à la bande. */
const refusCourt = (e: unknown): string => {
  const l = (e instanceof Error ? e.message : String(e)).split('\n')[0]!.replace(/^release : /, '');
  return l.length > 120 ? `${l.slice(0, 119)}…` : l;
};

/** `cadence release patch|minor|major [--dry-run]` : prépare le commit de version, sans rien publier, ni marquer la publication. Rend le code de sortie. */
export const release = (rest: string[], dryRun: boolean, root: string, today: Day, out: (l: string) => void): number =>
  releaseMarquee({ rest, dryRun, root, today, out });

const USAGE = 'usage : cadence release patch|minor|major [--dry-run | --suite] [--force-niveau "<raison>"] | cadence release --suite (reprend une release préparée)';

/** L'étape de la publication, posée dans sa marque quand elle en a une. */
const etapeDe = (d: Demande, version: string) => (texte: string): void => {
  if (d.marque && !d.dryRun) noterPublication(d.marque.home, d.root, version, texte, d.marque.now());
};

/** L'appel mal formé, refusé avant tout : il n'est pas un refus de publication. */
function verifierAppel(d: Demande): void {
  if (d.suite && d.dryRun) throw new RafError(`release : --suite joue les étapes, --dry-run n'écrit rien — l'un ou l'autre (${USAGE})`);
  if (d.suite && d.rest.length === 0) {
    if (d.forceNiveau !== undefined) throw new RafError(`release : --force-niveau se donne à la préparation (cadence release patch|minor|major), la reprise ne change plus le niveau (${USAGE})`);
  } else if (d.rest.length !== 1 || !BUMPS.includes(d.rest[0] as Bump)) throw new RafError(USAGE);
}

/** La release ; un refus ou un arrêt est noté pour `cadence inquisition` (L1363, rien sans la clé inquisition:). Un --dry-run ne note rien. */
export function releaseMarquee(d: Demande): number {
  verifierAppel(d);
  const noter = (motif: string) => { if (d.marque && !d.dryRun) noterRefus({ type: 'publication', depot: d.root, motif, maintenant: d.marque.now() }, { CADENCE_HOME: d.marque.home }); };
  try {
    const code = releaseOuverte(d);
    if (code !== 0) noter(`cadence release arrêté (code ${code}) avant la publication`);
    return code;
  } catch (e) {
    noter(refusCourt(e));
    throw e;
  }
}

function reglesDocs(d: Demande, version?: string) {
  try {
    return readDocsConfig(join(d.root, 'cadence.yaml')).release;
  } catch (e) {
    const visee = version ?? nextVersion(String(readJson(d.root, PACKAGE).version ?? ''), d.rest[0] as Bump);
    throw new RafError(`release : ${visee} non publiée — la configuration (cadence.yaml) ne se lit pas, documents de docs.release non vérifiés : ${(e as Error).message.split('\n')[0]} ; corriger cadence.yaml`);
  }
}

/**
 * L1364 (D-153) : les documents de `docs.release` dont une source a changé depuis la dernière version, dits avant toute porte ; vrai : aucun. `version` :
 * celle que la reprise publie. Une clé illisible ferme le contrôle, avec le geste qui le rouvre.
 */
function documentsRelus(d: Demande, version?: string): boolean {
  const rules = reglesDocs(d, version);
  if (!rules) return true;
  const etat = inGit('la lecture des documents de docs.release', () => etatDocs(d.root, rules, version));
  if (etat.perimes.length === 0) return true;
  lignesPerimes(d.root, etat).forEach((l) => d.out(l));
  return false;
}

/**
 * `release`, et la publication qu'elle ouvre (L956) : sans --dry-run et avec `marque`, elle tient le dépôt dès la première release (fumée, CI
 * rejouée), refusée comprise — le lead la reprend, rien ne doit partir entre deux ; l'étape dit le refus ou la suite. Un --dry-run ne tient rien.
 */
function releaseOuverte(d: Demande): number {
  if (d.suite && d.rest.length === 0) return reprendre(d);
  const m = d.dryRun ? undefined : d.marque;
  const avant = m ? teteAvant(d.root) : null; // L1112 : relue après le gel, une intégration arrivée pendant la lecture du dépôt refuse
  if (!documentsRelus(d)) return 1;
  const p = plan(d.root, d.rest[0] as Bump, d.today, d.forceNiveau);
  return m ? publier(d, p, m, avant) : prepare(p, d);
}

/** La release marquée (L956) et gelée (L1112) : la publication notée à chaque issue ; le gel retiré par un refus avant écriture ou par le push. */
function publier(d: Demande, p: Planned, m: NonNullable<Demande['marque']>, avant: string | null): number {
  noterPublication(m.home, d.root, p.version, 'cadence release', m.now());
  let ecrit = false;
  try {
    gelerLaRelease(d.root, p.version, { avant, now: m.now() });
    const code = prepare(p, { ...d, apresEcriture: () => { ecrit = true; } });
    if (!d.suite) noterPublication(m.home, d.root, p.version, code === 0 ? 'commit de version, tag, porte, évals puis push' : 'cadence release : formes de whats-new à corriger', m.now());
    else if (code === 0) degelerApresPush(d.root, p.version);
    return code;
  } catch (e) {
    // L1112 : rien d'écrit, le dépôt n'a rien à protéger ; écrit, le gel tient jusqu'au push (ou son échéance) : le lead reprend la release
    if (!ecrit) degelerSansEcrit(d.root, p.version);
    noterPublication(m.home, d.root, p.version, `cadence release refusé : ${refusCourt(e)}`, m.now());
    throw e;
  }
}

/** Ce qui suit les étapes : la note du canal stable, et les issues à fermer une fois la publication vérifiée (la commande n'en ferme aucune). */
function apresEtapes(p: InfoSuite, body: string, root: string, out: (l: string) => void): void {
  canalNote(p).forEach((l) => out(l));
  releaseIssueLines(root, body, p.version).forEach((l) => out(l));
}

/** Les étapes jouées par la commande (L924), de `depuis` ; porte et éval vertes notées avant le push (src/release/release-suite.ts, noterVerte). */
const jouer = (d: Demande, p: InfoSuite, files: string[], branch: string, depuis: Depuis): number =>
  jouerSuite(p, { files, branch, depuis, verte: () => noterVerte(d.root, p.version), avantPush: () => refusPublication(d, p.version) },
    d.executant ?? executantReel(d.root), d.out,
    etapeDe(d, p.version));

/**
 * `cadence release --suite` sans patch|minor|major (L924) : reprend la release préparée là où git la montre (src/release/release-suite.ts,
 * pointDeReprise) et joue la suite. Avant le commit de version, les deux formes de whats-new sont relues : la reprise suit leur correction à la main.
 */
function reprendre(d: Demande): number {
  const info = infoDuDepot(d.root);
  const etape = etapeDe(d, info.version);
  try {
    // L1112 : la release préparée lue d'abord (aucune : refus, rien gelé) ; puis le gel rafraîchi, gardé par un refus (les fichiers sont écrits)
    const point = pointDeReprise(d.root, info.version);
    return gelDeLaReprise(d.root, info.version, d.marque?.now(), () => reprendreDepuis(d, info, etape, point));
  } catch (e) {
    // Un refus de la reprise avance la publication ouverte (sa marque le dit au tour et à la bande) ; il n'en ouvre pas une.
    if (d.marque) etapePublication(d.marque.home, d.root, `cadence release --suite refusé : ${refusCourt(e)}`, d.marque.now());
    throw e;
  }
}

function reprendreDepuis(d: Demande, info: InfoSuite, etape: (texte: string) => void, point: ReturnType<typeof pointDeReprise>): number {
  const { depuis, files } = point;
  d.out(`release --suite : reprise de ${info.version} ${LIBELLES[depuis]}`);
  // Le tag poussé, la publication est partie : la reprise ne suit plus que le run. Avant, les lots relus d'abord (porte et éval coûtent).
  if (depuis !== 'ci') {
    if (!documentsRelus(d, info.version)) {
      etape('cadence release --suite : documents à relire');
      return 1;
    }
    garderPublication(d, info.version);
  }
  const wn = join(d.root, WHATS_NEW);
  if (depuis === 'commit' && existsSync(wn)) {
    const issues = whatsNewIssues(readFileSync(wn, 'utf8'), info.version);
    if (issues.length > 0) {
      issues.forEach((i) => d.out(`  ${i}`));
      d.out('  suite non jouée : le commit de version n\'est pas prêt ; corriger ces formes, puis relancer cadence release --suite');
      etape('cadence release --suite : formes de whats-new à corriger');
      return 1;
    }
  }
  const branch = inGit('la lecture de la branche', () => currentBranch(d.root)) ?? 'main';
  const code = jouer(d, info, files, branch, depuis);
  apresEtapes(info, sectionDe(d.root, info.version), d.root, d.out);
  return code;
}

/** Les fichiers de version écrits, les fragments retirés ; `avant` est appelée d'abord (L1112 : la release a écrit, son gel tient). */
function ecrireVersion(root: string, p: Planned, avant: (() => void) | undefined): void {
  avant?.();
  for (const [file, text] of p.writes) writeFileSync(join(root, file), text);
  removeFragments(root, p.removes);
}

/** La suite de `release`, une fois la version calculée. */
function prepare(p: Planned, d: Demande): number {
  const { dryRun, root, today, out } = d;
  refuseUnknownWhatsNew(root);
  // L1099 : avant la fumée et la CI rejouée — un lot non relu dans l'intervalle refuse la release, rien n'est écrit.
  garderPublication(d, p.version);
  // Le paquet réel (npm pack de HEAD), installé dans un dossier vide, joue ses commandes de fumée avant tout écrit ; un rouge refuse la release.
  const fumee = commandesFumee(root, readJson(root, PACKAGE));
  if (fumee.length > 0) fumerPaquet(root, fumee, out);

  const wn = brouillonWhatsNew(root, p);
  // La CI de publication (le workflow déclenché par un tag) rejouée dans un clone neuf du commit de version, tagué ; un rouge refuse la release.
  // L1106 : les formes que la commande écrit sont contrôlées dans le clone (liens, plan hérité) avant la CI, qui les refuserait cinq minutes plus tard.
  const controler = wn.draft ? controleDesFormes(wn.draft, p.version, root) : undefined;
  ciAvantEcriture(root, dryRun, { version: p.version, writes: wn.ciWrites, removes: p.removes, copies: wn.copies, controler }, out, d.ci);
  // revue L1106 : un fichier de version (fragment, CHANGELOG…) changé pendant la CI refuse ici, avant tout écrit
  refusSiChange(root, p.lus, dryRun);
  if (!dryRun) garderPublication(d, p.version); // L1305 : revues et CI relues juste avant l'écriture, un run a pu finir rouge pendant le rejeu
  const files = wn.draft ? [...p.files, WHATS_NEW] : p.files;
  const branch = inGit('la lecture de la branche', () => currentBranch(root)) ?? 'main';

  out(`${dryRun ? 'release (--dry-run, rien n\'est écrit)' : 'release'} : ${p.current} → ${p.version}`);
  for (const x of p.autres) out(`  ${x}`);
  out(p.niveau);
  for (const f of p.files) out(releaseFileLine(f, { version: p.version, today, removes: p.removes, dryRun }));
  if (!dryRun) ecrireVersion(root, p, d.apresEcriture);

  const ready = wn.draft ? whatsNewReport(root, { draft: wn.draft, lu: wn.lu }, p.version, dryRun, out) : true;

  if (d.suite) {
    // L924 : la commande joue les étapes elle-même ; rien à recopier, ni l'enveloppe de l'éval, ni le retrait du tag.
    if (!ready) {
      out('  suite non jouée : corriger ces formes, puis cadence release --suite (sans patch|minor|major) la reprend au commit de version');
      return 1;
    }
    const code = jouer(d, p, files, branch, 'commit');
    apresEtapes(p, p.body, root, out);
    return code;
  }
  out('étapes du lead, dans l\'ordre (la commande n\'en joue aucune — cadence release --suite les joue ; chacune se lit par son code de sortie : jamais de pipe (`| tail`, `| grep`) derrière une commande dont le code de sortie compte, il lui substitue celui du filtre) :');
  for (const s of lignesEtapes(p, files, branch)) out(s);
  // les lots de la version qui citent une issue GitHub : le lead ferme, une fois la publication vérifiée ; la commande n'en ferme aucune
  apresEtapes(p, p.body, root, out);
  return ready ? 0 : 1;
}
