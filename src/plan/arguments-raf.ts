// Les mots qu'attend chaque commande de raf et de cadence (L1385). Le 31-12, `raf drop L1131 "raison"` a abandonné six lots et jeté les six raisons sans
// rien dire : chaque commande lisait ses premiers mots et taisait les autres. Le contrôle se fait ici, une fois, avant toute lecture ou écriture.
import { shellQuote } from '../deliver/deliver-tete.js';

/**
 * Une façon d'appeler une commande. `mots` : les mots fixes attendus en tête (null, un mot libre) ; `option` : l'option qui la distingue ; `max` : le
 * nombre de mots lus après le nom de la commande, null quand la suite est lue en entier (un texte, une liste). La première forme qui convient compte.
 */
export interface Forme { mots?: readonly (string | null)[]; option?: string; max: number | null; usage: string }

type Valeurs = Readonly<Record<string, unknown>>;

const DROP = 'raf drop <id> --reason "pourquoi"';
const ON_OFF = (c: string): Forme[] => [{ max: 2, usage: `raf ${c} <id> on|off` }];
const PORTE = (c: string): Forme[] => [{ mots: ['enable'], max: 1, usage: `raf ${c} enable` }, { max: null, usage: `raf ${c} <lot> "verdict"` }];
const SOUS = (c: string, max: Record<string, [number | null, string]>): Forme[] =>
  Object.entries(max).map(([mot, [n, suite]]) => ({ mots: [mot], max: n, usage: `${c} ${mot}${suite && ` ${suite}`}` }));
const DEMANDE = 'raf demande <D-n> [precision "texte" | etat ouverte|livrée|vérifiée|abandonnée ["preuve ou raison"] | lot <id>]';

/**
 * Toute commande que `run` dispatche a sa ligne ici : test/arguments-raf.test.ts parcourt la table des commandes et rougit pour une commande neuve sans
 * ligne. Une sous-commande absente (`lead xyz`) n'est pas jugée ici : la commande la refuse avec son usage.
 */
