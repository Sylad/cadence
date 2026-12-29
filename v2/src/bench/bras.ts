import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { lireDemande, lireReponses, type Banc } from './banc.js';
import { aiguiller, avecPiecesALire } from '../run/aiguillage.js';
import { COMPACTAGE, doitCompacter, type Suite } from '../run/suite.js';
import { argsClaude, cheminReglages, creerExecuteur, HOOKS, lire as lireSession, type DefBras, type Executeur } from '../session/claude.js';
import { ajouterSession, claudeVide } from '../session/environnement.js';
import { reglagesClaude, type ClaudeBanc } from './environnement.js';
import { avecOption, compterHooks, echecDuTravail, hooksDuBras, reglageFenetre, releveVide } from '../../../scripts/environnement-banc.mjs'; // L1087
import { lireFlux } from '../rapport.js';
import { argsVanilla, defVanilla } from './vanilla.js';
import { argsTemoin, defTemoin, empreinteTemoin, executeurTemoin, supplementBras } from './temoin.js';
import { VARIABLE_BANC } from './notifications.js';
import { arreterProcessusDuRun, lignesArret, MARQUE } from '../processus.js';
import { consignePorts } from './ports.js';
import { recetteDuBras } from './ecran.js'; import { apresLaDemande, essais, tailleDiff, teteDe, type TailleDiff } from '../../scripts/perimetre.mjs'; // L1016, L1090
import { compterAgents, releveAgents, type ReleveAgents } from '../../scripts/agents-lecture.mjs'; // L1125
export { lignesAgentsLecture } from '../../scripts/agents-lecture.mjs';
export { lignesTailleDiff, modelesDesBras, pairesEtapes } from '../../scripts/perimetre.mjs'; // L1090 : le banc et la séquence les lisent ici (budgets de lignes pleins)

export interface Mesure { bras: string; banc: string; debut: string; fin: string; duree_s: number; releve?: Releve; // releve : ce que claude -p a rendu en dernier pour la dernière session (coût et tokens CUMULÉS depuis son début, reprises et /compact compris), repris par l'étape suivante d'un bras « suite »
  tokens: number; cout_usd: number; questions: number; questions_texte: string[]; sessions: string[]; echec: string | null; taille_declaree?: string;
  /** Empreinte de ce que le bras a reçu (brief hors chemins du clone, modèle, réglages, pièces) ; deux bras de même empreinte sont identiques et mesurent le bruit du banc. */
  empreinte_bras?: string;
  /** Version, modèle exact, contexte max et réglages, tels que les sessions du bras les ont dits (../session/environnement.ts) ; L1087 : hooks de cadence appelés. */
  claude?: ClaudeBanc;
  /** L900 : ce que la fin de l'étape dit des processus laissés par le bras (serveurs de dev détachés), arrêtés ; absent quand il n'a rien laissé. */
  /** L1125 : agents lancés, par type et modèle réellement servi. */
  agents?: ReleveAgents;
  processus?: string[]; diff?: TailleDiff | { erreur: string } } export type Releve = { session: string; cout: number; tokens: number }; // diff (L1090) : base..HEAD, lu après l'arrêt des processus du bras, même en échec

const QUESTIONS_MAX = 3;
const SANS_REPONSE = 'Pas de réponse de Sylvain : décide toi-même, note ton hypothèse dans le message de commit, et termine.';

type EntreeBras = { modele: string; brief: string; settings?: string; aiguillage?: boolean; suite?: Suite; vanilla?: boolean; claude_md?: string; temoin?: boolean };
export function chargerBras(racine: string): Record<string, DefBras> {
  const y = parse(readFileSync(join(racine, 'bras.yaml'), 'utf8')) as Record<string, EntreeBras>;
  return Object.fromEntries(Object.entries(y).map(([nom, d]) => [nom, { nom, modele: d.modele, brief: d.brief, ...(d.settings ? { settings: d.settings } : {}),
    ...(d.aiguillage ? { aiguillage: true } : {}), ...(d.suite ? { suite: d.suite } : {}), ...defTemoin(nom, d), ...defVanilla(nom, d), ...essais(nom, d) }])); // L1016, L1090
}

