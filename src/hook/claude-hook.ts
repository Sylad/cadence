import { writeReport } from './bounds.js';
import { KILLED_GESTURE, MAX_GESTURES, refusalGestures } from './geste.js';

/**
 * Le rappel de la commande `attente` : une boucle d'attente sur un processus ne remplace ni la notification de fin ni le journal suivi. Un run se suit par
 * `cadence run --liste`.
 */
const WAIT_REMINDER = "rappel : pas de boucle d'attente sur un processus (while/until + pgrep -f) : lancer la commande en tâche de fond et attendre sa notification de fin, suivre son journal avec Monitor, lire l'état d'un run avec cadence run --liste.";

/** Les mots qui comptent pour une boucle d'attente : l'ouverture (while, until), le do qui la ferme, et pgrep. */
const LOOP_WORDS = /\b(?:while|until|do|pgrep)\b/g;

/**
 * Une boucle d'attente : while ou until suivi, avant le do de la boucle, d'un pgrep à l'option -f (-f, -af, -fl…, même
 * après une option à valeur : -u $USER -f). Détection textuelle en un seul passage : un faux positif ne coûte qu'un
 * rappel de trop.
 */
function hasWaitLoop(command: string): boolean {
  let inHead = false;
  for (const m of command.matchAll(LOOP_WORDS)) {
    if (m[0] === 'while' || m[0] === 'until') inHead = true;
    else if (m[0] === 'do') inHead = false;
    else if (inHead) {
      const args = command.slice(m.index + m[0].length).split(/[;|&()\n]/, 1)[0]!;
      if (args.split(/\s+/).some((w) => /^-[A-Za-z]*f/.test(w))) return true;
    }
  }
  return false;
}

/** Les morceaux d'une commande : un texte entre guillemets, un caractère échappé, un séparateur (&& || ; | |& retour à la ligne) ou du texte courant. */
const SHELL_TOKEN = /"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?|\\[\s\S]|&&|\|\||\|&|[;|\n]|[^"'\\;|&\n]+|&/g;
const SEPARATOR = /^(?:&&|\|\||\|&|[;|\n])$/;

/** Découpe la commande aux séparateurs du shell hors guillemets : le premier mot de chaque segment est la commande jouée. */
export function splitSegments(command: string): string[] {
  const segments = [''];
  for (const [token] of command.matchAll(SHELL_TOKEN)) {
    if (SEPARATOR.test(token)) segments.push('');
    else segments[segments.length - 1] += token;
  }
  return segments;
}

/**
 * Ce qui précède la commande jouée et ne la change pas : affectation NOM=valeur ou `NOM=$(`, ouvreur de groupe ou de
 * sous-shell, `!`, mot-clé (if, then, time…), `env`/`command`/`exec`, `npx` et `npm|pnpm|yarn exec|dlx` avec leurs
 * options.
 */
