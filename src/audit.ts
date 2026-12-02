import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { check } from './check.js';
import { toDay, type Day } from './dates.js';
import { apresState, headOf, type Head } from './apres.js';
import { parse } from 'yaml';
import { changedFiles, fileAt, isAncestor, preloadChangedFiles, readCommits, tryGit, type Commit } from './git.js';
import { citedRefs, linkCommits, scopeOf, type Linked } from './link.js';
import { PLAN_DEFAULT, PLAN_LEGACY } from './plan-config.js';
import { readDocsConfig } from './docs-config.js';
import { readNewsConfig } from './news-config.js';
import { readPorteConfig } from './porte-config.js';
import { ficheHypotheses } from './spec.js';
import { findAcceptation } from './acceptation/accept.js';
import { reglesDuLotPourBrief } from './acceptation/accept-regles.js';
import { gapMessage, lotDocSyncGaps } from './docsync.js';
import { type Entry, loadEntries, newsIssues, PUBLIC_TITLE_DEFAULT, publicTitleTooLong, reusedNewsTitle } from './news.js';
import { isRecurring } from './recurring.js';
import { resourceIssues } from './resources.js';
import { windowIssues } from './plan-window.js';
import { isFragmentPath } from './changelog-fragments.js';
import { planSideAt } from './plan-side.js';
import { rebasedCopies, runBranchCommits } from './review-copy.js';
import { escapeRe, isOpen, type Lot, type Plan, type Ref, type Verdict } from './plan.js';

/** Chemin de la configuration lue, relatif à la racine : celui de --config, sinon cadence.yaml. */
export function configRel(plan: Plan, root: string): string {
  return plan.configFile ? relative(root, plan.configFile) : 'cadence.yaml';
}

/**
 * Le plan, sa page Gantt, la configuration lue (cadence.yaml) et les fichiers tenus avec lui (plan.files). Le plan par défaut
 * (.cadence/raf.yaml) compte aussi son emplacement hérité docs/plan/ : après le `git mv` proposé par raf, les anciens commits du
 * plan et le commit du déplacement (qui liste la suppression et l'ajout) restent des commits de plan seul (L246, fiche plan-dossier-cache R12).
 */
export function ownFiles(plan: Plan, root: string): Set<string> {
  const own = new Set([relative(root, plan.path), relative(root, join(dirname(plan.path), 'gantt.html')), configRel(plan, root), ...plan.maintained]);
  if (relative(root, plan.path) === PLAN_DEFAULT) {
    own.add(PLAN_LEGACY);
    own.add(join(dirname(PLAN_LEGACY), 'gantt.html'));
    own.add(join(dirname(PLAN_DEFAULT), 'notes/.gitkeep')); // ce que `raf init` pose avec le plan (L377)
  }
  return own;
}

function withoutPlanKey(text: string | null): string | null {
  if (text === null) return '{}';
  try {
    const { plan: _plan, ...rest } = (parse(text) ?? {}) as Record<string, unknown>;
    return JSON.stringify(rest, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y))) : v));
  } catch {
    return null;
  }
}

/** Le commit ne change de la configuration que la clé `plan:` ? Un fichier illisible avant ou après compte comme du travail. */
function onlyPlanKeyChanged(root: string, sha: string, file: string): boolean {
  const before = withoutPlanKey(fileAt(root, `${sha}^`, file));
  const after = withoutPlanKey(fileAt(root, sha, file));
  return before !== null && before === after;
}

/** Les lignes que `raf init` ajoute à .gitignore (L377) ; le fichier est un fichier du plan quand un commit n'y ajoute que celles-là. */
const INIT_GITIGNORE = ['.playwright-mcp/'];

