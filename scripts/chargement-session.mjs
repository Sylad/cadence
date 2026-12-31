// L1312 : ce qu'une session de `cadence run` charge de Claude Code. Par défaut les seuls outils de lecture, d'écriture, Bash et Agent, aucun serveur MCP et
// aucun skill ; `run.session` du cadence.yaml en garde ce que le projet nomme (`keepTools`, `keepMcpServers`, `keepSkills`). Les hooks, les CLAUDE.md, les
// connaissances et les pièces n'en dépendent pas : ni `--bare` ni `--setting-sources`, qui les couperaient.
// Mesures sur Claude Code 2.1.358 (docs/mesures/socle-run-2026-11-28.md, « L1312 ») : `--tools` ignore en silence un nom inconnu, d'où le refus d'ici ;
// `--strict-mcp-config` ne laisse que les serveurs de `--mcp-config` ; l'identité d'un skill est le nom de son dossier, pas le `name:` de son en-tête.
// JavaScript sans dépendance : scripts/regeneration.mjs (la validation de cadence.yaml, src et v2) et v2/src/run/run.ts l'importent.
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';

/** Les outils de toute session de run. */
export const OUTILS_DE_BASE = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'Agent'];
/** Ceux qu'un projet peut garder en plus (`run.session.keepTools`) : les noms que `--tools` reconnaît en `claude -p`, hors outils du lead. */
export const OUTILS_AU_CHOIX = ['NotebookEdit', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskStop', 'TaskUpdate', 'ToolSearch', 'WebFetch', 'WebSearch'];
/** Les skills livrés avec Claude Code : un projet peut en nommer un ; dès qu'un skill est gardé, les autres sont coupés un par un. */
export const SKILLS_INTEGRES = ['batch', 'claude-api', 'claude-approvals', 'code-review', 'dataviz', 'debug', 'deep-research', 'design-sync', 'doctor',
  'fewer-permission-prompts', 'init', 'keybindings-help', 'loop', 'plugin-authoring', 'run', 'run-skill-generator', 'security-review', 'simplify',
  'update-config', 'verify', 'workflow-authoring'];

/** Refuse un outil que la session ne connaîtrait pas ; rend la liste telle quelle. */
export function verifierOutils(outils) {
  const inconnu = outils.find((o) => !OUTILS_DE_BASE.includes(o) && !OUTILS_AU_CHOIX.includes(o));
  if (inconnu !== undefined) throw new Error(`run.session.keepTools : outil inconnu « ${inconnu} » (attendu : ${OUTILS_AU_CHOIX.join(', ')} ; toujours là : `
    + `${OUTILS_DE_BASE.join(', ')} ; un skill se nomme dans run.session.keepSkills, un serveur MCP dans run.session.keepMcpServers)`);
  return outils;
}

const objet = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});
/** Le texte d'une configuration JSON. Mal formée, elle est refusée en nommant le fichier, sans le message de JSON.parse, qui cite un bout du texte (un secret). */
function analyser(texte, f) {
  try { return objet(JSON.parse(texte)); } catch { throw new Error(`${f} : JSON mal formé, corrige-le (ses serveurs MCP ne se lisent pas)`); }
}
const json = (f) => (existsSync(f) ? analyser(readFileSync(f, 'utf8'), f) : {});
/** La sortie d'un git en lecture sur le commit donné ; un échec nomme ce qu'on y cherchait. */
function gitSurCommit(cwd, commit, quoi, ...a) {
  const r = gitSpawnSync(a, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${a[0]} de ${quoi} au commit ${commit} : ${(r.stderr || r.error?.message || 'échec').trim()}`);
  return r.stdout;
}
/** Un fichier du dépôt tel qu'au commit donné : ce que la session change dans son worktree n'y entre pas. */
function jsonDuCommit(cwd, commit, nom) {
  const git = (...a) => gitSurCommit(cwd, commit, nom, ...a);
  return git('ls-tree', '--name-only', commit, '--', nom).trim() ? analyser(git('show', `${commit}:./${nom}`), `${nom} (commit ${commit.slice(0, 9)})`) : {};
}
/** Les skills et commandes que le dépôt portait au commit donné, nommés comme ceux de deDossier. */
function skillsDuCommit(cwd, commit) {
  const fichiers = gitSurCommit(cwd, commit, '.claude', 'ls-tree', '-r', '-z', '--name-only', commit, '--', '.claude/skills', '.claude/commands').split('\0');
  return fichiers.flatMap((f) => /^\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(f)?.[1] ?? /^\.claude\/commands\/(.+)\.md$/.exec(f)?.[1].replaceAll('/', ':') ?? []);
}
const lister = (d) => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } };

const skillsDe = (d) => lister(d).map((x) => x.name).filter((n) => existsSync(join(d, n, 'SKILL.md')));
/** Les commandes (`commands/**.md`), servies par l'outil Skill comme des skills : `sous/x.md` se nomme `sous:x`. */
function commandesDe(d, racine = d) {
  return lister(d).flatMap((x) => {
    const f = join(d, x.name);
    if (x.isDirectory()) return commandesDe(f, racine);
    return x.name.endsWith('.md') ? [relative(racine, f).slice(0, -3).split(sep).join(':')] : [];
  });
}
const deDossier = (d) => [...skillsDe(join(d, 'skills')), ...commandesDe(join(d, 'commands'))];

/** Le dossier de configuration de Claude Code et son `.claude.json`. */
const configuration = (env) => {
  const maison = env.HOME || homedir();
  return { dossier: env.CLAUDE_CONFIG_DIR || join(maison, '.claude'), etat: join(env.CLAUDE_CONFIG_DIR || maison, '.claude.json') };
};

/** Les skills et commandes que `skillOverrides` sait couper : ceux de l'utilisateur, du projet et de Claude Code (pas ceux des plugins, mesuré). */
export function skillsCoupables(worktree, env) {
  return [...new Set([...deDossier(configuration(env).dossier), ...deDossier(join(worktree, '.claude')), ...SKILLS_INTEGRES])];
}
/** Rien de gardé : aucune clé, `--disable-slash-commands` les coupe tous. Sinon chacun des autres à `off`. */
export function coupesSkills(gardes, worktree, env) {
  return gardes.length ? Object.fromEntries(skillsCoupables(worktree, env).filter((n) => !gardes.includes(n)).map((n) => [n, 'off'])) : {};
}

/** Un fichier de serveurs : `{ mcpServers: { <nom>: … } }`, ou à plat comme le `.mcp.json` de certains plugins. */
const serveursDe = (o, aPlat = false) => (o.mcpServers !== undefined || !aPlat ? objet(o.mcpServers) : o);
function serveursDuPlugin({ dossier }) {
  const declares = json(join(dossier, '.claude-plugin', 'plugin.json')).mcpServers;
  const duManifeste = [declares ?? []].flat().map((d) => (typeof d === 'string' ? serveursDe(json(join(dossier, d)), true) : serveursDe(objet(d), true)));
  const tous = Object.assign({}, serveursDe(json(join(dossier, '.mcp.json')), true), ...duManifeste);
  // Hors de son plugin, Claude Code ne connaît plus la racine du plugin : elle est écrite dans la définition.
  return JSON.parse(JSON.stringify(tous), (_, v) => (typeof v === 'string' ? v.replaceAll('${CLAUDE_PLUGIN_ROOT}', dossier) : v));
}
/** Les serveurs MCP visibles du dépôt, par nom, dans l'ordre de priorité de Claude Code : local, projet, utilisateur, puis plugins gardés. */
export function serveursConnus({ worktree, depots = [], env, plugins = [], commit }) {
  const etat = json(configuration(env).etat);
  const duProjet = commit ? jsonDuCommit(worktree, commit, '.mcp.json') : json(join(worktree, '.mcp.json'));
  const locaux = [worktree, ...depots].map((d) => serveursDe(objet(objet(etat.projects)[d])));
  return Object.assign({}, ...[...locaux, serveursDe(duProjet), serveursDe(etat), ...plugins.map(serveursDuPlugin)].reverse());
}

const liste = (l) => (l.length ? [...l].sort().join(', ') : 'aucun');
const absent = (noms, connus) => noms.find((n) => !connus.includes(n));
/** Les définitions des serveurs gardés ; un nom introuvable est refusé en citant la clé. */
export function serveursGardes(noms, ou) {
  if (!noms.length) return {};
  const connus = serveursConnus(ou), inconnu = absent(noms, Object.keys(connus));
  if (inconnu !== undefined) throw new Error(`run.session.keepMcpServers : serveur MCP inconnu « ${inconnu} » (trouvés : ${liste(Object.keys(connus))} ; `
    + `cherchés dans .mcp.json du dépôt${ou.commit ? ` au commit ${ou.commit.slice(0, 9)}` : ''}, .claude.json de Claude Code et les plugins cadence et playwright activés)`);
  return Object.fromEntries(noms.map((n) => [n, connus[n]]));
}
/**
 * Refuse un skill nommé que rien ne déclare. `ou.commit` : un skill que le projet portait au commit dont part le run reste connu, la session peut le
 * retirer de son worktree sans arrêter son propre run (comme elle peut changer .mcp.json).
 */
function refuserSkillsInconnus(noms, ou) {
  if (!noms.length) return;
  const connus = [...skillsCoupables(ou.worktree, ou.env), ...(ou.plugins ?? []).flatMap((p) => deDossier(p.dossier).map((n) => p.prefixe + n))];
  let inconnu = absent(noms, connus);
  if (inconnu !== undefined && ou.commit) inconnu = absent(noms, [...connus, ...skillsDuCommit(ou.worktree, ou.commit)]);
  if (inconnu !== undefined) throw new Error(`run.session.keepSkills : skill inconnu « ${inconnu} » (trouvés : ${liste(connus)} ; `
    + 'le nom est celui du dossier du skill, cherché dans .claude/skills et .claude/commands du dépôt et de l\'utilisateur et dans les plugins cadence et playwright activés)');
}
/** Refuse, avant toute session, un skill ou un serveur MCP nommé que rien ne déclare. `ou` : où chercher (worktree, dépôts, env, plugins gardés). */
export function refuserInconnus(options, ou) {
  serveursGardes(options.keepMcpServers, ou);
  refuserSkillsInconnus(options.keepSkills, ou);
}

/** Les définitions des serveurs gardés, à côté des réglages de la session : elles peuvent porter un secret, donc ni dans les arguments ni dans l'état. */
function ecrireServeurs(reglages, serveurs) {
  const dossier = dirname(reglages), f = join(dossier, 'mcp.json');
  chmodSync(dossier, 0o700); // ecrireReglages (v2/src/session/claude.ts) l'a fermé, et le refait à chaque session
  rmSync(f, { force: true });
  writeFileSync(f, JSON.stringify({ mcpServers: serveurs }, null, 1), { mode: 0o400 });
  chmodSync(dossier, 0o500);
  return f;
}
/**
 * Les arguments de chargement d'une session, à placer APRÈS ceux de argsClaude, qui viennent d'écrire `reglages` (settings.json). `--tools` et
 * `--mcp-config` prennent plusieurs valeurs : une autre option les suit toujours, jamais le prompt.
 */
export function argsChargement(options, reglages, ou) {
  const serveurs = serveursGardes(options.keepMcpServers, ou), mcp = Object.keys(serveurs).length > 0, skills = options.keepSkills.length > 0;
  refuserSkillsInconnus(options.keepSkills, ou); // à chaque tour : un skill retiré depuis le lancement arrête le run en le nommant, comme un serveur MCP
  const outils = new Set([...OUTILS_DE_BASE, ...options.keepTools, ...(skills ? ['Skill'] : []), ...(mcp ? ['ToolSearch'] : [])]); // ToolSearch : schémas MCP différés
  return ['--tools', [...outils].join(','), ...(mcp ? ['--mcp-config', ecrireServeurs(reglages, serveurs)] : []), '--strict-mcp-config',
    ...(skills ? [] : ['--disable-slash-commands'])];
}