export const ARGUMENTS: Readonly<Record<string, readonly Forme[]>> = {
  init: [{ max: 0, usage: 'raf init [--project nom] [--prefix L] [--no-hook]' }],
  add: [{ max: null, usage: 'raf add "titre"' }],
  start: [{ max: 1, usage: 'raf start <id>' }],
  done: [{ max: 1, usage: 'raf done <id> [--force]' }],
  drop: [{ max: 1, usage: DROP }],
  archive: [{ max: 0, usage: 'raf archive [--before date] [--dry-run]' }],
  status: [{ max: null, usage: 'raf status <id> <état> ["message"]' }],
  todo: [{ max: 1, usage: 'raf todo <id> [--reason texte]' }],
  note: [{ max: null, usage: 'raf note <id> "texte"' }],
  title: [{ max: null, usage: 'raf title <id> "nouveau titre"' }],
  uses: [{ max: null, usage: 'raf uses <lot> [<ressource>…]' }],
  plan: [
    { option: 'propose', max: 0, usage: 'raf plan --propose [--per-day n] [--from AAAA-MM-JJ] [--apply]' },
    { option: 'clear', max: 1, usage: 'raf plan <lot> --clear' },
    { max: 2, usage: 'raf plan <lot> AAAA-MM-JJ..AAAA-MM-JJ' },
  ],
  import: [{ max: 0, usage: 'raf import --from-config | --to-config' }],
  move: [{ max: 1, usage: 'raf move <id> --before <id> | raf move <id> --after <id>' }],
  public: [{ option: 'clear', max: 1, usage: 'raf public <id> --clear' }, { max: null, usage: 'raf public <id> "titre public"' }],
  apres: [{ option: 'clear', max: 1, usage: 'raf apres <id> --clear' }, { max: 2, usage: 'raf apres <id> <lot|AAAA-MM-JJ>' }],
  screen: [{ max: 2, usage: 'raf screen <id> page|component|journey|none' }],
  estimate: [{ max: 2, usage: 'raf estimate <id> <jours>' }],
  visible: ON_OFF('visible'),
  maquette: ON_OFF('maquette'),
  config: [{ mots: ['set'], max: 3, usage: 'cadence config set <clé> <valeur> --all [--dry-run] [--depth n]' }, { max: 1, usage: 'raf config <lot> [--off]' }],
  spec: [
    ...SOUS('cadence spec', { check: [2, '<fiche.yaml>'], qa: [2, '<fiche.yaml>'], green: [2, '<lot>'], reseal: [null, '<lot> <test>… --reason "pourquoi"'] }),
    ...ON_OFF('spec'),
  ],
  ux: PORTE('ux'),
  review: PORTE('review'),
  commits: [{ max: 1, usage: 'raf commits <lot> [--revue]' }],
  relecture: [{ max: 1, usage: 'cadence relecture <lot> --brief <fichier> [--rapport <fichier>] [--passe n]' }],
  show: [{ max: 1, usage: 'raf show <id> [--notes]' }],
  list: [{ max: 0, usage: 'raf list [--status todo|doing|done|dropped] [--json]' }],
  export: [{ max: 0, usage: 'raf export [--json]' }],
  events: [{ max: 0, usage: 'raf events [--since AAAA-MM-JJ] [--json]' }],
  now: [{ max: 0, usage: 'raf now' }],
  ignore: [{ max: 1, usage: 'raf ignore <sha> | "<sujet exact>" [--reason texte]' }],
  'docs-ok': [{ max: 1, usage: 'raf docs-ok <lot> --reason texte' }],
  docs: SOUS('cadence docs', { confirm: [2, '<doc> --reason "<vérifié contre quoi>"'] }),
  check: [{ max: 0, usage: 'raf check [--since date] [--idle 7]' }],
  gantt: [{ max: 0, usage: 'raf gantt [-o .cadence/gantt.html]' }],
  // git passe au pre-push le nom et l'adresse du distant, à reference-transaction l'étape de la transaction.
  hook: SOUS('raf hook', { install: [1, ''], 'pre-commit': [1, ''], 'post-commit': [1, ''], 'pre-push': [3, '<distant> <adresse>'], 'reference-transaction': [2, '<étape>'] }),
  session: [
    ...SOUS('cadence session', { start: [1, '[--since …] [--idle 2]'], close: [1, '[--since …]'], context: [1, '[--session id]'] }),
    { mots: ['next'], option: 'clear', max: 1, usage: 'cadence session next --clear' },
    { mots: ['next'], max: null, usage: 'cadence session next "ligne" …' },
  ],
  deliver: [
    { option: 'marquer', max: 0, usage: 'cadence deliver --marquer <lots>' },
    { option: 'articles', max: 0, usage: 'cadence deliver --articles <lots>' },
    { option: 'constat', max: 1, usage: 'cadence deliver --constat [sha] [--block nom] [--dry-run]' },
    // Les mots vont au script du projet ; sans deliver.script, deliver les refuse en les nommant.
    { max: null, usage: 'cadence deliver [-- arguments du script du projet]' },
  ],
  verify: [{ max: 0, usage: 'cadence verify [--retry s] [--sha rév] | cadence verify --gate --sha rév [--tests a,b]' }],
  eval: [{ max: 1, usage: 'cadence eval <lot> [--dry-run]' }],
  skills: SOUS('cadence skills', { install: [1, '[--dir .claude] [--force]'] }),
  local: SOUS('cadence local', { start: [2, '<lot> [--ttl minutes]'], done: [2, '<lot>'], abort: [2, '<lot>'] }),
  news: SOUS('cadence news', { new: [null, '<lot…> [--title t]'], list: [1, ''], check: [1, ''], stamp: [1, ''], build: [1, '[-o dossier]'] }),
  lead: SOUS('cadence lead', {
    tour: [2, '[dossier] [--idle 3] [--depth n] [--json [--panneau] | --court [--lu n]]'], jour: [2, '[dossier] [--json]'], plafond: [2, '[<n> | aucun]'],
    priority: [3, '<projet> --before|--after <projet> [dossier] [--depth n]'], hold: [2, '<étiquette> [--ttl minutes] [--projet <dossier>]'], release: [2, '<étiquette>'],
  }),
  suivant: [{ max: 1, usage: 'cadence suivant [--tous [--project nom]] [dossier] [--depth n] [--json]' }],
  projets: [{ max: 1, usage: 'cadence projets [dossier] [--depth n] [--json]' }],
  moteur: SOUS('cadence moteur', {
    passe: [2, '[dossier] [--depth n]'], bilan: [1, '[--jour AAAA-MM-JJ] [--json]'], oublier: [2, '<projet:lot>'], lu: [2, '<projet:lot|tout>'],
    reprise: [2, '<run> [--json]'], revoir: [6, '<dépôt> <lot> <branche> <sha> <fichier>'],
  }),
  inquisition: SOUS('cadence inquisition', {
    faits: [2, '[dossier] [--since date] [--depth n] [--json]'], juger: [2, '[dossier] [--since date] [--depth n]'], guet: [2, '[dossier] [--depth n]'],
    registre: [2, '[dossier] [--json]'], expier: [3, '<I-n> [dossier]'],
  }),
  corrections: [{ max: 1, usage: 'cadence corrections [dossier] [--since date] [--until date] [--json]' }],
  perf: [{ max: 1, usage: 'cadence perf [dossier] [--since date] [--json]' }],
  inspect: [{ max: 1, usage: 'cadence inspect [dossier] [--jour AAAA-MM-JJ] [--json]' }],
  cost: [{ max: 1, usage: 'cadence cost <déroulé.json|yaml> [--config cadence.yaml] [--json]' }],
  ref: SOUS('cadence ref', {
    add: [2, '<document.pdf> [--sections 3-5,9] [--slug nom]'], analyse: [2, '<document.pdf> [--sections 3-5,9] [--slug nom]'],
    measure: [4, '<slug> <page> <page | x,y | x,y,l,h>'], check: [2, '<inventaire.json | lecture.json>'], coverage: [2, '<inventaire.json>'],
    diff: [3, '<lecture-a.json> <lecture-b.json>'], eval: [3, '<attendu.json | dossier> <lecture.json | dossier> [--json]'], corpus: [2, '<dossier> [--sans-rendu]'],
  }),
  release: [{ mots: ['stable'], max: 2, usage: 'cadence release stable <x.y.z> [--reason "<correctif bloquant>"]' }, { max: 1, usage: 'cadence release patch|minor|major' }],
  migrate: [{ max: 0, usage: 'cadence migrate [--dry-run] [--strict]' }],
  'claude-hook': [{ max: 1, usage: 'cadence claude-hook <nom du hook>' }],
  attente: [{ mots: ['appliquer'], max: 1, usage: 'raf attente [appliquer]' }, { max: 0, usage: 'raf attente [appliquer]' }],
  demande: [
    { mots: ['new'], max: null, usage: 'raf demande new "texte"' },
    { mots: [null, 'precision'], max: null, usage: DEMANDE },
    { mots: [null, 'précision'], max: null, usage: DEMANDE },
    { mots: [null, 'etat'], max: null, usage: DEMANDE },
    { mots: [null, 'état'], max: null, usage: DEMANDE },
    { mots: [null, 'lot'], max: 3, usage: DEMANDE },
    { max: 1, usage: DEMANDE },
  ],
};