function gitignoreLines(text: string | null): string[] {
  return (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
}

/** Le commit ne change de .gitignore que les lignes de `raf init` ? Rien n'est retiré, aucune autre ligne n'est ajoutée. */
function onlyInitGitignore(root: string, sha: string, file: string): boolean {
  const before = gitignoreLines(fileAt(root, `${sha}^`, file));
  const added = gitignoreLines(fileAt(root, sha, file));
  const kept = added.filter((l) => !INIT_GITIGNORE.includes(l) || before.includes(l));
  return before.every((l) => added.includes(l)) && kept.length === before.length;
}

/** Les clés d'un cadence.yaml qui naît dans le commit d'init : le plan et la porte de tests (`porte:`, ou son ancien nom `orchestrate:`, L856) ; deliver:, session:… sont du travail. */
const INIT_CONFIG_KEYS = ['plan', 'porte', 'orchestrate'];

function onlyInitKeys(text: string | null): boolean {
  try {
    const doc = parse(text ?? '') as unknown;
    return doc !== null && typeof doc === 'object' && !Array.isArray(doc) && Object.keys(doc).every((k) => INIT_CONFIG_KEYS.includes(k));
  } catch {
    return false;
  }
}

/** Commits du dépôt sans les commits automatiques (motifs `ignore`) : ni audités ni comptés pour un lot. */
export function planCommits(plan: Plan, root: string, opts: { since?: string; range?: string } = {}): Commit[] {
  const { patterns } = plan.ignore;
  const commits = readCommits(root, opts);
  return patterns.length ? commits.filter((c) => !patterns.some((re) => re.test(c.subject))) : commits;
}

/**
 * Commit d'entretien du plan : TOUS ses fichiers sont des fichiers du plan (le plan, sa page Gantt,
 * plan.files — son plan publié par exemple —, les attendus QA et la configuration lue, mais celle-ci seulement quand la
 * clé `plan:` est la seule à changer, ou qu'elle naît dans le commit avec les seules clés `plan:` et `orchestrate:` : deliver/session/… modifiés sont du travail ; et, de ce que `raf init` écrit, .cadence/notes/.gitkeep
 * et les lignes qu'il ajoute à .gitignore, pour que le commit qui suit `raf init` n'ouvre pas d'écart, L377). Les fichiers décident,
 * jamais le sujet : « chore(plan): … » qui touche un fichier source est un commit comme un autre.
 */
export function isPlanOnly(sha: string, plan: Plan, root: string): boolean {
  const own = ownFiles(plan, root);
  const config = configRel(plan, root);
  const files = changedFiles(root, sha);
  const created = (f: string) => fileAt(root, `${sha}^`, f) === null && onlyInitKeys(fileAt(root, sha, f)); // cadence.yaml naît avec le plan : `raf init` puis la porte de tests, un seul commit (L377)
  const initScaffold = (f: string) => f === '.gitignore' && onlyInitGitignore(root, sha, f);
  return files.length > 0 && files.every((f) => initScaffold(f) || (own.has(f) && (f !== config || created(f) || onlyPlanKeyChanged(root, sha, f))));
}

/**
 * Commit de plan seul au sens du hook pre-push (L784) : `isPlanOnly`, ou un commit dont chaque fichier est un fichier du plan (`planSideAt` : le plan, `.cadence/**`,
 * les fichiers que `plan.onWrite` régénère, déclarés dans le cadence.yaml du commit) ou un fichier tenu avec le plan (hors configuration). Le registre des demandes (`.cadence/demandes/`) commité avec
 * un lot ouvert n'est pas le code de ce lot.
 */
export function isPlanSideOnly(sha: string, plan: Plan, root: string): boolean {
  if (isPlanOnly(sha, plan, root)) return true;
  const config = configRel(plan, root);
  const own = ownFiles(plan, root);
  const side = planSideAt(root, sha, { planFile: relative(root, plan.path), config }); // revue r1 (m1, m3) : la définition du hook de porte, lue au commit
  const files = changedFiles(root, sha);
  return files.length > 0 && files.every((f) => side(f) || (own.has(f) && f !== config));
}

/** Fichiers d'une version : manifestes JSON (dont seul le champ `version` bouge) et CHANGELOG. */
const VERSION_JSON = /(^|\/)(package\.json|package-lock\.json|\.claude-plugin\/(plugin|marketplace)\.json)$/;
const CHANGELOG = /(^|\/)CHANGELOG\.md$/;
const README = /^README\.md$/;
const WHATS_NEW = /^docs\/whats-new\.md$/;

/** Le README sans sa section « What's new », rangée par version et donc réécrite à la release. */
function withoutWhatsNew(text: string | null): string {
  return (text ?? '').replace(/^## What's new\s*$[\s\S]*?(?=^## |(?![\s\S]))/m, '');
}

/** Le JSON sans les champs `version` qu'une release réécrit : la racine, `packages[""]` du lock et `plugins[]` du marketplace. */
function withoutVersion(text: string | null): string | null {
  if (text === null) return '{}';
  try {
    const json = JSON.parse(text) as Record<string, any>;
    delete json.version;
    if (json.packages?.['']) delete json.packages[''].version;
    for (const p of Array.isArray(json.plugins) ? json.plugins : []) if (p && typeof p === 'object') delete p.version;
    return JSON.stringify(json);
  } catch {
    return null;
  }
}

/**
 * Commit de version (L72) : TOUS ses fichiers sont des fichiers de version — package.json, package-lock.json,
 * .claude-plugin/plugin.json et marketplace.json, où seule la `version` change, et CHANGELOG.md, plus la section « What's new » du README (seule) et docs/whats-new.md, sa forme longue (L232). Il clôt le lot
 * après sa revue : l'exiger relu rouvrirait la porte à chaque release. Les fichiers décident, jamais le sujet.
 * Un fragment de changelog.d/ (hors mode d'emploi) y est permis s'il est retiré : la release l'assemble dans CHANGELOG.md (L679).
 */
export function isReleaseOnly(sha: string, root: string): boolean {
  const files = changedFiles(root, sha);
  // Les noms d'abord : un fichier hors version refuse le commit sans qu'aucun contenu ne soit lu.
  if (!files.length || !files.every((f) => CHANGELOG.test(f) || WHATS_NEW.test(f) || README.test(f) || VERSION_JSON.test(f) || isFragmentPath(f))) return false;
  return (
    files.length > 0 &&
    files.every((f) => {
      if (CHANGELOG.test(f) || WHATS_NEW.test(f)) return true;
      if (isFragmentPath(f)) return fileAt(root, sha, f) === null;
      if (README.test(f)) return withoutWhatsNew(fileAt(root, `${sha}^`, f)) === withoutWhatsNew(fileAt(root, sha, f));
      if (!VERSION_JSON.test(f)) return false;
      const before = withoutVersion(fileAt(root, `${sha}^`, f));
      return before !== null && before === withoutVersion(fileAt(root, sha, f));
    })
  );
}

/** Le commit a été acquitté par « raf ignore » : par son sha, ou par son sujet exact. */
function isAcknowledged(plan: Plan, c: Commit): boolean {
  return plan.acknowledged.some((a) => (a.sha !== undefined && a.sha === c.sha) || (a.sha === undefined && a.subject === c.subject));
}

/**
 * N'ont pas besoin de citer un lot : un commit d'entretien du plan (cf. isPlanOnly), un commit de version (cf. isReleaseOnly), un commit
 * automatique dont le sujet correspond à un motif `ignore:` du plan et un commit acquitté (`raf ignore`) ;
 * un commit acquitté n'est pas non plus signalé pour un identifiant cité inconnu.
 */
export function exemptPlanOnly(linked: Linked, plan: Plan, root: string): Linked {
  const { patterns } = plan.ignore;
  const acked = (c: Commit) => isAcknowledged(plan, c);
  const candidates = linked.orphans.filter((c) => !patterns.some((re) => re.test(c.subject)) && !acked(c));
  // Les fichiers des orphelins restants se lisent d'un seul git log, pas d'un diff-tree par commit (L394).
  preloadChangedFiles(root, candidates.map((c) => c.sha));
  const orphans = candidates.filter((c) => !isPlanOnly(c.sha, plan, root) && !isReleaseOnly(c.sha, root));
  return { ...linked, orphans, unknown: linked.unknown.filter((u) => !acked(u.commit)) };
}

/** Fenêtre de l'audit : --since, sinon la date d'adoption du plan, sinon 30 jours. */
function auditSince(plan: Plan, explicit?: string): string {
  if (explicit) return explicit;
  // Une date seule vaudrait « ce jour-là à l'heure actuelle » pour git : minuit explicite.
  return plan.since ? `${plan.since} 00:00` : '30 days ago';
}

/** Un écart de `raf check` ; `warning` : signalé sans faire échouer la commande. */
interface AuditIssue {
  message: string;
  warning?: true;
}

/**
 * Avertissements : un lot visible (hors abandonné) sans titre public — le site retombe sur le titre technique du plan,
 * sauf pour un lot terminé qu'une Nouveauté cite : le site en reprend le titre (cf. reusedNewsTitle).
 */
function missingPublicTitles(lots: Lot[], entries: Entry[]): AuditIssue[] {
  return lots
    .filter((l) => l.visible && l.status !== 'dropped' && !l.public && reusedNewsTitle(l, entries) === null)
    .map((l) => ({ message: `${l.id} : lot visible sans titre public — raf public ${l.id} "…"`, warning: true as const }));
}

/** Écarts entre le plan, l'historique et les Nouveautés — ce que `raf check` affiche. */
export function audit(plan: Plan, root: string, newsDir: string, today: Day, opts: { since?: string; idle?: number } = {}): AuditIssue[] {
  const lots = plan.lots();
  const linked = exemptPlanOnly(linkCommits(lots, planCommits(plan, root, { since: auditSince(plan, opts.since) }), plan.refs), plan, root);
  // L'inactivité se mesure sur tout l'historique, pas seulement la fenêtre --since.
  const all = linkCommits(lots, planCommits(plan, root), plan.refs);
  preloadChangedFiles(root, [...all.byLot.values()].flatMap((cs) => cs.map((c) => c.sha)));
  // Un commit acquitté (`raf ignore`) qui cite des lots connus ne compte pour aucun : ni commencé, ni actif, ni à relire.
  for (const [id, cs] of all.byLot) all.byLot.set(id, cs.filter((c) => !isAcknowledged(plan, c)));
  // Planifier un lot (commit qui ne touche que le plan) n'est pas y travailler : un lot « todo »
  // cité seulement par de tels commits n'a pas à être démarré. Ni par des commits antérieurs à
  // l'adoption du plan : citer un identifiant n'engageait alors à rien.
  for (const l of lots) {
    const cs = all.byLot.get(l.id);
    if (l.status === 'todo' && cs) all.byLot.set(l.id, workCommits(plan, root, cs));
  }
  // Un plan en lecture seule ne reçoit aucun verdict de raf : les deux portes n'y valent pas, même si
  // uxSince ou reviewSince y sont écrits à la main — l'écart ne pourrait jamais être levé.
  const gates = plan.readonly ? [] : [...uxIssues(plan), ...reviewIssues(plan, root, all.byLot)];
  // Un titre public trop long fait échouer le build du site : signalé dès ici, avec 80 caractères sans clé déclarée
  // — mais seulement si le projet publie des Nouveautés ; sans site, aucune limite ne s'applique.
  const max = readNewsConfig(plan.configFile ?? join(root, 'cadence.yaml')).publicTitleMax ?? (existsSync(newsDir) ? PUBLIC_TITLE_DEFAULT : Infinity);
  // Sans public:, le site reprend le titre de la Nouveauté la plus récente du lot terminé (cas ccc L32).
  const entries = loadEntries(newsDir);
  const titles = lots.flatMap((l) => {
    const reused = reusedNewsTitle(l, entries);
    const m = l.public ? publicTitleTooLong(l.public, max) : reused ? publicTitleTooLong(reused, max) : null;
    return m ? [{ message: `${l.id} : ${reused && !l.public ? m.replace('titre public', 'titre public repris de la Nouveauté') : m}` }] : [];
  });
  const issues: AuditIssue[] = [...check(lots, { ...linked, byLot: all.byLot }, today, opts.idle ?? 7, { readonly: plan.readonly, hasVisibleField: plan.hasVisibleField }), ...newsIssues(lots, entries, newsDir, hypothesesOf(root, plan.configFile ?? join(root, 'cadence.yaml'), plan.refs)), ...titles, ...gates, ...docSyncIssues(plan, root, all.byLot), ...resourceIssues(lots, root), ...windowIssues(lots), ...(plan.hasPublicField ? missingPublicTitles(lots, entries) : []),
    ...plan.ignore.invalid.map((src) => ({ message: `ignore : motif invalide « ${src} »` }))];
  // Un plan en lecture seule se corrige avec l'outil du projet : ne pas conseiller une commande raf qui refuserait.
  return plan.readonly ? issues.map((i) => ({ ...i, message: i.message.replace(/ — raf (start|public) .*$/, '') })) : issues;
}

/**
 * Hypothèses des fiches, dans le dossier de `porte.spec.dir` ; une configuration de la porte illisible n'empêche pas le contrôle : dossier par défaut.
 * Avec `refsOf` (L570, issue #33), celles que le lot ajoute ou modifie sur une fiche partagée — la clé « regles » de son acceptation, sinon ses commits spec/docs,
 * comme pour l'étape accept et les briefs — ; sans lui, ou quand rien ne restreint, la fiche entière.
 */
export function hypothesesOf(root: string, configFile: string, refsOf?: (text: string) => Ref[]): Map<string, string[]> {
  let dir = 'docs/specs';
  try {
    dir = readPorteConfig(configFile).spec.dir;
  } catch {
    // dossier par défaut
  }
  const restreint = refsOf
    ? (lot: string, fiche: string) => reglesDuLotPourBrief({ repo: root, lot, fiche, acceptation: findAcceptation(root, dir, lot, fiche) ?? undefined, partage: { dir, refsOf } })
    : undefined;
  return ficheHypotheses(root, dir, restreint);
}

/**
 * Documentation en retard (L143, clé `docs.sync`) : un lot en cours — ou terminé à partir de `docs.since` — dont les commits de
 * travail touchent des chemins sans toucher le document que la règle désigne. Les commits de plan ne comptent pas.
 * Un lot dont l'écart est acquitté et motivé (`raf docs-ok`, L317) n'est pas compté.
 */
function docSyncIssues(plan: Plan, root: string, byLot: Map<string, Commit[]>): AuditIssue[] {
  const { sync, since } = readDocsConfig(plan.configFile ?? join(root, 'cadence.yaml'));
  if (!sync.length) return [];
  return plan
    .lots()
    .filter((l) => !l.docsOk)
    .filter((l) => l.status === 'doing' || (l.status === 'done' && !!since && !!l.finished && l.finished >= since))
    .flatMap((l) => lotDocSyncGaps(sync, root, workCommits(plan, root, byLot.get(l.id) ?? [])).map((g) => ({ message: gapMessage(l.id, g) })));
}

/** Commits qui portent du travail sur un lot : ni antérieurs à l'adoption du plan, ni acquittés (`raf ignore`), ni réduits au plan, ni une simple version. */
export function workCommits(plan: Plan, root: string, commits: Commit[]): Commit[] {
  const adopted = plan.since;
  // Les fichiers de tous ces commits d'un seul `git log` : le filtre ci-dessous les lit un à un (L394, un `git diff-tree` par commit coûtait 89 % de `raf check`).
  preloadChangedFiles(root, commits.map((c) => c.sha));
  return commits.filter((c) => (!adopted || c.day >= adopted) && !isAcknowledged(plan, c) && !isPlanOnly(c.sha, plan, root) && !isReleaseOnly(c.sha, root));
}

/** Commits liés à un lot, du plus récent au plus ancien, avant tout tri : commits de plan et d'avant l'adoption compris. */
function lotCommits(plan: Plan, root: string, lotId: string): Commit[] {
  return linkCommits(plan.lots(), planCommits(plan, root), plan.refs).byLot.get(lotId) ?? [];
}

/**
 * Commits de travail des lots d'un rapprochement déjà fait (cf. lotWork) : le compte que montrent `raf now`, le tour et `session start`.
 * `ids` : les seuls lots dont l'écran affiche un compte — chaque commit filtré coûte des `git diff-tree`, inutiles pour les autres.
 */
export function workByLot(plan: Plan, root: string, linked: Linked, ids?: string[]): Map<string, Commit[]> {
  const wanted = ids ? new Set(ids) : null;
  const shown = [...linked.byLot].filter(([id]) => !wanted || wanted.has(id));
  preloadChangedFiles(root, shown.flatMap(([, commits]) => commits.map((c) => c.sha)));
  return new Map(shown.map(([id, commits]) => [id, workCommits(plan, root, commits)]));
}

/** Commits à relire d'un lot, du plus récent au plus ancien — ce que compte la porte de revue de code et que liste `raf commits`. */
export function lotWork(plan: Plan, root: string, lotId: string): Commit[] {
  return workCommits(plan, root, lotCommits(plan, root, lotId));
}

/** L981 : les commits de travail du lot qu'un cadence run qui tient la branche a faits dans son worktree, pas encore intégrés (du plus récent au plus ancien). */
export function lotRunWork(plan: Plan, root: string, lotId: string): Commit[] {
  const commits = runBranchCommits(root, (range) => planCommits(plan, root, { range }));
  return workCommits(plan, root, linkCommits(plan.lots(), commits, plan.refs).byLot.get(lotId) ?? []);
}

/**
 * Sous-tâches encore ouvertes d'un lot que citent ses commits de travail (`feat(L3/t2)`), avec le plus récent des commits qui
 * les citent (L82) : le travail est fait, il ne reste que le plan à tenir. Un commit qui ne cite que le lot ne couvre rien.
 * `neighbourWork` : les commits du lot dans ses dépôts voisins (`repoWork`, L62), lus après ceux du projet (L156).
 */
export function coveredTasks(plan: Plan, root: string, lotId: string, neighbourWork: Commit[] = []): { task: string; sha: string }[] {
  const lot = plan.lots().find((l) => l.id === lotId);
  if (!lot) return [];
  const open = new Set(lot.tasks.filter((t) => isOpen(t.status)).map((t) => t.id));
  const found = new Map<string, string>();
  for (const c of [...lotWork(plan, root, lotId), ...neighbourWork]) {
    const cited = citedRefs(c, plan.refs).filter((r) => r.lot === lotId && r.task);
    // `fix(L3/t1,t2)` : le motif des références ne lit que la première sous-tâche d'une liste à virgule.
    // Même texte que citedRefs : la portée quand elle cite des lots, sinon le message entier (le corps ne compte pas à côté d'une portée).
    // Chaque élément de la liste est relu par plan.refs, comme `lot/élément` : seul ce que le plan lirait lui-même est retenu
    // (`t4` n'est pas lu dans `t4-ux1` au format étranger), quel que soit le format du plan.
    const scope = scopeOf(c.subject);
    const text = scope !== null && plan.refs(scope).length > 0 ? scope : `${c.subject}\n${c.body}`;
    const element = '[\\w-]+(?:\\.[\\w-]+)*';
    const listed = cited.length > 0 ? [...text.matchAll(new RegExp(`(?<![\\w/.-])${escapeRe(lotId)}/(${element}(?:\\s*,\\s*(?:${escapeRe(lotId)}/)?${element})*)`, 'g'))].flatMap((m) => m[1].split(/\s*,\s*/)).map((e) => (e.startsWith(`${lotId}/`) ? e.slice(lotId.length + 1) : e)).flatMap((e) => plan.refs(`${lotId}/${e}`).filter((r) => r.lot === lotId && r.task).map((r) => r.task!)) : [];
    for (const task of [...cited.map((r) => r.task!), ...listed]) if (open.has(task) && !found.has(task)) found.set(task, c.sha);
  }
  return lot.tasks.filter((t) => found.has(t.id)).map((t) => ({ task: t.id, sha: found.get(t.id)! }));
}

/**
 * Commits à relire que la revue de code d'un lot ne couvre pas, parmi ses commits liés (du plus récent
 * au plus ancien) : tous sans verdict ; aucun pour un verdict qui ne dit pas quel commit il a relu
 * (écrit à la main) ; sinon ceux qui suivent le commit relu — tous quand il n'y en avait aucun, ou
 * quand il n'est plus parmi ceux du lot (historique réécrit) : la revue ne se rattache alors à rien.
 */
function unreviewed(plan: Plan, root: string, lotId: string, review: Verdict | undefined, linked: Commit[]): Commit[] {
  if (!review) return workCommits(plan, root, linked);
  const reviewed = review.commit;
  if (reviewed === undefined) return [];
  const at = reviewed === null ? -1 : linked.findIndex((c) => c.sha === reviewed);
  // Seuls les commits postérieurs sont examinés : un lot relu à son dernier commit ne coûte aucun appel git.
  if (at >= 0 || reviewed === null || tryGit(root, ['cat-file', '-e', `${reviewed}^{commit}`]) === null) return workCommits(plan, root, at < 0 ? linked : linked.slice(0, at));
  const covered = rebasedReview(plan, root, lotId, reviewed, linked);
  return workCommits(plan, root, linked.filter((c) => !covered.has(c.sha)));
}

/**
 * L981, revue r1 : les commits de `linked` (histoire de HEAD) qu'une revue arrêtée à `reviewed`, absent de cette histoire, couvre : ses ancêtres, et la
 * copie rebasée de chaque commit relu du lot (`rebasedCopies`, un commit par commit). Un commit du lot changé au rebase, ou arrivé sur main pendant le
 * run, n'est la copie d'aucun commit relu : il reste à relire.
 */
function rebasedReview(plan: Plan, root: string, lotId: string, reviewed: string, linked: Commit[]): Set<string> {
  const notBelow = new Set((tryGit(root, ['rev-list', 'HEAD', `^${reviewed}`]) ?? '').split('\n').filter(Boolean));
  const side = (linkCommits(plan.lots(), readCommits(root, { range: [reviewed, '^HEAD'] }), plan.refs).byLot.get(lotId) ?? []).map((c) => c.sha);
  const copies = rebasedCopies(root, side, linked.filter((c) => notBelow.has(c.sha)).map((c) => c.sha));
  return new Set(linked.filter((c) => !notBelow.has(c.sha) || copies.has(c.sha)).map((c) => c.sha));
}

/** Un texte de verdict de revue COMMENCE par « non conforme » / « not compliant » (ponctuation et guillemets d'ouverture admis ; le mot « conforme » dedans ne compte pas) ; « conforme après 1 correction » reste conforme, même s'il cite la formule plus loin (L660). */
export function isNonConformingVerdict(text: string): boolean {
  return /^[^\p{L}\p{N}]*(?:non[\s-]*conforme|not\s+compliant|non[\s-]*compliant)/iu.test(text);
}

/** Un lot dont l'intervalle à livrer porte des commits de travail, avec ce qui décide s'il se livre (L474). */
interface DeliveryLot {
  id: string;
  title: string;
  /** done, prêt (revue de code couvrant ses commits) ou abandonné : se livre. Sinon : bloque. */
  blocking: boolean;
  state: string;
  /**
   * L747 : lot ouvert d'un plan en lecture seule sans revue (ni champ de revue lu, ni `raf review` possible), livré parce que ses commits
   * sont sous le sha : son outil ne le dit « terminé » qu'à la livraison et n'a pas d'état « prêt ». Sa relecture n'est pas vérifiée par cadence.
   */
  unchecked?: true;
}

/**
 * Les lots dont les commits de travail sont dans l'histoire de `sha` après `base` (toute l'histoire sans `base`), avec leur état de livraison (L474, hors vague) :
 * `done` et abandonné ne bloquent pas ; un lot « prêt » (son verdict de revue, conforme, couvre tous ses commits) non plus ; un lot à faire ou en cours, non relu
 * ou relu avant des commits postérieurs, bloque — sauf dans un plan en lecture seule sans revue (L747), où il se livre, marqué `unchecked`. Un commit qui cite un lot que le plan ne connaît pas (clos et archivé, ou inconnu) n'en fait pas un lot.
 */
export function deliveryLots(plan: Plan, root: string, sha: string, base: string | null): DeliveryLot[] {
  const inRange = planCommits(plan, root, { range: base ? `${base}..${sha}` : sha });
  const { byLot } = linkCommits(plan.lots(), inRange, plan.refs);
  // L805 : la même règle que le hook pre-push (L784) — un commit qui ne touche que le plan, `.cadence/` (registre des demandes) et les sorties de `plan.onWrite`
  // n'est pas du travail du lot qu'il cite (vécu ol 22-11 : « plan(L269): … » bloquait la livraison de L262).
  const work = (commits: Commit[]) => workCommits(plan, root, commits).filter((c) => !isPlanSideOnly(c.sha, plan, root));
  return plan.lots().filter((l) => work(byLot.get(l.id) ?? []).length > 0).map((l) => ({ id: l.id, title: l.title, ...deliveryState(plan, root, l, sha) }));
}

/** L'état de livraison d'un lot qui a du travail sous `sha` (cf. deliveryLots). */
function deliveryState(plan: Plan, root: string, l: Lot, sha: string): Omit<DeliveryLot, 'id' | 'title'> {
  if (l.status === 'done') return { blocking: false, state: 'terminé' };
  if (l.status === 'dropped') return { blocking: false, state: 'abandonné' };
  const state = l.status === 'todo' ? 'à faire' : 'en cours';
  // L747 : un plan tenu par un autre outil n'a pas de champ de revue et ne dit un lot « terminé » qu'à sa livraison ; ses commits sous le sha le livrent.
  // Un plan natif garde la garde entière : sans revue conforme couvrant ses commits, le lot bloque.
  if (!l.review) return plan.readonly ? { blocking: false, state: `${state}, plan en lecture seule sans revue : livré avec ses commits`, unchecked: true } : { blocking: true, state: `${state}, non relu` };
  // Couverture jugée sur les commits du lot jusqu'à `sha` seulement : un `fix` posé au-dessus du sha livré n'est pas livré.
  const late = unreviewed(plan, root, l.id, l.review, lotCommits(plan, root, l.id)).filter((c) => isAncestor(root, c.sha, sha) && !isPlanSideOnly(c.sha, plan, root)).length;
  if (late > 0) return { blocking: true, state: `${state}, relu avant ${late} commit(s)` };
  // Prêt = revue CONFORME couvrant les commits (côté vague, un lot n'est ready qu'après une revue conforme).
  return isNonConformingVerdict(l.review.verdict) ? { blocking: true, state: `${state}, relu non conforme` } : { blocking: false, state: 'prêt' };
}

/** Nombre de commits d'un lot que sa revue de code ne couvre pas — ce que `raf done` refuse quand la porte est active. */
export function unreviewedWork(plan: Plan, root: string, lotId: string): number {
  return unreviewedCommits(plan, root, lotId).length;
}

/** Les commits du lot que sa revue de code ne couvre pas encore (ceux que `unreviewedWork` compte) : ce que mesure la revue conseillée du tour (L976). */
export function unreviewedCommits(plan: Plan, root: string, lotId: string): Commit[] {
  const lot = plan.lots().find((l) => l.id === lotId);
  return lot ? unreviewed(plan, root, lotId, lot.review, lotCommits(plan, root, lotId)) : [];
}

/**
 * Lots visibles terminés APRÈS le jour d'activation sans revue UX enregistrée. Le jour même est exclu :
 * à la journée près, on ne distingue pas un lot fermé avant l'activation d'un lot fermé après
 * (et `raf done` refuse de toute façon dès l'activation).
 */
function uxIssues(plan: Plan): { message: string }[] {
  const since = plan.uxSince;
  if (!since) return [];
  return plan
    .lots()
    .filter((l) => l.visible && l.status === 'done' && !l.ux && (!l.finished || l.finished > since))
    .map((l) => ({ message: `${l.id} est visible et terminé sans revue UX — raf ux ${l.id} "verdict"` }));
}

/**
 * Lots terminés APRÈS le jour d'activation avec des commits à relire que leur revue de code ne couvre
 * pas : aucun verdict, ou un verdict antérieur à ces commits. Même règle de date que `uxIssues` ; un
 * lot sans commit n'a rien à faire relire.
 */
function reviewIssues(plan: Plan, root: string, byLot: Map<string, Commit[]>): { message: string }[] {
  const since = plan.reviewSince;
  if (!since) return [];
  return plan
    .lots()
    .filter((l) => l.status === 'done' && (!l.finished || l.finished > since))
    .map((l) => ({ id: l.id, reviewed: !!l.review, commits: unreviewed(plan, root, l.id, l.review, byLot.get(l.id) ?? []).length }))
    .filter((l) => l.commits > 0)
    .map((l) => ({
      message: l.reviewed
        ? `${l.id} est terminé avec ${l.commits} commit(s) postérieur(s) à sa revue de code, à refaire — raf review ${l.id} "verdict"`
        : `${l.id} est terminé avec ${l.commits} commit(s) sans revue de code — raf review ${l.id} "verdict"`,
    }));
}

/** Avancement de la condition de tirage d'un lot (L219) ; `undefined` sans champ `gate`. Le compte porte sur tous les lots du plan, récurrents compris. */
interface GateProgress {
  count: number;
  n: number;
  label: string;
  met: boolean;
}

export function gateProgress(all: Lot[], lot: Lot): GateProgress | undefined {
  const g = lot.gate;
  if (!g) return undefined;
  if (g.invalid) return { count: 0, n: 0, label: '', met: false };
  const count = all.filter((l) => l.status === 'done' && (g.criterion === 'spec' ? l.spec === true : l.screen === 'page')).length;
  return { count, n: g.count, label: g.criterion === 'spec' ? 'spec: true' : 'screen: page', met: count >= g.count };
}

/** « <compte>/<N> lots <critère> faits » ; un gate mal formé n'a pas d'avancement à dire. */
export function gateText(p: GateProgress): string {
  return p.n === 0 ? 'condition de tirage invalide' : `${p.count}/${p.n} lots ${p.label} faits`;
}

/** Les lots en attente d'une condition de tirage non remplie (ou mal formée), avec leur avancement, parmi `blocked` de nextUp. */
export function gateWaiting(all: Lot[], blocked: Lot[]): { lot: Lot; text: string }[] {
  return blocked.flatMap((lot) => {
    const p = gateProgress(all, lot);
    return p && !p.met ? [{ lot, text: gateText(p) }] : [];
  });
}

/** Lignes « lot ouvert dont toutes les sous-tâches sont done ou dropped » (L473) : `raf done` refuse les sous-tâches ouvertes mais ne propose pas de fermer le lot. Ni lot clos, ni récurrent, ni lot sans sous-tâche. */
export function closableLines(all: Lot[], readonly: boolean): string[] {
  return all
    .filter((l) => isOpen(l.status) && !isRecurring(l) && l.tasks.length > 0 && l.tasks.every((t) => !isOpen(t.status)))
    .map((l) => {
      const n = l.tasks.length;
      return `${l.id}  ${l.title} — ${n} sous-tâche${n > 1 ? 's' : ''} fermée${n > 1 ? 's' : ''} : ${readonly ? "le fermer avec l'outil du projet" : `raf done ${l.id}`}`;
    });
}

/**
 * Ce qui vient ensuite : lots en cours, puis lots prêts (dépendances closes, condition de tirage tenue, événement `apres:` passé).
 * L1018 : en tête des prêts, ceux que l'humain a validés ou dont l'événement `apres:` est passé, le plus ancien d'abord (`headOf`) ; puis les gains rapides.
 * `today` juge un `apres:` daté (le jour local à défaut).
 */
export function nextUp(all: Lot[], today: Day = toDay(new Date())): { doing: Lot[]; ready: Lot[]; blocked: Lot[] } {
  // Les lots récurrents ont leur propre section (raf now) : ils ne sont ni « en cours » ni « à suivre ».
  const lots = all.filter((l) => !isRecurring(l));
  const byId = new Map(lots.map((l) => [l.id, l]));
  const doing = lots.filter((l) => l.status === 'doing');
  const head = new Map<Lot, Head | null>();
  const ready = lots
    .filter((l) => l.status === 'todo' && l.after.every((d) => !byId.has(d) || !isOpen(byId.get(d)!.status)) && (gateProgress(all, l)?.met ?? true) && (apresState(l, byId, today)?.passed ?? true))
    .map((l) => (head.set(l, headOf(l, byId, today)), l))
    .sort((a, b) => headRank(head.get(a)!, head.get(b)!) || Number(b.quickwin) - Number(a.quickwin));
  const blocked = lots.filter((l) => l.status === 'todo' && !ready.includes(l));
  return { doing, ready, blocked };
}

/** Rang de tirage L1018 : un lot en tête passe avant les autres ; entre deux en tête, le plus ancien (`since`, un non daté après les datés). */
function headRank(a: Head | null, b: Head | null): number {
  if (!a || !b) return Number(!!b) - Number(!!a);
  if (a.since === b.since) return 0;
  if (!a.since || !b.since) return a.since ? -1 : 1;
  return a.since < b.since ? -1 : 1;
}
