import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { lireDemande, lireReponses, type Banc } from './banc.js';
import { aiguiller, avecPiecesALire } from '../run/aiguillage.js';
import { COMPACTAGE, doitCompacter, type Suite } from '../run/suite.js';
import { argsClaude, cheminReglages, creerExecuteur, HOOKS, lire, type DefBras, type Executeur } from '../session/claude.js';
import { ajouterSession, claudeVide, type ClaudeBras } from '../session/environnement.js';
import { reglagesClaude } from './environnement.js';
import { argsVanilla, defVanilla, executeurIsole } from './vanilla.js';
import { VARIABLE_BANC } from './notifications.js';

export interface Mesure { bras: string; banc: string; debut: string; fin: string; duree_s: number; releve?: Releve; // releve : ce que claude -p a rendu en dernier pour la dernière session (coût et tokens CUMULÉS depuis son début, reprises et /compact compris), repris par l'étape suivante d'un bras « suite »
  tokens: number; cout_usd: number; questions: number; questions_texte: string[]; sessions: string[]; echec: string | null; taille_declaree?: string;
  /** Empreinte de ce que le bras a reçu (brief hors chemins du clone, modèle, réglages, pièces) ; deux bras de même empreinte sont identiques et mesurent le bruit du banc. */
  empreinte_bras?: string;
  /** Version, modèle exact, contexte max et réglages, tels que les sessions du bras les ont dits (../session/environnement.ts). */
  claude?: ClaudeBras } export type Releve = { session: string; cout: number; tokens: number };

const QUESTIONS_MAX = 3;
const SANS_REPONSE = 'Pas de réponse de Sylvain : décide toi-même, note ton hypothèse dans le message de commit, et termine.';

export function chargerBras(racine: string): Record<string, DefBras> {
  const y = parse(readFileSync(join(racine, 'bras.yaml'), 'utf8')) as Record<string, { modele: string; brief: string; settings?: string; aiguillage?: boolean; suite?: Suite; vanilla?: boolean; claude_md?: string }>;
  return Object.fromEntries(Object.entries(y).map(([nom, d]) => [nom, { nom, modele: d.modele, brief: d.brief, ...(d.settings ? { settings: d.settings } : {}), ...(d.aiguillage ? { aiguillage: true } : {}), ...(d.suite ? { suite: d.suite } : {}), ...defVanilla(nom, d) }]));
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

/** Garde minimale d'un bras du banc sans réglages propres (la référence A, cadence run en mode léger) : le hook lecture-obligatoire.mjs --recherche refuse une recherche
 * qui part de « / » ou de ~ (un `find / -name axe.min.js` de A est une fuite certaine, banc rouge). Les deux bras ont ainsi au moins cette garde. */
export const REGLAGES_BANC = join(import.meta.dirname, '..', '..', 'briefs', 'settings-banc.json');
export const reglagesAuBanc = (d: DefBras): DefBras => (d.settings || d.vanilla ? d : { ...d, settings: REGLAGES_BANC }); // le bras vanilla n'a aucun hook
/** Les fichiers que lit un bras (brief, réglages, CLAUDE.md court du vanilla) : `pretAPasser` les veut sous v2/briefs, dans l'empreinte. */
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
  if (d.aiguillage) { const a = aiguiller(lireDemande(b), clone, garde.pieces.map((p) => relative(clone, p))); d = { ...a.bras, nom: d.nom, modele: d.modele, ...(d.suite ? { suite: d.suite } : {}) }; garde = { ...garde, pieces: a.pieces.map((p) => join(clone, p)) }; }
  return { d: reglagesAuBanc(d), garde };
}
export function lancerBras(b: Banc, d: DefBras, clone: string, exec: Executeur, horloge = () => new Date(), garde: Garde = { pieces: [], racine: '' }, reprise?: Releve): Mesure {
  ({ d, garde } = brasLance(b, d, clone, garde));
  exec = executeurIsole(d, exec); // un bras vanilla vérifie son isolation sur le flux de chaque session
  const question = `${clone}.question.md`;
  const texte = readFileSync(d.brief, 'utf8').replaceAll('{{DEMANDE}}', lireDemande(b)).replaceAll('{{BASE}}', b.base).replaceAll('{{TAILLE}}', b.taille === 'retouche' ? 'retouche' : 'fonction'); // taille fixée par le gardien ; banc court sans retouche : fonction
  const brief = avecPiecesALire(texte.replaceAll('{{CLONE}}', clone).replaceAll('{{QUESTION}}', question), garde.pieces); // les pièces que le hook exige, nommées
  const vanille = argsVanilla(d, b, process.env); // isolation et CLAUDE.md court du bras vanilla ; vide pour un autre bras
  const empreinte_bras = createHash('sha1').update([texte, d.modele, d.settings ? readFileSync(d.settings, 'utf8') : '', ...garde.pieces.map((p) => relative(clone, p)), ...vanille].join('\0')).digest('hex').slice(0, 12);
  const commun = [...argsClaude(d, clone), ...vanille];
  const o = { cwd: clone, env: { ...environnementNeutre(process.env), ...(d.settings ? { CADENCE_CLONE: clone, CADENCE_PIECES: JSON.stringify(garde.pieces), CADENCE_BANC_RACINE: garde.racine, CADENCE_LECTURE_BORNEE: b.id, ...(garde.zones ? { CADENCE_LECTURE_ZONES: JSON.stringify({ autorises: garde.zones.autorises, certains: garde.zones.certains }) } : {}) } : {}) } }; // au banc, le hook refuse aussi les lectures hors du clone
  const reponse = b.reponses ? lireReponses(b) : SANS_REPONSE;
  const claude = claudeVide(reglagesClaude(o.env, d.settings)), ex = (a: string[]) => { const s = exec(a, o); ajouterSession(claude, s.stdout); return s; };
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
  return { bras: d.nom, banc: b.id, debut: debut.toISOString(), fin: fin.toISOString(),
    duree_s: Math.round((fin.getTime() - debut.getTime()) / 1000), tokens: m.tokens, cout_usd: m.cout, questions: m.questions, questions_texte: m.textes, sessions: m.sessions, echec: m.echec, empreinte_bras, claude, ...(derniers.has(m.sessions.at(-1) ?? '') ? { releve: derniers.get(m.sessions.at(-1)!) } : {}) };
}