/** La garde d'un bras (CADENCE_CLONE, _PIECES, _BANC_RACINE, _LECTURE_BORNEE et _LECTURE_ZONES) est posée pour CETTE session, jamais héritée de celle qui
 * lance le banc. Sans la couche Vulkan de Mesa device_select, qui ouvre l'affichage (WSLg) au lancement de Chromium, une capture Playwright n'attend plus
 * un affichage qui ne répond pas (docs/mesures/captures-playwright-2026-12-02.md). CADENCE_BANC=1 : un hook de notification de l'utilisateur se tait
 * (L1074, ./notifications.ts). Tous les bras, vanilla compris, et les juges. */
export const environnementNeutre = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^CADENCE_(CLONE|PIECES|BANC_RACINE|LECTURE_BORNEE|LECTURE_ZONES)$/.test(k))),
  KUBECONFIG: '/nonexistent', GH_TOKEN: '', GITHUB_TOKEN: '', GH_CONFIG_DIR: '/nonexistent', SSH_AUTH_SOCK: '', AETHERWX_URL: 'http://127.0.0.1:9',
  NODEVICE_SELECT: '1', [VARIABLE_BANC]: '1' });

export const executeurClaude: Executeur = creerExecuteur();
/** L1087 : au banc, le result du tour du rapport décide de l'échec d'une session (echecDuTravail), jamais le code de sortie de claude -p ; sans result,
 * le diagnostic de lire (arrêt, signal, délai). */
function lire(s: Parameters<typeof lireSession>[0]): ReturnType<typeof lireSession> {
  const x = lireSession(s), { travail, fin } = lireFlux(s.stdout);
  if (!travail || !fin) return x;
  const echec = [x.session ? '' : 'session_id absent', echecDuTravail({ ...travail, session_id: x.session || '?' }, s.stdout)].filter(Boolean).join(', ');
  return { ...x, echec: echec || null };
}

/** Garde minimale d'un bras du banc sans réglages propres (la référence A, cadence run en mode léger) : le hook lecture-obligatoire.mjs --recherche refuse une recherche
 * qui part de « / » ou de ~ (un `find / -name axe.min.js` de A est une fuite certaine, banc rouge). Les deux bras ont ainsi au moins cette garde. */
export const REGLAGES_BANC = join(import.meta.dirname, '..', '..', 'briefs', 'settings-banc.json');
export const reglagesAuBanc = (d: DefBras): DefBras => (d.settings || d.vanilla ? d : { ...d, settings: REGLAGES_BANC }); // le bras vanilla n'a aucun hook
/** Les fichiers que lit un bras (brief, réglages, CLAUDE.md du vanilla ou du témoin) : `pretAPasser` les veut sous v2/briefs, dans l'empreinte. */
export const fichiersBras = (d: DefBras): string[] => [d.brief, d.settings, d.claude_md].filter((f): f is string => !!f);
/** Empreinte des réglages du run, des hooks et des réglages Claude du clone : un changement pendant l'étape est un contournement (R31). */
export const empreinteReglages = (clone: string): string => [cheminReglages(clone), ...readdirSync(HOOKS).sort().map((e) => join(HOOKS, e)),
  ...[clone, homedir()].flatMap((d) => [join(d, '.claude', 'settings.json'), join(d, '.claude', 'settings.local.json')])] // ~/.claude : lu, jamais modifié
  .reduce((h, f) => h.update(`${f}\0${existsSync(f) ? readFileSync(f, 'latin1') : 'absent'}\0`), createHash('sha1')).digest('hex');
/** `garde` : pièces à lire avant d'écrire et racine du banc, données au hook du bras par l'environnement (CADENCE_*), jamais par un fichier ;
 * `zones` : en séquence, les règles de fuites de l'étape (reglesEtape), que le hook applique en plus de celles du banc.
 * Un bras `aiguillage` prend le brief et les réglages choisis par l'aiguillage, mais garde son nom et le modèle déclaré dans bras.yaml. */
