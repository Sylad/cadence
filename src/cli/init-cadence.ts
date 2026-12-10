// L922/t1, t9, t12 (D-43) : `cadence init`, le socle qui pose les mécanismes génériques d'un projet ou d'un dossier de lead neuf sans geste manuel.
// `raf init` s'il manque un plan (dans un dépôt git), la clé `gardes:` et les réglages par défaut commentés dans cadence.yaml, le bloc de règles
// génériques dans CLAUDE.md, la borne de CLAUDE.md, `tmp/` ignoré. N'écrase rien : une clé déjà là est gardée, un bloc déjà posé n'est pas recopié.
// `--verifier` dit si les gardes sont toujours branchées (code 1 sinon) ; `--regles carte|ecran` pose un jeu de règles de domaine.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isObject, readYamlFile } from '../config/yaml-keys.js';
import { gitRoot } from '../git.js';
import { findLeadDir } from '../lead/lead.js';
import { hasPlan } from '../migrate/migrate.js';
import { RafError } from '../plan/plan.js';
import { ENV_PROPOSE, verifierGardes, type Constat } from '../gardes/verifier.js';
import { type Io, parseCli } from './context.js';
import { ensureGitignore } from './setup-commands.js';

const TEMPLATES = fileURLToPath(new URL('../../templates/init', import.meta.url));
const gabarit = (nom: string): string => readFileSync(join(TEMPLATES, nom), 'utf8');

/** Les jeux de règles de domaine que `--regles` pose, chacun dans son bloc de CLAUDE.md. */
const REGLES = ['carte', 'ecran'] as const;
const USAGE = 'usage : cadence init [--project nom] [--prefix L] [--no-hook] [--regles carte|ecran]… | cadence init --verifier';

/** Les blocs de cadence.yaml que `cadence init` pose, par clé racine : chacun n'est ajouté que si la clé manque. */
const BLOCS: Record<string, string> = {
  gardes: `# Gardes du greffon cadence (L922, docs/gardes.md) : chacune lit ici son réglage, « off » l'éteint.
gardes:
  processus: on      # refuse pkill, killall, pgrep -f, fuser -k, un kill par port ou qui vise la session elle-même
  arret: on          # refuse un lancement (run, livraison, sous-agent) entre lead.arret et lead.reprise
  heure: on          # l'heure et les échéances de lead.arret à chaque message, et après 16 h toutes les 15 min
  compactage: on     # la consigne de compactage : travaux en fond, questions ouvertes, runs non finis, demandes ouvertes
  modeleAgents: on   # un agent de lecture lancé sans modèle : Explore et web-fetch sur haiku, Plan sur sonnet
  # modeleAgents: { Explore: haiku, web-fetch: haiku, Plan: sonnet }   # ou la table type d'agent → modèle
  connexion: on      # cadence run vérifie la connexion de Claude Code avant d'ouvrir la session
`,
  lead: `# Les échéances du soir et la reprise du matin (gardes arret et heure, lead tour) ; à régler sur vos heures.
lead:
  arret: "19:30/20:00"   # plus de run neuf à la première échéance, plus rien de lancé à la seconde
  reprise: "06:00"       # les lancements reprennent à cette heure
  # rythme: off          # éteint le ⚠ de lead tour quand le quota hebdo serait vide avant la remise à zéro
`,
  session: `# L'index MEMORY.md de Claude Code tassé sous son seuil à chaque reprise et clôture (entrées datées seulement, rien supprimé).
session:
  memoire:
    tasser: on
# memory:
#   indexMaxBytes: 12000   # le seuil de l'index MEMORY.md
`,
  securite: `# Failles connues des dépendances, relevées chaque semaine par lead tour : défaut npm audit (package-lock.json) ou pnpm audit
# (pnpm-lock.yaml) ; « securite: off » l'éteint.
# securite:
#   commande: npm audit --json
#   production: npm audit --json --omit=dev
#   jours: 7
`,
  bounds: `# Un CLAUDE.md long est payé à chaque tour de chaque session : le reste va dans docs/ ou regles/*.md.
bounds:
  - paths: [CLAUDE.md]
    lines: 120
`,
};