const convient = (f: Forme, rest: readonly string[], values: Valeurs): boolean =>
  (f.mots ?? []).every((m, i) => (m === null ? rest[i] !== undefined : rest[i] === m)) && (f.option === undefined || (values[f.option] !== undefined && values[f.option] !== false));

const nommes = (mots: readonly string[]): string => `${mots.length > 1 ? 'arguments' : 'argument'} en trop ${mots.map((m) => `« ${m} »`).join(', ')}`;

/** La raison tapée sans --reason : un seul mot en trop, qui contient une espace (aucun identifiant n'en contient) ; sinon null, elle reste à écrire. */
const raisonOubliee = (trop: readonly string[]): string | null => (trop.length === 1 && /\s/.test(trop[0]!.trim()) ? trop[0]!.trim() : null);

/** Une option et sa valeur, à coller dans un shell ; `--opt='- x'` quand la valeur commence par un tiret, que raf prendrait sinon pour une option. */
export const optionEcrite = (nom: string, valeur: string): string => `--${nom}${valeur.startsWith('-') ? '=' : ' '}${shellQuote(valeur)}`;

/** `raf drop` sans raison écrite, ou avec un mot en trop : le refus et la commande à coller, qui reprend la raison tapée et le plan visé. */
function refusDrop(rest: readonly string[], values: Valeurs): string | null {
  const id = rest[0]?.trim() ?? '', trop = rest.slice(1);
  const raison = typeof values.reason === 'string' ? values.reason.trim() : '';
  const fautes: string[] = [];
  if (!id) fautes.push('lot absent');
  if (trop.length) fautes.push(nommes(trop));
  if (!raison) fautes.push(values.reason === undefined ? 'raison absente' : 'raison vide');
  if (!fautes.length) return null;
  const tapee = raison || raisonOubliee(trop);
  const plan = (['file', 'config'] as const).flatMap((o) => (typeof values[o] === 'string' ? [optionEcrite(o, values[o])] : []));
  const commande = ['raf drop', id ? shellQuote(id) : '<id>', tapee ? optionEcrite('reason', tapee) : '--reason "pourquoi"', ...plan].join(' ');
  return `raf drop : ${fautes.join(', ')} ; un seul lot par commande, sa raison derrière --reason — usage : ${commande}`;
}

/** Le refus d'un appel dont des mots ne seraient lus par personne (ou d'un abandon sans raison), ou null quand tout ce qui est tapé est lu. */
export function refusArguments(command: string, rest: readonly string[], values: Valeurs): string | null {
  if (command === 'drop') return refusDrop(rest, values);
  const forme = Object.hasOwn(ARGUMENTS, command) ? ARGUMENTS[command]!.find((f) => convient(f, rest, values)) : undefined;
  if (!forme || forme.max === null || rest.length <= forme.max) return null;
  const nom = [forme.usage.split(' ')[0], command, ...(forme.mots ?? []).slice(0, 1).filter((m) => m !== null)].join(' ');
  return `${nom} : ${nommes(rest.slice(forme.max))} — usage : ${forme.usage}`;
}
