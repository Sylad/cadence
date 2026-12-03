// Relevé des appels réels de cadence et de raf dans les journaux des sessions Claude Code (L1032, sous-lot a du nettoyage L1029, §2.3 et §3.2 a).
// Usage : node scripts/appels-reels.mjs [<dossier projects>…] [--json]
// Sans dossier : $CLAUDE_CONFIG_DIR/projects, sinon ~/.claude/projects. Un dossier par compte (perso, pro) : une colonne chacun.
// Lit chaque <dossier>/<projet>/*.jsonl (sous-agents compris), garde les commandes de l'outil Bash, les coupe en segments (&&, ||, ;, |, saut de
// ligne, $( ), et compte chaque segment qui lance cadence ou raf, rapporté à sa commande documentée (scripts/golden-master-cas.mjs). Les textes cités
// ('…', "…") et les corps de heredoc sont retirés avant : un message de commit qui nomme « raf add » n'est pas un appel. Lecture seule.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMANDES_DOCUMENTEES } from './golden-master-cas.mjs';

const DOCUMENTEES = new Set(COMMANDES_DOCUMENTEES);
const LANCEUR = /^(?:\S*\/)?(cadence|raf)(?:\.js)?$/;

/** Le texte de commande sans heredocs ni textes cités : seuls restent les mots que le shell lancerait. */
export function sansTextes(commande) {
  return sansHeredocs(commande)
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

/** Le texte sans le corps de ses heredocs (`<<MOT`, `<<-MOT`, `<<'MOT'`, `<<"MOT"`) : la ligne qui l'ouvre reste, le corps et la ligne MOT partent. */
function sansHeredocs(commande) {
  const gardees = [];
  let fin = null;
  for (const ligne of commande.split('\n')) {
    if (fin !== null) {
      if (ligne.trim() === fin) fin = null;
      continue;
    }
    gardees.push(ligne);
    fin = /<<-?\s*['"]?(\w+)/.exec(ligne)?.[1] ?? null;
  }
  return gardees.join('\n');
}

/** Les mots d'un segment après les affectations (A=b), `env`, `npx`, `node` et `exec` de tête. */
function motsUtiles(segment) {
  const mots = segment.trim().split(/\s+/).filter(Boolean);
  while (mots.length > 0 && (/^\w+=/.test(mots[0]) || ['env', 'npx', 'node', 'exec', 'command', 'time'].includes(mots[0]))) mots.shift();
  return mots;
}

/** La commande documentée qu'un segment lance (« raf add », « cadence lead tour », « cadence --version »), ou null. */
export function commandeDe(segment) {
  const mots = motsUtiles(segment);
  const outil = LANCEUR.exec(mots[0] ?? '')?.[1];
  if (!outil) return null;
  const [cmd, sous] = [mots[1], mots[2]];
  if (!cmd) return outil;
  if (cmd.startsWith('-')) return `${outil} ${cmd}`;
  if (sous && DOCUMENTEES.has(`${outil} ${cmd} ${sous}`)) return `${outil} ${cmd} ${sous}`;
  return `${outil} ${cmd}`;
}

/** Les commandes cadence/raf d'une ligne de commande Bash. */
export function commandesDe(commande) {
  return sansTextes(commande).split(/&&|\|\||[;|\n]|\$\(|`/).map(commandeDe).filter(Boolean);
}

/** Les commandes Bash d'une ligne de journal (assistant, tool_use Bash), avec l'horodatage et la session de la ligne. */
function appelsDeLigne(ligne) {
  let j;
  try {
    j = JSON.parse(ligne);
  } catch {
    return [];
  }
  const contenu = j?.message?.content;
  if (!Array.isArray(contenu)) return [];
  return contenu
    .filter((c) => c?.type === 'tool_use' && c.name === 'Bash' && typeof c.input?.command === 'string')
    .flatMap((c) => commandesDe(c.input.command).map((commande) => ({ commande, date: j.timestamp ?? '', session: j.sessionId ?? '' })));
}

function journaux(dossier) {
  const out = [];
  const parcourir = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) parcourir(p);
      else if (n.endsWith('.jsonl')) out.push(p);
    }
  };
  parcourir(dossier);
  return out;
}

function compter(releve, a, projet) {
  const r = (releve[a.commande] ??= { appels: 0, sessions: new Set(), projets: new Set(), dernier: '' });
  r.appels += 1;
  if (a.session) r.sessions.add(a.session);
  r.projets.add(projet);
  if (a.date > r.dernier) r.dernier = a.date;
}

/** Le relevé d'un dossier `projects` : { commande → { appels, sessions, projets, dernier } }. */
export function releverDossier(dossier) {
  const releve = {};
  for (const f of journaux(dossier)) {
    const projet = basename(resolve(f, '..', ...(f.includes('/subagents/') ? ['..', '..'] : [])));
    for (const ligne of readFileSync(f, 'utf8').split('\n')) for (const a of appelsDeLigne(ligne)) compter(releve, a, projet);
  }
  return Object.fromEntries(Object.entries(releve).map(([c, r]) => [c, { ...r, sessions: r.sessions.size, projets: r.projets.size }]));
}

/** Le relevé en Markdown : une ligne par commande appelée (total, puis une colonne par dossier), puis les commandes documentées jamais appelées. */
export function rendre(releves) {
  const noms = Object.keys(releves);
  const commandes = [...new Set(noms.flatMap((n) => Object.keys(releves[n])))];
  const total = (c) => noms.reduce((s, n) => s + (releves[n][c]?.appels ?? 0), 0);
  commandes.sort((a, b) => total(b) - total(a) || a.localeCompare(b));
  const dernier = (c) => noms.map((n) => releves[n][c]?.dernier ?? '').sort().at(-1).slice(0, 10);
  const lignes = [
    `| Commande | appels | ${noms.map((n) => `\`${n}\``).join(' | ')} | sessions | projets | dernier appel | documentée |`,
    `|---|---|${noms.map(() => '---|').join('')}---|---|---|---|`,
    ...commandes.map((c) => {
      const s = (k) => noms.reduce((x, n) => x + (releves[n][c]?.[k] ?? 0), 0);
      return `| \`${c}\` | ${total(c)} | ${noms.map((n) => releves[n][c]?.appels ?? 0).join(' | ')} | ${s('sessions')} | ${s('projets')} | ${dernier(c)} | ${DOCUMENTEES.has(c) ? 'oui' : 'non'} |`;
    }),
  ];
  const jamais = COMMANDES_DOCUMENTEES.filter((c) => total(c) === 0);
  return `${lignes.join('\n')}\n\nCommandes documentées jamais appelées (${jamais.length}) : ${jamais.map((c) => `\`${c}\``).join(', ') || 'aucune'}\n`;
}

const DEFAUT = () => join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');

export function main(args, io = { out: console.log, err: console.error }) {
  const json = args.includes('--json');
  const inconnue = args.find((a) => a.startsWith('-') && a !== '--json');
  if (inconnue) {
    io.err(`appels-reels : option inconnue : ${inconnue}\nusage : node scripts/appels-reels.mjs [<dossier projects>…] [--json]`);
    return 2;
  }
  const dossiers = args.filter((a) => a !== '--json');
  const lus = dossiers.length > 0 ? dossiers : [DEFAUT()];
  const absent = lus.find((d) => !existsSync(d));
  if (absent) {
    io.err(`appels-reels : ${absent} introuvable (attendu : le dossier projects d'un compte Claude Code)`);
    return 2;
  }
  const releves = Object.fromEntries(lus.map((d) => [d, releverDossier(d)]));
  io.out(json ? JSON.stringify(releves, null, 2) : rendre(releves));
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