export interface Garde { pieces: string[]; racine: string; zones?: { autorises: string[]; certains: string[] } }
/** Le bras tel qu'il est lancé : aiguillage (brief, réglages, pièces), puis garde minimale. Le sceau d'une étape de séquence se prend sur ces réglages-là. */
export function brasLance(b: Banc, d: DefBras, clone: string, garde: Garde): { d: DefBras; garde: Garde } {
  if (d.aiguillage) { const a = aiguiller(lireDemande(b), clone, garde.pieces.map((p) => relative(clone, p))); d = { ...a.bras, nom: d.nom, modele: d.modele, ...(d.suite ? { suite: d.suite } : {}),
    ...(d.agents_lecture ? { agents_lecture: true } : {}) }; garde = { ...garde, pieces: a.pieces.map((p) => join(clone, p)) }; }
  return { d: reglagesAuBanc(d), garde };
}
/** La marque (MARQUE de ../processus.ts) des processus d'un bras dans un clone : unique par banc en cours et par clone, deux bras en parallèle ne se touchent pas. */
export const marqueBras = (nom: string, clone: string): string => `banc-${process.pid}-${nom}-${createHash('sha1').update(clone).digest('hex').slice(0, 10)}`;

/**
 * Lance le bras sur l'étape, puis arrête tout ce que ses sessions ont laissé vivre (L900) : l'enveloppe tue le groupe de la session, mais un serveur de dev
 * (`ng serve`, `vite`) lancé en arrière-plan, par setsid ou nohup sort de ce groupe et survivait au banc, dans un clone effacé. Toutes les sessions du bras
 * portent la marque `marqueBras` ; à la fin de l'étape, chaque processus qui la porte reçoit SIGTERM puis SIGKILL (arreterProcessusDuRun), dit dans `processus`.
 */
export function lancerBras(b: Banc, d: DefBras, clone: string, exec: Executeur, horloge = () => new Date(), garde: Garde = { pieces: [], racine: '' }, reprise?: Releve): Mesure {
  const id = marqueBras(d.nom, clone), base = teteDe(clone); // L1090 : la base du diff, lue avant le bras
  let m: Mesure | undefined;
  try { m = jouerBras({ b, d, clone, exec, horloge, garde, reprise, marque: id }); return m; } finally {
    const lignes = lignesArret(id, arreterProcessusDuRun(id));
    if (m) Object.assign(m, lignes.length ? { processus: lignes } : {}, { diff: tailleDiff(clone, base) }); // L1090 : le diff après l'arrêt, le HEAD que liront les juges
  }
}