const COMMAND_PREFIX = /^(?:[A-Za-z_]\w*=\$\(|[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|[^\s"'])*\s+|[({!]+\s*|(?:if|then|elif|else|do|while|until|time|command|exec|sudo|nohup|env|npx|(?:npm|pnpm|yarn)\s+(?:exec|dlx))\s+(?:-[-\w=]*\s+)*)/;

/** Les mots d'un segment après ses préfixes (COMMAND_PREFIX), sans les `)` et `}` fermants collés au dernier mot. */
export function commandWords(segment: string): string[] {
  let rest = segment.trim();
  for (;;) {
    const next = rest.replace(COMMAND_PREFIX, '');
    if (next === rest) break;
    rest = next;
  }
  return rest.split(/\s+/).map((w) => w.replace(/[)}]+$/, ''));
}

/** Un segment cadence/raf : le premier mot est cadence ou raf (avec ou sans chemin). Rend le programme (cadence ou raf) suivi de ses mots, ou null. */
export function cadenceArgs(segment: string): string[] | null {
  const words = commandWords(segment);
  const program = /^(?:\S*\/)?(cadence|raf)$/.exec(words[0]!)?.[1];
  return program ? [program, ...words.slice(1)] : null;
}

/** Les commandes de raf qui écrivent le plan et peuvent refuser (R16). */
const RAF_REFUSING = new Set(['add', 'start', 'done', 'review', 'ux', 'docs-ok']);

/**
 * Vrai pour un segment qui PEUT refuser (R16) : cadence deliver, verify, local, spec reseal|green, raf
 * add|start|done|review|ux|docs-ok. Une commande de lecture (raf show, list, now, cadence lead tour, session start)
 * peut citer un refus dans un titre ou une note : sa sortie n'est pas lue.
 */
function canRefuse([program, sub, ...rest]: string[]): boolean {
  if (program === 'raf') return RAF_REFUSING.has(sub ?? '');
  if (sub === 'spec') return rest[0] === 'reseal' || rest[0] === 'green';
  return sub === 'deliver' || sub === 'verify' || sub === 'local';
}

const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Tout ce que la commande a dit : la sortie (stdout, stderr, ou un texte) de PostToolUse et le texte d'erreur de
 * PostToolUseFailure, lus quel que soit l'événement annoncé.
 */
function outputOf(input: Record<string, unknown>): string {
  const r = input.tool_response;
  const response = typeof r === 'string' ? r
    : r && typeof r === 'object' ? [asText((r as Record<string, unknown>).stdout), asText((r as Record<string, unknown>).stderr)].join('\n') : '';
  return [response, asText(input.error)].join('\n');
}

/**
 * Vrai quand le code de sortie est 137 (R5) : « Exit code 137 » du seul champ `error` (PostToolUseFailure), ou un code
 * numérique de la réponse de l'outil. La sortie (stdout, stderr) n'est jamais lue ici : un titre qui cite « Exit code
 * 137 » n'est pas un code de sortie.
 */
function killed(input: Record<string, unknown>): boolean {
  const response = input.tool_response as Record<string, unknown> | string | undefined;
  const code = typeof response === 'object' && response !== null ? (response.exit_code ?? response.exitCode) : undefined;
  return code === 137 || /Exit code 137(?!\d)/.test(asText(input.error));
}

/**
 * Les gestes d'une commande cadence/raf : ceux des refus de sa sortie quand un segment peut refuser (R16), puis celui
 * du 137 ; rien quand la commande n'a aucun segment cadence/raf.
 */
function returnGestures(data: Record<string, unknown>, command: string): string[] {
  const segments = splitSegments(command).map(cadenceArgs).filter((a): a is string[] => a !== null);
  if (!segments.length) return [];
  const gestures = segments.some(canRefuse) ? refusalGestures(outputOf(data)) : [];
  return killed(data) && gestures.length < MAX_GESTURES ? [...gestures, KILLED_GESTURE] : gestures;
}

/**
 * Les étages `a | b` (ou `a |& b`) de chaque pipeline de la commande (`&&`, `||`, `;`, retour à la ligne les séparent),
 * hors guillemets. Un retour à la ligne ou un `\\` en fin de ligne après le `|` ne coupe pas le pipeline. `ends` reçoit le séparateur qui ferme chacun.
 */
function pipelines(command: string, ends: string[] = []): string[][] {
  const result: string[][] = [['']];
  for (const [token] of command.matchAll(SHELL_TOKEN)) {
    const stages = result[result.length - 1]!;
    if (token === '|' || token === '|&') stages.push('');
    else if (token === '\n' && stages.length > 1 && !stages[stages.length - 1]!.trim()) continue;
    else if (SEPARATOR.test(token)) { result.push(['']); ends.push(token); }
    else stages[stages.length - 1] += token === '\\\n' ? ' ' : token;
  }
  return result;
}

/** Les filtres dont le code de sortie remplace celui de la commande placée avant eux dans un pipe. */
const FILTERS = new Set(['tail', 'head', 'grep', 'egrep', 'fgrep', 'rg']);

/**
 * La commande de test ou de push d'un segment hors cadence/raf, telle qu'écrite : git push, npm|pnpm|yarn test (ou run
 * test), vitest, jest, pytest, tsc ; sinon null.
 */
function testGate(words: string[]): string | null {
  const [first = '', second, third] = words;
  const base = first.replace(/^.*\//, '');
  if (base === 'git') {
    let at = 1;
    while (words[at] === '-C' || words[at] === '-c') at += 2;
    return words[at] === 'push' ? words.slice(0, at + 1).join(' ') : null;
  }
  if (['npm', 'pnpm', 'yarn'].includes(base)) {
    if (second === 'test' || second === 't') return `${base} ${second}`;
    return second === 'run' && /^test(?::|$)/.test(third ?? '') ? `${base} run ${third}` : null;
  }
  return ['vitest', 'jest', 'pytest', 'tsc'].includes(base) ? words.slice(0, 2).join(' ') : null;
}

/** Le nom du filtre d'un étage (sans chemin), ou ''. */
const filterOf = (stage: string): string => commandWords(stage)[0]!.replace(/^.*\//, '');

/** Met à jour l'état de pipefail d'après un étage `set` : `-o pipefail` (ou `-eo pipefail`) l'arme, `+o pipefail` le désarme. */
function pipefailAfter(armed: boolean, stage: string): boolean {
  const words = commandWords(stage);
  if (words[0] !== 'set') return armed;
  let state = armed;
  words.forEach((w, i) => {
    if (/^[-+]\w*o$/.test(w) && words[i + 1] === 'pipefail') state = w[0] === '-';
  });
  return state;
}

/** Met à jour l'état d'errexit d'après un étage `set` : `-e` (ou `-eu`, `-o errexit`) l'arme, `+e` le désarme. */
function errexitAfter(armed: boolean, stage: string): boolean {
  const words = commandWords(stage);
  if (words[0] !== 'set') return armed;
  let state = armed;
  words.forEach((w, i) => {
    if (/^[-+]\w*e/.test(w) || (/^[-+]\w*o$/.test(w) && words[i + 1] === 'errexit')) state = w[0] === '-';
  });
  return state;
}

/** Vrai pour un étage qui demande l'aide (`--help` ou `-h` hors guillemets, avant un éventuel `--`) : il ne joue aucune porte (L1271). */
function asksHelp(stage: string): boolean {
  const bare = [...stage.matchAll(SHELL_TOKEN)].map(([token]) => (/^["']/.test(token) ? '""' : token)).join('');
  const words = commandWords(bare);
  const end = words.indexOf('--');
  return (end < 0 ? words : words.slice(0, end)).some((w) => w === '--help' || w === '-h');
}

/**
 * La première commande de porte, de test, de push ou de livraison (cadence/raf qui peut refuser, ou testGate) des
 * étages placés avant un filtre tail/head/grep, avec son rang, ou null s'il n'y a pas de filtre. Une demande d'aide n'est pas une porte.
 */
function gateBeforeFilter(stages: string[]): { gate: string; rank: number } | null {
  const filterAt = stages.findIndex((stage, i) => i > 0 && FILTERS.has(filterOf(stage)));
  for (const [rank, stage] of (filterAt < 0 ? [] : stages.slice(0, filterAt)).entries()) {
    if (asksHelp(stage)) continue;
    const cadence = cadenceArgs(stage);
    if (cadence && canRefuse(cadence)) return { gate: cadence.slice(0, 3).join(' '), rank };
    const gate = testGate(commandWords(stage));
    if (gate) return { gate, rank };
  }
  return null;
}

/** Un pipe de porte masqué : la porte, les étages qui la suivent dans son pipe, et le rang du pipeline dans la commande. */
interface Masked { gate: string; filters: string[]; at: number }

/**
 * Les portes, tests, push ou livraisons suivis d'un filtre dans le même pipe, quand pipefail n'est pas armé par un
 * `set -o pipefail` joué avant (le mot cité, en commentaire ou dans un `set +o`, n'arme rien) et que la commande ne lit
 * pas PIPESTATUS. Un `)` ou un `}` qui ouvre le pipeline le rattache au groupe ouvert avant.
 */
function maskedGates(command: string): Masked[] {
  if (/PIPESTATUS/.test(command)) return [];
  let armed = false;
  let group: string[] = [];
  const masked: Masked[] = [];
  for (const [at, stages] of pipelines(command).entries()) {
    group = /^\s*[({]/.test(stages[0]!) ? [] : group;
    const before = /^\s*[)}]/.test(stages[0]!) ? group : [];
    for (const stage of stages) armed = pipefailAfter(armed, stage);
    const found = armed ? null : gateBeforeFilter([...before, ...stages]);
    // Une porte restée dans le groupe fermé n'est pas un étage de ce pipe : ses filtres commencent alors au deuxième.
    if (found) masked.push({ gate: found.gate, filters: stages.slice(Math.max(1, found.rank - before.length + 1)), at });
    group.push(...stages);
  }
  return masked;
}

/** Les filtres qui répondent à une question par leur code de sortie (trouvé ou non). */
const SEARCHES = new Set(['grep', 'egrep', 'fgrep', 'rg']);

/** Les mots d'un texte de commande, sans les mots-clés `if`, `elif`, `while`, `until` de tête. */
function afterKeyword(text: string): string[] {
  const words = text.trim().split(/\s+/);
  return ['if', 'elif', 'while', 'until'].includes(words[0]!) ? words.slice(1) : words;
}

/** Vrai pour un texte vide, un commentaire, ou une accolade ou parenthèse fermante seule : le séparateur du pipe est alors le suivant. */
const closesGroup = (text: string | undefined): boolean => text !== undefined && /^\s*(?:[)}]\s*|#.*)?$/.test(text);

/**
 * Vrai quand ce qui suit le pipe (un `;` ou un retour à la ligne entre les deux) en lit le résultat : `then`, `do`, ou `$?` (test, `rc=$?`, `case $?`,
 * `exit $?`). Un echo ou un printf sans substitution l'affiche seulement.
 */
function readsResult(next: string): boolean {
  if (/^\s*(?:then|do)\b/.test(next)) return true;
  const shows = /^\s*(?:echo|printf)\b/.test(next) && !/\$\(|`/.test(next);
  return /\$\{?\?/.test(next) && !shows;
}

/**
 * Le rang du premier pipe qui passe par grep et dont le résultat sert de condition (`&&`, `||` sauf `|| true`, `if`, `while`, `!`, `$?` relu, `set -e`), ou
 * -1 : pipefail la fausserait, un test rouge dont grep trouve « FAIL » deviendrait « rien trouvé ». grep compte à tout étage après le premier : pipefail
 * ferait remonter son code à travers head, tail ou wc. Tout pipe de la commande compte : pipefail vaut pour tous.
 */
function grepAsCondition(command: string): number {
  const ends: string[] = [];
  const all = pipelines(command, ends);
  const text = (i: number) => all[i]?.join('|');
  let errexit = false;
  return all.findIndex((stages, i) => {
    for (const stage of stages) errexit = errexitAfter(errexit, stage);
    if (!stages.slice(1).some((stage) => SEARCHES.has(filterOf(stage)))) return false;
    // Sous set -e, grep en dernier étage arrêtait déjà le script ; derrière un autre filtre, il ne l'arrêtait pas.
    if (errexit && !SEARCHES.has(filterOf(stages[stages.length - 1]!))) return true;
    if (afterKeyword(stages[0]!)[0] === '!') return true;
    let at = i;
    while (ends[at] !== '&&' && ends[at] !== '||' && closesGroup(text(at + 1))) at += 1;
    const next = text(at + 1) ?? '';
    if (ends[at] === '&&') return true;
    if (ends[at] === '||') return !['true', ':'].includes(next.replace(/[)}]/g, '').trim());
    return readsResult(next);
  });
}

/** Des étages tels qu'écrits, sans commentaire ni ce qui ferme un groupe ouvert avant eux : `)` ou `}`, et sa redirection jusqu'au `|` suivant. */
function asWritten(stages: string[]): string {
  const text = stages.map((stage) => stage.trim()).join(' | ');
  // Ce qui est entre guillemets ou échappé ne ferme rien et n'ouvre pas de commentaire.
  const bare = [...text.matchAll(SHELL_TOKEN)].map(([token]) => (/^["'\\]/.test(token) ? '_'.repeat(token.length) : token)).join('');
  const comment = bare.search(/(?<=\s)#/);
  let depth = 0;
  let closing = false;
  return text.slice(0, comment < 0 ? text.length : comment).split('').filter((_, i) => {
    if ('({'.includes(bare[i]!)) depth += 1;
    else if (')}'.includes(bare[i]!)) {
      if (depth) depth -= 1;
      else closing = true;
    }
    if (/^\s*\|/.test(bare.slice(i))) closing = false;
    return !closing;
  }).join('').trim();
}

/**
 * Le refus d'un pipe par grep pris pour condition : pipefail n'est pas le remède, il faut séparer le code de la porte et ses filtres. `condition` est ce
 * pipe : grep y décide s'il est en dernier, sinon c'est le dernier étage. Le remède rejoue les filtres tels qu'écrits et prend la place du pipe, derrière
 * `!`, `&&`, `$(` ou `set -e` compris. Les filtres ont leur sous-shell : dans un `{ …; }`, le hook ne les rattache alors pas à la porte.
 */
function conditionReason({ gate, filters }: Masked, condition: string[]): string {
  const last = condition[condition.length - 1]!;
  const why = SEARCHES.has(filterOf(last))
    ? `le résultat de grep sert de condition après un pipe, et le code de sortie de « ${gate} » est perdu. Non corrigé d'office : pipefail rendrait la condition fausse quand la commande échoue, même si grep trouve.`
    : `un pipe sert de condition et c'est « ${asWritten([last])} », après grep, qui en décide ; le code de sortie de « ${gate} » est perdu. Non corrigé d'office : pipefail y mettrait le code du dernier étage en échec (1 si grep ne trouve rien), et la suite changerait.`;
  const replayed = asWritten(filters.length ? filters : condition.slice(1));
  return `refusé : ${why} Écrire « { sortie=$(mktemp); code_porte=0; <commande> > "$sortie" 2>&1 || code_porte=$?; echo "code $code_porte" >&2; (cat "$sortie" | ${replayed}); } » à la place du pipe de « ${gate} », le reste de la commande inchangé.`;
}

/** Le refus, quand la commande ne peut pas être corrigée : pourquoi, et les trois écritures qui gardent le code de sortie. */
function pipeReason(gate: string, why: string): string {
  return `refusé : « ${gate} » est suivi de | tail/head/grep, et le code de sortie du pipe est celui du filtre : un échec de la commande passe pour un succès. Non corrigé d'office : ${why}. Écrire « set -o pipefail; <commande> | tail », ou lire « \${PIPESTATUS[0]} » juste après le pipe, ou rediriger vers un fichier de $TMPDIR (« > $TMPDIR/sortie.txt 2>&1 ») puis lire le fichier.`;
}

/** Ce qu'un hook répond : un texte à lire, un refus (`deny`), ou une correction (`updatedInput`, l'entrée entière de l'outil). */
interface HookSaid { event: string; text: string; deny?: true; updatedInput?: Record<string, unknown> }

const PIPEFAIL = 'set -o pipefail; ';

/**
 * La réponse du hook `pipe` (L502, corrigée et non plus refusée depuis L1280) : la commande dont le pipe masque le code de sortie repart avec
 * « set -o pipefail; » en tête. Refus seulement quand la correction serait fausse (un grep pris pour condition) ou sans effet : la commande désarme
 * pipefail avant la porte, ou l'outil est Monitor, dont Claude Code ignore la réécriture par un hook au matcher Bash (hooks.md, « Match Monitor commands »).
 */
function pipeAnswer(tool: unknown, input: Record<string, unknown>, command: string): HookSaid | null {
  const masked = maskedGates(command);
  if (!masked.length) return null;
  const event = 'PreToolUse';
  const fixed = PIPEFAIL + command;
  const condition = grepAsCondition(command);
  // Le remède vise le pipe qui sert de condition s'il porte une porte, sinon le premier pipe masqué.
  if (condition >= 0) return { event, text: conditionReason(masked.find((m) => m.at === condition) ?? masked[0]!, pipelines(command)[condition]!), deny: true };
  const { gate } = masked[0]!;
  if (tool === 'Monitor') return { event, text: pipeReason(gate, 'Claude Code ignore la réécriture d\'une commande Monitor'), deny: true };
  if (maskedGates(fixed).length) return { event, text: pipeReason(gate, 'la commande désarme pipefail elle-même. Retirer « set +o pipefail » de la commande'), deny: true };
  return {
    event, updatedInput: { ...input, command: fixed },
    // Ne pas attribuer le code à la porte : avec pipefail il vient du dernier étage en échec, le filtre compris.
    text: `corrigé : pipefail ajouté devant la commande, un échec de « ${gate} » n'est plus masqué par le filtre. Le code de sortie du pipe est celui du dernier étage en échec, qui peut être un autre que « ${gate} » (1 si grep ne trouve rien, 141 si head ferme avant la fin) ; chaque code se lit dans \${PIPESTATUS[@]} juste après le pipe.`,
  };
}

/** La réponse du hook `bornes` après Write, Edit ou MultiEdit : les bornes que le fichier écrit dépasse, sinon null. */
function boundsContext(data: Record<string, unknown> | null): { event: string; text: string } | null {
  const file = (data?.tool_input as { file_path?: unknown } | undefined)?.file_path;
  if (typeof file !== 'string' || !file) return null;
  const text = writeReport(file, typeof data?.cwd === 'string' ? data.cwd : process.cwd());
  return text ? { event: 'PostToolUse', text } : null;
}

/**
 * Le texte que le lead doit lire, ou null : `retour` (geste d'un refus de cadence/raf, ou du code 137), `attente`
 * (rappel contre la boucle d'attente) et `pipe` (correction du pipe qui masque le code de sortie). Toujours null pour un
 * sous-agent (agent_id).
 */
export function claudeHookContext(name: string, input: unknown): HookSaid | null {
  const data = input as Record<string, unknown> | null;
  const command = (data?.tool_input as { command?: unknown } | undefined)?.command;
  // `bornes` : l'écrivain, sous-agent compris, est celui qui doit lire la limite.
  if (name === 'bornes') return boundsContext(data);
  if (!data || data.agent_id || typeof command !== 'string') return null;
  if (name === 'pipe') return pipeAnswer(data.tool_name, data.tool_input as Record<string, unknown>, command);
  if (name === 'attente') return hasWaitLoop(command) ? { event: 'PreToolUse', text: WAIT_REMINDER } : null;
  const gestures = returnGestures(data, command);
  if (!gestures.length) return null;
  return { event: data.hook_event_name === 'PostToolUseFailure' ? 'PostToolUseFailure' : 'PostToolUse', text: ['retour → geste :', ...gestures].join('\n') };
}

/** Le JSON de Claude Code. Une correction se dit aussi à l'utilisateur (`systemMessage`), sans décision de permission : un `allow` passerait outre ses règles. */
function hookJson({ event, text, deny, updatedInput }: HookSaid): Record<string, unknown> {
  if (deny) return { hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: text } };
  if (updatedInput) return { systemMessage: text, hookSpecificOutput: { hookEventName: event, updatedInput, additionalContext: text } };
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

/** L1286 : une garde qui ne lit pas son entrée ou qui plante refuse l'appel (code 2, le message sur stderr) : son silence passerait pour un accord. */
export function gardeEnPanne(name: string, cause: unknown, err: (line: string) => void): number {
  err(`refusé : la garde « cadence claude-hook ${name} » est en panne (${cause instanceof Error ? cause.message : String(cause)}) et ne peut pas juger cet appel. `
    + 'Le relancer une fois ; si le refus revient, le dire à l\'utilisateur : la garde s\'éteint avec le greffon (« claude plugin disable cadence@cadence » dans un terminal), le temps de la réparer.');
  return 2;
}

/**
 * `cadence claude-hook retour|attente|pipe|bornes` : l'entrée standard est le JSON de Claude Code ; la sortie, le JSON
 * additionalContext (pour `pipe` : updatedInput et la ligne qui le dit, ou permissionDecision deny) ou rien. Les rappels sortent toujours en 0, sans rien
 * dire d'une entrée illisible ; `pipe`, qui garde, sort alors en 2 et l'appel est refusé (L1286).
 */
export function claudeHook(name: string | undefined, readInput: () => string, out: (line: string) => void, err: (line: string) => void): number {
  if (name !== 'retour' && name !== 'attente' && name !== 'pipe' && name !== 'bornes') return 0;
  try {
    const said = claudeHookContext(name, JSON.parse(readInput()));
    if (said) out(JSON.stringify(hookJson(said)));
  } catch (e) {
    // Un rappel ne gêne jamais ; une garde en panne ne laisse pas passer.
    if (name === 'pipe') return gardeEnPanne(name, e, err);
  }
  return 0;
}