/** Le bloc de CLAUDE.md d'un jeu de règles, entre ses balises. */
const bloc = (nom: string, texte: string): string => `<!-- cadence:${nom} -->\n${texte.trimEnd()}\n<!-- /cadence:${nom} -->\n`;

/** Ajoute à `file` le bloc `nom` s'il n'y est pas ; crée le fichier (titre `titre`) s'il manque. Rend la ligne du rapport. */
function poserBloc(file: string, nom: string, texte: string, titre: string): string {
  const avant = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (avant?.includes(`<!-- cadence:${nom} -->`)) return `${basename(file)} : bloc ${nom} déjà posé`;
  const tete = avant === null ? `# ${titre}\n\n` : `${avant}${avant.endsWith('\n') ? '' : '\n'}\n`;
  writeFileSync(file, `${tete}${bloc(nom, texte)}`);
  return `${basename(file)} : bloc ${nom} ${avant === null ? 'créé' : 'ajouté'}`;
}

/** Les blocs de cadence.yaml à poser : ceux dont la clé manque ; `lead` seulement quand aucun dossier parent ne porte déjà les échéances. */
function blocsAPoser(dir: string, doc: Record<string, unknown>, texte: string): string[] {
  const leadAuDessus = findLeadDir(dirname(dir)) !== dirname(dir) || isLeadDir(dirname(dir));
  // le bloc securite est tout en commentaire : sa ligne « # securite: » dit qu'il est déjà posé
  return Object.keys(BLOCS).filter((k) => !(k in doc) && !(k === 'lead' && leadAuDessus) && !(k === 'securite' && /^# securite:/m.test(texte)));
}

function isLeadDir(dir: string): boolean {
  try {
    const d = readYamlFile(join(dir, 'cadence.yaml'));
    return isObject(d) && ('lead' in d || 'priority' in d);
  } catch {
    return false;
  }
}

/** Pose les blocs manquants de cadence.yaml ; rend les lignes du rapport. */
function poserYaml(dir: string): string[] {
  const file = join(dir, 'cadence.yaml');
  const doc = readYamlFile(file);
  if (doc !== undefined && doc !== null && !isObject(doc)) throw new RafError(`${file} : une table yaml attendue, cadence init n'y écrit rien`);
  const table = (doc ?? {}) as Record<string, unknown>;
  const avant = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const cles = blocsAPoser(dir, table, avant);
  const gardees = Object.keys(BLOCS).filter((k) => k in table).map((k) => `cadence.yaml : ${k} déjà là, gardé`);
  if (!cles.length) return gardees;
  const tete = avant === '' ? '# cadence.yaml — réglages posés par cadence init (L922) ; chaque réglage est commenté, à garder ou couper.\n\n' : `${avant}${avant.endsWith('\n') ? '' : '\n'}\n`;
  writeFileSync(file, `${tete}${cles.map((k) => BLOCS[k]).join('\n')}`);
  const lead = cles.includes('lead') || 'lead' in table ? [] : ['cadence.yaml : lead non posé, les échéances se lisent dans le cadence.yaml du dossier parent'];
  return [...gardees, `cadence.yaml : ${cles.join(', ')} posé${cles.length > 1 ? 's' : ''}`, ...lead];
}

/** Pose un jeu de règles de domaine : `carte` (bloc de CLAUDE.md), `ecran` (skill du projet et bloc de CLAUDE.md). */
function poserRegles(dir: string, nom: string, titre: string): string[] {
  if (!(REGLES as readonly string[]).includes(nom)) throw new RafError(`--regles ${nom} inconnu (attendu : ${REGLES.join(', ')}) ; ${USAGE}`);
  const lignes = [poserBloc(join(dir, 'CLAUDE.md'), `regles-${nom}`, gabarit(`regles-${nom}.md`), titre)];
  if (nom === 'ecran') {
    const skill = join(dir, '.claude', 'skills', 'regles-ecran', 'SKILL.md');
    if (existsSync(skill)) lignes.push('skill regles-ecran : déjà là, gardé (.claude/skills/regles-ecran/SKILL.md)');
    else {
      mkdirSync(dirname(skill), { recursive: true });
      writeFileSync(skill, gabarit('skill-regles-ecran/SKILL.md'));
      lignes.push('skill regles-ecran : posé (.claude/skills/regles-ecran/SKILL.md)');
    }
  }
  return lignes;
}

const marque = (c: Constat): string => `${c.niveau === 'ok' ? '✓' : c.niveau === 'warn' ? '⚠' : '·'} ${c.texte}`;

/** `cadence init --verifier` : les constats, code 1 dès un ⚠. */
function verifier(dir: string, io: Io): number {
  const constats = verifierGardes(dir, io.env);
  for (const c of constats) io.out(marque(c));
  return constats.some((c) => c.niveau === 'warn') ? 1 : 0;
}

type Valeurs = ReturnType<typeof parseCli>['values'];

/** Après le plan : cadence.yaml, CLAUDE.md, `tmp/` ignoré, les règles de domaine demandées, et la vérification des gardes. */
function poserTout(dir: string, git: boolean, values: Valeurs, io: Io): number {
  const titre = values.project ?? basename(dir);
  for (const l of poserYaml(dir)) io.out(l);
  io.out(poserBloc(join(dir, 'CLAUDE.md'), 'regles', gabarit('regles.md'), titre));
  if (git && ensureGitignore(dir, 'tmp/')) io.out('.gitignore : tmp/');
  for (const r of values.regles ?? []) for (const l of poserRegles(dir, r, titre)) io.out(l);
  for (const c of verifierGardes(dir, io.env)) io.out(marque(c));
  if (Object.keys(ENV_PROPOSE).some((k) => io.env[k] === undefined)) io.out('(proposé : à ajouter vous-même ; cadence ne modifie pas les réglages de Claude Code)');
  return 0;
}

/** Vrai quand le dossier a déjà un plan (raf.yaml, ou la clé `plan` de cadence.yaml). */
function aUnPlan(dir: string): boolean {
  if (hasPlan(dir)) return true;
  const doc = readYamlFile(join(dir, 'cadence.yaml'));
  return isObject(doc) && 'plan' in doc;
}

/** Les options de `cadence init` que `raf init` reçoit. */
const passeARafInit = (values: Valeurs): string[] =>
  [...(values.project ? ['--project', values.project] : []), ...(values.prefix ? ['--prefix', values.prefix] : []), ...(values['no-hook'] ? ['--no-hook'] : [])];

/** Refuse `--verifier` accompagné, et un `--regles` inconnu, avant toute écriture. */
function validerOptions(values: Valeurs): void {
  if (values.verifier && (values.regles?.length || values.project || values.prefix || values['no-hook'])) throw new RafError(`--verifier ne prend aucune autre option ; ${USAGE}`);
  for (const r of values.regles ?? []) if (!(REGLES as readonly string[]).includes(r)) throw new RafError(`--regles ${r} inconnu (attendu : ${REGLES.join(', ')}) ; ${USAGE}`);
}

/**
 * `cadence init` : `run` est le dispatch de cli.ts (pour `raf init`). Dans un dépôt git sans plan, `raf init` d'abord (les options --project, --prefix,
 * --no-hook lui vont) ; puis cadence.yaml, CLAUDE.md, `tmp/` ignoré, les règles de domaine demandées, et la vérification des gardes.
 */
export function cadenceInit(argv: string[], io: Io, run: (argv: string[], io: Io) => number | Promise<number>): number | Promise<number> {
  const { values, positionals } = parseCli(argv);
  if (positionals.length) throw new RafError(USAGE);
  validerOptions(values);
  const git = gitRoot(io.cwd);
  const dir = git ?? io.cwd;
  if (values.verifier) return verifier(dir, io);
  if (!git || aUnPlan(dir)) {
    io.out(git ? 'plan : déjà là (raf init non rejoué)' : 'plan : aucun (dossier hors git : dossier de lead, sans plan)');
    return poserTout(dir, Boolean(git), values, io);
  }
  const r = run(['init', ...passeARafInit(values)], io);
  const ensuite = (code: number) => (code === 0 ? poserTout(dir, true, values, io) : code);
  return r instanceof Promise ? r.then(ensuite) : ensuite(r);
}