type Lancement = { b: Banc; d: DefBras; clone: string; exec: Executeur; horloge: () => Date; garde: Garde; reprise: Releve | undefined; marque: string };
function jouerBras({ b, d, clone, exec, horloge, garde, reprise, marque }: Lancement): Mesure {
  const savoir = apresLaDemande(d, clone), aiguillee = !!d.aiguillage; ({ d, garde } = brasLance(b, d, clone, garde)); // revue L1183 : aiguillé, lu avant brasLance ; L1016 : `connaissances: true` lu avant l'aiguillage, qui rend un autre bras ; L1090 : puis la consigne de `perimetre: true`
  exec = executeurTemoin(d, exec); const question = `${clone}.question.md`; // un bras vanilla ou témoin vérifie son isolation sur le flux de chaque session
  const texte = readFileSync(d.brief, 'utf8').replaceAll('{{DEMANDE}}', () => lireDemande(b) + savoir) // L1016 : les connaissances après la demande, comme cadence run ; par fonction : $' ou $& d'un piège restent tels quels
    .replaceAll('{{BASE}}', b.base).replaceAll('{{TAILLE}}', b.taille === 'retouche' ? 'retouche' : 'fonction') // taille fixée par le gardien ; banc court sans retouche : fonction
    + recetteDuBras(b, clone); // la même recette d'écran pour chaque bras d'une étape visible, dans son empreinte
  // les pièces que le hook exige, nommées ; L902 : les ports de la voie, en parallèle (hors de l'empreinte, comme le clone)
  const brief = avecPiecesALire(texte.replaceAll('{{CLONE}}', clone).replaceAll('{{QUESTION}}', question), garde.pieces) + consignePorts();
  const vanille = [...argsVanilla(d, b, process.env), ...argsTemoin(d, b, clone)]; // isolation, CLAUDE.md (et agents du témoin) ; vide pour un autre bras
  const supplement = supplementBras(d, process.env); // fenêtre du banc (L1087) ; témoin : clés de coût et SANS_MODS en plus ; vide pour le vanilla
  const empreinte_bras = createHash('sha1').update([texte, d.modele, d.settings ? readFileSync(d.settings, 'utf8') : '', ...garde.pieces.map((p) => relative(clone, p)), ...vanille, ...empreinteTemoin(d, supplement)].join('\0')).digest('hex').slice(0, 12);
  const commun = avecOption([...argsClaude(d, clone, undefined, supplement), ...vanille], '--include-hook-events'); // L1087 : chaque hook joué paraît au flux
  const o = { cwd: clone, env: { ...environnementNeutre(process.env), [MARQUE]: marque, ...(d.settings ? { CADENCE_CLONE: clone, CADENCE_PIECES: JSON.stringify(garde.pieces), CADENCE_BANC_RACINE: garde.racine, CADENCE_LECTURE_BORNEE: b.id, ...(garde.zones ? { CADENCE_LECTURE_ZONES: JSON.stringify({ autorises: garde.zones.autorises, certains: garde.zones.certains }) } : {}) } : {}) } }; // au banc, le hook refuse aussi les lectures hors du clone
  const reponse = b.reponses ? lireReponses(b) : SANS_REPONSE;
  const claude: ClaudeBanc = claudeVide({ ...reglagesClaude(o.env, d.settings), ...reglageFenetre(commun) }); claude.hooks = releveVide(aiguillee);
  const agents = releveAgents(d); // L1125
  const ex = (a: string[]) => { // L1087 : les hooks de cadence appelés, session par session ; déclarés lus AVANT la session, qui les fige au démarrage
    const declares = hooksDuBras(a, clone, o.env), s = exec(a, o); ajouterSession(claude, s.stdout); compterHooks(claude.hooks!, declares, s.stdout);
    compterAgents(agents, s.stdout); return s;
  };
  const debut = horloge();
  const suite = d.suite ? reprise?.session : undefined, derniers = new Map<string, Releve>(suite ? [[suite, reprise!]] : []), m = { tokens: 0, cout: 0, questions: 0, textes: [] as string[], sessions: [] as string[], echec: null as string | null };
  const compter = (x: ReturnType<typeof lire>) => { const p = derniers.get(x.session), cumul = !!p && x.cout >= p.cout && x.tokens >= p.tokens; m.tokens += x.tokens - (cumul ? p!.tokens : 0); m.cout += x.cout - (cumul ? p!.cout : 0); if (x.session) derniers.set(x.session, { session: x.session, cout: x.cout, tokens: x.tokens }); return x; }; // seul l'écart au dernier relevé de la même session compte (un relevé plus bas : session repartie de zéro)
  const c = doitCompacter(d.suite, suite) ? compter(lire(ex(['-p', COMPACTAGE, '--resume', suite!, ...commun]))) : undefined; // compactée avant le lot
  let r = compter(lire(ex(['-p', brief, ...(suite ? ['--resume', c?.session || suite] : []), ...commun]))); m.sessions = r.session ? [r.session] : []; m.echec = c?.echec ?? r.echec;
  while (!m.echec && existsSync(question)) {
    if (m.questions >= QUESTIONS_MAX) { rmSync(question); m.echec = `question ouverte après ${QUESTIONS_MAX} réponses`; break; }
    m.textes.push(readFileSync(question, 'utf8')); rmSync(question); m.questions++;
    r = compter(lire(ex(['-p', `Réponse de Sylvain : ${reponse}`, '--resume', r.session, ...commun]))); m.echec = r.echec;
    if (r.session && !m.sessions.includes(r.session)) m.sessions.push(r.session);
  }
  const fin = horloge();
  return { bras: d.nom, banc: b.id, debut: debut.toISOString(), fin: fin.toISOString(), agents,
    duree_s: Math.round((fin.getTime() - debut.getTime()) / 1000), tokens: m.tokens, cout_usd: m.cout, questions: m.questions, questions_texte: m.textes, sessions: m.sessions, echec: m.echec, empreinte_bras, claude, ...(derniers.has(m.sessions.at(-1) ?? '') ? { releve: derniers.get(m.sessions.at(-1)!) } : {}) };
}
