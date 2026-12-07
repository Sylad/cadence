import { existsSync, readFileSync } from 'node:fs';
import { RafError } from '../plan/plan.js';
import { failIfNull, ollamaChat, type OllamaOpts } from './ollama.js';
import type { DecisionConstat } from '../perf/decision-constat.js';

/** Les causes d'une passe de correction, dans l'ordre où le rapport les liste. */
export const CAUSES = ['spec-floue', 'regle-inventee', 'derive-architecture', 'donnees-sql', 'bug-code', 'test-manquant', 'faux-constat'] as const;
export type Cause = (typeof CAUSES)[number];
/** `sans-constat` : passe sans constat de revue à lire (tests rouges juste après l'écriture) : comptée à part, jamais envoyée au modèle. */
type CauseOrNone = Cause | 'sans-constat' | 'non-classe';

const LABELS: Record<CauseOrNone, string> = {
  'spec-floue': 'spec floue ou critère absent',
  'regle-inventee': 'règle de gestion inventée',
  'derive-architecture': "dérive d'architecture",
  'donnees-sql': 'données / SQL',
  'bug-code': 'bug de code',
  'test-manquant': 'test manquant',
  'faux-constat': 'faux constat de revue',
  'sans-constat': 'sans revue (tests rouges)',
  'non-classe': 'non classé',
};

/** Une passe « fix » d'un lot et les constats de la revue qui la précède. */
export interface FixPass {
  /** `<journal>/<projet>--<lot>/<n° du pas>` : clé stable du classement. */
  key: string;
  project: string;
  lot: string;
  visible: boolean;
  findings: string[];
  commits: string[];
  /** Correction de porte d'un journal ancien, sans compte de ses commits (`commits` vide n'y veut pas dire « sans commit »). */
  nonMesure?: true;
}

interface LotRecord {
  project: string;
  lot: string;
  visible: boolean;
  fixes: number;
}

interface Runs {
  lots: LotRecord[];
  passes: FixPass[];
}

export interface Classification {
  cause: Cause;
  /** `ollama:<modèle>` */
  by: string;
  /** Cause posée à la main sur l'échantillon relu : elle prime et mesure l'accord du modèle. */
  manual?: Cause;
}

function readJson(file: string): any {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export const isReview = (kind: string) => kind.startsWith('review') || kind === 'ux';

/** Les quatre compteurs d'une session, rendus ensemble ou pas du tout (R16). */
export interface StepUsage {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

/**
 * Une étape d'un journal, telle que le lecteur partagé la rend (`tokens.counted` : le compte du budget, absent sans
 * jetons lisibles ; `usage` : les quatre compteurs, absents d'un journal ancien qui ne porte que `counted`).
 */
export interface JournalStep {
  n: number;
  kind: string;
  status: string;
  model?: string;
  started?: string;
  ended?: string;
  counted?: number;
  usage?: StepUsage;
  /** La part de `counted` dépensée en revue par une étape qui n'en est pas une (les agents de revue lancés dans une session de cadence run, L820). */
  reviewCounted?: number;
}

/** Une passe de correction et la date de fin de son étape fix (absente sans date lisible). */
export interface JournalPass extends FixPass {
  fixEnded?: string;
  /** Sorte de la revue dont les constats ont déclenché la passe (`review`, `review-small`, `ux`) ; absente d'une passe sans constat à lire. */
  reviewKind?: string;
}

/** Le journal d'un lot, tel que `runsOf` et `cadence perf` le lisent : celui des runs du lot (perf-runs.ts, `wave` vaut `cadence-run`). */
export interface Journal {
  wave: string;
  /** Création du journal (début du premier run du lot ; absent sans date lisible). */
  journalCreated?: string;
  /** Faux quand l'en-tête du journal est illisible (journaux anciens) : `cadence perf` l'écarte (R17). Un journal de cadence run est toujours lisible. */
  journalReadable: boolean;
  /** Décision de chaque constat gardé par les pas de revue du lot ; vide d'un journal ancien. */
  decisions?: DecisionConstat[];
  project: string;
  lot: string;
  visible: boolean;
  /** Petit lot (champ `small` du journal) ; faux pour un journal ancien qui ne le porte pas. */
  small: boolean;
  status: string;
  budget?: number;
  /** Part de `budget` réservée à l'escalade de modèle (`escalationReserve` du journal) ; absente d'un journal antérieur ou d'un lot sans escalade déclarée. */
  escalationReserve?: number;
  /** Verdict du contrôle préalable (`precheckVerdict` du journal) ; absent d'un journal ancien ou d'un lot sans contrôle. */
  precheck?: 'oui' | 'partiel' | 'non';
  /** Le rapport du précheck local était illisible (avertissement du journal) : son étape est `ok` mais le lot est reparti sur Sonnet ; absent sinon. */
  localUnreadable?: true;
  /** Escalade de modèle du lot (`escalation` du journal) ; absente d'un journal ancien ou d'un lot qui n'a pas escaladé. */
  escalation?: { model: string; issue: 'conforme' | 'rendu' | 'non jouée' | 'échec' | null };
  /** Tests rouges dans la suite de la porte mais verts rejoués seuls (`instables` du journal) ; absent d'un journal ancien ou d'un lot sans test instable. */
  instables?: string[];
  steps: JournalStep[];
  /** Une session implement a abouti (sous la borne `until` éventuelle). */
  implemented: boolean;
  passes: JournalPass[];
}

/**
 * Les lots et passes de correction des journaux de lot donnés (ceux des états de `cadence run`, perf-runs.ts). Un lot compte (dénominateur) dès qu'une
 * session d'écriture a abouti (`implemented`) ; chaque passe de correction du lot est une passe à classer.
 */
export function runsOf(journals: Journal[]): Runs {
  const lots: LotRecord[] = [];
  const passes: FixPass[] = [];
  for (const j of journals) {
    if (!j.implemented) continue;
    lots.push({ project: j.project, lot: j.lot, visible: j.visible, fixes: j.passes.length });
    for (const p of j.passes) {
      const pass = { ...p };
      delete pass.fixEnded;
      delete pass.reviewKind;
      passes.push(pass);
    }
  }
  return { lots, passes };
}

interface Tally {
  lots: number;
  atLeast1: number;
  atLeast2: number;
  passes: number;
}

interface Measure {
  total: Tally;
  byProject: Record<string, Tally>;
  byVisibility: { visible: Tally; hidden: Tally };
  byCause: Record<CauseOrNone, number>;
  /** Les causes par visibilité du lot : la référence de l'étape spec est celle des lots visibles, non « tous lots ». */
  byVisibilityCause: { visible: Record<CauseOrNone, number>; hidden: Record<CauseOrNone, number> };
  byProjectCause: Record<string, Record<CauseOrNone, number>>;
  agreement: { reviewed: number; agree: number };
}

const tally = (): Tally => ({ lots: 0, atLeast1: 0, atLeast2: 0, passes: 0 });
const causes = (): Record<CauseOrNone, number> => ({ ...Object.fromEntries([...CAUSES, 'sans-constat', 'non-classe'].map((c) => [c, 0])) } as Record<CauseOrNone, number>);

export function measure(data: Runs, cache: Map<string, Classification>): Measure {
  const m: Measure = {
    total: tally(), byProject: {}, byVisibility: { visible: tally(), hidden: tally() }, byCause: causes(),
    byVisibilityCause: { visible: causes(), hidden: causes() }, byProjectCause: {}, agreement: { reviewed: 0, agree: 0 },
  };
  for (const l of data.lots) {
    const groups = [m.total, (m.byProject[l.project] ??= tally()), l.visible ? m.byVisibility.visible : m.byVisibility.hidden];
    for (const t of groups) {
      t.lots++;
      t.passes += l.fixes;
      if (l.fixes >= 1) t.atLeast1++;
      if (l.fixes >= 2) t.atLeast2++;
    }
  }
  for (const p of data.passes) {
    const c = cache.get(p.key);
    const cause: CauseOrNone = p.findings.length === 0 ? 'sans-constat' : c ? (c.manual ?? c.cause) : 'non-classe';
    m.byCause[cause]++;
    (p.visible ? m.byVisibilityCause.visible : m.byVisibilityCause.hidden)[cause]++;
    (m.byProjectCause[p.project] ??= causes())[cause]++;
    if (c?.manual && cause !== 'sans-constat') {
      m.agreement.reviewed++;
      if (c.manual === c.cause) m.agreement.agree++;
    }
  }
  return m;
}

/** Extrait une cause connue d'une réponse (JSON `{cause}` ou texte libre) ; null sinon. */
export function parseCause(text: string): Cause | null {
  try {
    const c = JSON.parse(text)?.cause;
    if (typeof c === 'string' && (CAUSES as readonly string[]).includes(c)) return c as Cause;
    return null;
  } catch {
    return CAUSES.find((c) => text.includes(c)) ?? null;
  }
}

type Classifier = (pass: FixPass) => Promise<Cause | null>;

const SYSTEM = `Tu classes la CAUSE d'une passe de correction dans un projet logiciel mené par des sessions d'agents : une session a écrit du code, une revue a formulé des constats, une session de correction les a traités. Réponds par UNE cause, celle du constat le plus grave, en cherchant la racine de ce qui a obligé à corriger.
Règle de départ : si le code livré ne fait pas ce que le lot ou le commit annonce, ou fait faux (logique, cas limite, condition trop large, rendu qui ne s'applique pas, accessibilité, état périmé, travail annoncé mais non fait), c'est bug-code.
- bug-code : le code livré est faux ou incomplet par rapport à une intention CLAIRE ;
- spec-floue : UNIQUEMENT si le constat dit que l'énoncé du lot est ambigu, muet, contradictoire ou sans critère mesurable et que la session a dû deviner ; un constat qui compare le code à un énoncé précis n'est PAS spec-floue ;
- regle-inventee : la session a ajouté de son chef une règle de gestion, un seuil, un message ou un comportement que le lot ne demandait pas ;
- derive-architecture : une convention ou une règle écrite du projet (CLAUDE.md, README, documentation, structure, duplication, couche contournée, agent ou brief incohérent) n'est pas suivie ;
- donnees-sql : requête, schéma, migration, format ou contenu de données faux ;
- test-manquant : le code est juste mais un comportement n'est pas couvert, ou un test ne vérifie pas ce que son titre promet ;
- faux-constat : la revue se trompe (le code était correct, constat infondé, hors lot, sans effet réel).`;

/** Classeur sur un modèle local servi par Ollama (/api/chat, température 0, sortie contrainte par un schéma) : hors quota Anthropic. */
export function ollamaClassifier(opts: OllamaOpts): Classifier {
  return async (pass) => {
    const findings = pass.findings.length ? pass.findings.map((f, i) => `${i + 1}. ${f.slice(0, 1500)}`).join('\n') : '(aucun constat lisible)';
    const user = `Lot ${pass.project} ${pass.lot}.\nConstats de la revue :\n${findings}\n\nCommits de la correction :\n${pass.commits.join('\n') || '(aucun)'}`;
    const text = await ollamaChat(opts,
      { type: 'object', properties: { cause: { type: 'string', enum: [...CAUSES] }, raison: { type: 'string' } }, required: ['cause', 'raison'] }, SYSTEM, user);
    return text === null ? null : failIfNull(opts, parseCause(text));
  };
}

/**
 * Classe les passes absentes du cache, une à une ; un échec n'entre pas au cache (une relance le reprend). Rend le
 * nombre d'entrées ajoutées ; `checkpoint.stop` est lu après chaque passe.
 */
export async function classifyAll(
  passes: FixPass[], cache: Map<string, Classification>, classify: Classifier, model: string, progress?: (done: number, total: number) => void,
  checkpoint?: { every: number; save: () => void; stop?: () => boolean },
): Promise<number> {
  const todo = passes.filter((p) => p.findings.length > 0 && !cache.has(p.key));
  let done = 0;
  let added = 0;
  for (const p of todo) {
    const cause = await classify(p);
    if (cause) {
      cache.set(p.key, { cause, by: `ollama:${model}` });
      added++;
    }
    done++;
    // Le premier échec réseau sans rien de classé arrête la boucle avant tout affichage de progression.
    if (checkpoint?.stop?.()) break;
    progress?.(done, todo.length);
    // Sauvegarde périodique : une interruption (Ctrl-C, Ollama tombé) ne perd que les derniers classements.
    if (checkpoint && done % checkpoint.every === 0) checkpoint.save();
  }
  if (checkpoint && done % checkpoint.every !== 0) checkpoint.save();
  return added;
}

/** n clés réparties à intervalle régulier dans l'ordre trié : le même échantillon à chaque lecture. */
export function sampleKeys(keys: string[], n: number): string[] {
  const sorted = [...keys].sort();
  if (sorted.length <= n) return sorted;
  const step = sorted.length / n;
  return Array.from({ length: n }, (_, i) => sorted[Math.floor(i * step)]!);
}

export function readCache(file: string): Map<string, Classification> {
  let raw: unknown = null;
  if (existsSync(file)) {
    // Un fichier illisible lu comme vide serait réécrit par --classify et perdrait les relectures saisies à la main.
    raw = readJson(file);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new RafError(`${file} : JSON illisible (un objet clé → classement est attendu), corrigez ou supprimez le fichier`);
  }
  const known = (c: unknown) => typeof c === 'string' && (CAUSES as readonly string[]).includes(c);
  const entries = Object.entries((raw ?? {}) as Record<string, Classification>);
  // Une cause inconnue (faute de frappe dans une relecture) ferait disparaître la passe des tableaux : on refuse le fichier.
  for (const [key, c] of entries) {
    if (!known(c?.cause)) throw new RafError(`${file} : cause inconnue pour ${key} : ${String(c?.cause)}`);
    if (c.manual !== undefined && !known(c.manual)) throw new RafError(`${file} : relecture inconnue pour ${key} : ${String(c.manual)} (causes : ${CAUSES.join(', ')})`);
  }
  return new Map(entries);
}

export function serializeCache(cache: Map<string, Classification>): string {
  return JSON.stringify(Object.fromEntries([...cache].sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n';
}

/** Les sous-causes d'une passe « bug de code » (R1), dans l'ordre où le rapport les liste. */
export const SOUS_CAUSES = ['cas-limite', 'test-casse', 'contrat-mal-lu', 'appelant-oublie', 'affirmation-fausse', 'test-vide', 'autre'] as const;
export type SousCause = (typeof SOUS_CAUSES)[number];

const SOUS_LABELS: Record<SousCause, string> = {
  'cas-limite': 'cas limite',
  'test-casse': 'test cassé',
  'contrat-mal-lu': 'contrat mal lu',
  'appelant-oublie': 'appelant oublié',
  'affirmation-fausse': 'affirmation fausse',
  'test-vide': 'test vide',
  autre: 'autre',
};

/** Ce que chaque valeur veut dire, une ligne chacune : le prompt du modèle de sous-cause (R10). */
const SOUS_DEFINITIONS: Record<SousCause, string> = {
  'cas-limite': 'un cas limite (entrée vide, absente, en double, d\'un autre type, refusée, forme réelle des données) que le code ne tient pas ou qu\'aucun test ne couvre',
  'test-casse': 'un test existant que le changement casse',
  'contrat-mal-lu': 'un contrat, une fiche ou un énoncé de lot mal lu : le code fait autre chose que ce qui est écrit',
  'appelant-oublie': 'un appelant, un consommateur ou un autre site à changer a été oublié',
  'affirmation-fausse': 'une documentation, un commentaire, un message ou un rapport affirme une chose fausse (chiffre, « jamais », « toujours », ancien comportement)',
  'test-vide': 'un test qui ne peut pas échouer, ou un comportement ajouté sans test',
  autre: 'tout bug de code qui n\'entre dans aucune des valeurs précédentes',
};

/** Les maillons de la chaîne où un mécanisme peut être posé (R2). */
const MAILLONS = ['brief implement', 'auto-vérification avant rendu', 'porte locale', 'fiche'] as const;
type Maillon = (typeof MAILLONS)[number];

/** Le maillon dont relève chaque sous-cause (R2, hypothèse) ; `autre` n'en désigne aucun. */
const MAILLON_DE: Record<SousCause, Maillon | null> = {
  'cas-limite': 'brief implement',
  'test-vide': 'brief implement',
  'affirmation-fausse': 'auto-vérification avant rendu',
  'appelant-oublie': 'auto-vérification avant rendu',
  'test-casse': 'porte locale',
  'contrat-mal-lu': 'fiche',
  autre: null,
};

/** Seuils de désignation du maillon dominant (R2, hypothèse) : passes sous-classées au moins, et part minimale du maillon en tête, en %. */
const MAILLON_MIN_PASSES = 10;
const MAILLON_MIN_PART = 40;

export interface SousClassification {
  sous: SousCause;
  /** `ollama:<modèle>` */
  by: string;
  /** Sous-cause posée à la main : elle prime sur le modèle. */
  manual?: SousCause;
}

type SousClassifier = (pass: FixPass) => Promise<SousCause | null>;

/** Extrait une sous-cause connue d'une réponse (JSON `{sous}`) ; null sinon. */
export function parseSousCause(text: string): SousCause | null {
  try {
    const s = JSON.parse(text)?.sous;
    return typeof s === 'string' && (SOUS_CAUSES as readonly string[]).includes(s) ? (s as SousCause) : null;
  } catch {
    return null;
  }
}

const SOUS_SYSTEM = `Tu sous-classes une passe de correction déjà classée « bug de code » : une session a écrit du code, une revue a formulé des constats, une session de correction les a traités. Réponds par UNE sous-cause, celle du constat le plus grave. Les valeurs :
${SOUS_CAUSES.map((s) => `- ${s} : ${SOUS_DEFINITIONS[s]} ;`).join('\n')}`;

/** Sous-classeur sur un modèle local servi par Ollama (comme `ollamaClassifier` : /api/chat, température 0, sortie contrainte par un schéma à sept valeurs). */
export function ollamaSousClassifier(opts: OllamaOpts): SousClassifier {
  return async (pass) => {
    const findings = pass.findings.map((f, i) => `${i + 1}. ${f.slice(0, 1500)}`).join('\n');
    const user = `Lot ${pass.project} ${pass.lot}.\nConstats de la revue :\n${findings}\n\nCommits de la correction :\n${pass.commits.join('\n') || '(aucun)'}`;
    const text = await ollamaChat(opts,
      { type: 'object', properties: { sous: { type: 'string', enum: [...SOUS_CAUSES] }, raison: { type: 'string' } }, required: ['sous', 'raison'] }, SOUS_SYSTEM, user);
    return text === null ? null : failIfNull(opts, parseSousCause(text));
  };
}

/** La cause retenue d'une passe à constats : la relecture à la main, sinon le modèle ; absente sans classement. */
const retainedCause = (cache: Map<string, Classification>, p: FixPass): Cause | undefined => {
  const c = cache.get(p.key);
  return c ? (c.manual ?? c.cause) : undefined;
};

/** Les passes à sous-classer : à constats, de cause retenue bug-code (R1). */
export const bugCodePasses = (passes: FixPass[], cache: Map<string, Classification>): FixPass[] =>
  passes.filter((p) => p.findings.length > 0 && retainedCause(cache, p) === 'bug-code');

/** Sous-classe les passes bug-code absentes du cache des sous-causes ; un échec n'y entre pas (R3). Rend le nombre d'entrées ajoutées. */
export async function classifySous(
  passes: FixPass[], cache: Map<string, Classification>, sousCache: Map<string, SousClassification>, classify: SousClassifier, model: string,
  progress?: (done: number, total: number) => void, checkpoint?: { every: number; save: () => void },
): Promise<number> {
  const todo = bugCodePasses(passes, cache).filter((p) => !sousCache.has(p.key));
  let done = 0;
  let added = 0;
  for (const p of todo) {
    const sous = await classify(p);
    if (sous) {
      sousCache.set(p.key, { sous, by: `ollama:${model}` });
      added++;
    }
    done++;
    progress?.(done, todo.length);
    if (checkpoint && added > 0 && done % checkpoint.every === 0) checkpoint.save();
  }
  return added;
}

export function readSousCache(file: string): Map<string, SousClassification> {
  let raw: unknown = null;
  if (existsSync(file)) {
    raw = readJson(file);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new RafError(`${file} : JSON illisible (un objet clé → classement est attendu), corrigez ou supprimez le fichier`);
  }
  const known = (s: unknown) => typeof s === 'string' && (SOUS_CAUSES as readonly string[]).includes(s);
  const entries = Object.entries((raw ?? {}) as Record<string, SousClassification>);
  for (const [key, c] of entries) {
    if (!known(c?.sous)) throw new RafError(`${file} : sous-cause inconnue pour ${key} : ${String(c?.sous)}`);
    if (c.manual !== undefined && !known(c.manual)) throw new RafError(`${file} : sous-cause inconnue pour ${key} : ${String(c.manual)}`);
  }
  return new Map(entries);
}

export function serializeSousCache(cache: Map<string, SousClassification>): string {
  return JSON.stringify(Object.fromEntries([...cache].sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n';
}

/** Le maillon dominant et pourquoi (R2) : `nom` null dit « aucun », `raison` dit pourquoi ou sur quoi. */
export interface MaillonDominant {
  nom: Maillon | null;
  raison: string;
}

/** Les passes bug-code d'une fenêtre par sous-cause, avec le maillon dominant (A1 : clé `bugCode`). */
export interface BugCode {
  /** Passes bug-code qui ont une sous-cause. */
  classees: number;
  /** Passes bug-code sans sous-cause (hors cache), comptées à part. */
  sansSousCause: number;
  parSousCause: Record<SousCause, number>;
  maillon: MaillonDominant;
}

/**
 * Désigne le maillon dominant : le plus lourd en passes, si au moins MAILLON_MIN_PASSES sont sous-classées et qu'il
 * pèse MAILLON_MIN_PART % d'elles ; ni égalité en tête ni `autre` ne désignent (R2).
 */
export function dominantMaillon(parSousCause: Record<SousCause, number>): MaillonDominant {
  const total = SOUS_CAUSES.reduce((n, s) => n + parSousCause[s], 0);
  if (total < MAILLON_MIN_PASSES) return { nom: null, raison: `${total} passes sous-classées, il en faut au moins ${MAILLON_MIN_PASSES}` };
  const poids = MAILLONS.map((m) => ({ m, passes: SOUS_CAUSES.filter((s) => MAILLON_DE[s] === m).reduce((n, s) => n + parSousCause[s], 0) }))
    .sort((a, b) => b.passes - a.passes);
  const [first, second] = poids as [(typeof poids)[number], (typeof poids)[number]];
  if (first.passes > 0 && first.passes === second.passes) return { nom: null, raison: `égalité en tête entre ${first.m} et ${second.m} (${first.passes} passes chacun)` };
  if (first.passes * 100 < MAILLON_MIN_PART * total) return { nom: null, raison: `aucun maillon à ${MAILLON_MIN_PART} % des passes sous-classées (le premier : ${first.passes} sur ${total})` };
  return { nom: first.m, raison: `${first.passes} passes sur ${total} sous-classées (${Math.round((100 * first.passes) / total)} %)` };
}

/**
 * Compte les sous-causes des passes bug-code données (R4 : manual prime ; R12 : une entrée du cache hors de ces passes
 * n'est pas lue). Rend null sans passe bug-code (R9).
 */
export function bugCodeOf(passes: FixPass[], sousCache: Map<string, SousClassification>): BugCode | null {
  if (passes.length === 0) return null;
  const parSousCause = Object.fromEntries(SOUS_CAUSES.map((s) => [s, 0])) as Record<SousCause, number>;
  let classees = 0;
  for (const p of passes) {
    const c = sousCache.get(p.key);
    if (!c) continue;
    parSousCause[c.manual ?? c.sous]++;
    classees++;
  }
  return { classees, sansSousCause: passes.length - classees, parSousCause, maillon: dominantMaillon(parSousCause) };
}

/** Les sous-causes dans l'ordre décroissant des passes (à égalité, l'ordre de SOUS_CAUSES), celles sans passe écartées. */
export function sousCausesRanked(b: BugCode): { sous: SousCause; label: string; passes: number }[] {
  return SOUS_CAUSES.map((sous, i) => ({ sous, label: SOUS_LABELS[sous], passes: b.parSousCause[sous], i }))
    .filter((x) => x.passes > 0).sort((a, b2) => b2.passes - a.passes || a.i - b2.i);
}

/** La section « Bug de code par sous-cause » de `cadence corrections` (A1) : sous-cause, passes, part des passes sous-classées, maillon. */
function renderSousCauses(b: BugCode): string[] {
  const out = ['### Bug de code par sous-cause', '', `${b.classees} passes sous-classées sur ${b.classees + b.sansSousCause}${b.sansSousCause > 0 ? ` · sans sous-cause : ${b.sansSousCause} (à classer : cadence corrections --classify)` : ''}.`, ''];
  if (b.classees > 0) out.push('| Sous-cause | Passes | Part | Maillon |', '|---|---|---|---|', ...sousCausesRanked(b).map((r) => `| ${r.label} | ${r.passes} | ${pct(r.passes, b.classees)} | ${MAILLON_DE[r.sous] ?? 'aucun'} |`), '');
  out.push(`Maillon dominant : ${b.maillon.nom ?? `aucun (${b.maillon.raison})`}${b.maillon.nom ? ` — ${b.maillon.raison}` : ''}.`, '');
  return out;
}

const pct = (a: number, b: number) => (b === 0 ? '—' : `${Math.round((100 * a) / b)} %`);
/** Les causes qu'une meilleure spécification évite (critère de réussite de l'étape spec). */
const SPEC_CAUSES: Cause[] = ['spec-floue', 'regle-inventee', 'test-manquant'];
const row = (name: string, t: Tally) => `| ${name} | ${t.lots} | ${t.atLeast1} (${pct(t.atLeast1, t.lots)}) | ${t.atLeast2} (${pct(t.atLeast2, t.lots)}) | ${t.passes} |`;

export function renderReport(m: Measure, bugCode?: BugCode | null): string {
  const all = [...CAUSES, 'sans-constat', 'non-classe'] as CauseOrNone[];
  const used = all.filter((c) => (c !== 'non-classe' && c !== 'sans-constat') || m.byCause[c] > 0);
  const projects = Object.keys(m.byProject).sort();
  const passes = m.total.passes;
  const out: string[] = [];
  out.push(`**${m.total.lots} lots** passés par une session d'écriture, **${passes} passes de correction** : ${pct(m.total.atLeast1, m.total.lots)} des lots ont eu au moins une correction, ${pct(m.total.atLeast2, m.total.lots)} au moins deux.`, '');
  out.push('### Par cause', '', '| Cause | Passes | Part |', '|---|---|---|', ...used.map((c) => `| ${LABELS[c]} | ${m.byCause[c]} | ${pct(m.byCause[c], passes)} |`), '');
  out.push('### Par cause et par projet (passes)', '', `| Projet | ${used.map((c) => LABELS[c]).join(' | ')} | Total |`, `|---|${used.map(() => '---').join('|')}|---|`);
  for (const p of projects) out.push(`| ${p} | ${used.map((c) => m.byProjectCause[p]?.[c] ?? 0).join(' | ')} | ${m.byProject[p]!.passes} |`);
  out.push('', '### Lots avec correction', '', '| Projet | Lots | ≥ 1 correction | ≥ 2 corrections | Passes |', '|---|---|---|---|---|', ...projects.map((p) => row(p, m.byProject[p]!)), row('**Total**', m.total), '');
  out.push('### Lots visibles et non visibles', '', '| Lots | Lots | ≥ 1 correction | ≥ 2 corrections | Passes |', '|---|---|---|---|---|', row('visibles', m.byVisibility.visible), row('non visibles', m.byVisibility.hidden), '');
  out.push('### Par cause et par visibilité (passes)', '', `| Lots | Lots | Passes | ${used.map((c) => LABELS[c]).join(' | ')} | Spec floue, règle inventée ou test manquant |`, `|---|---|---|${used.map(() => '---').join('|')}|---|`);
  for (const [name, t, byC] of [['visibles', m.byVisibility.visible, m.byVisibilityCause.visible], ['non visibles', m.byVisibility.hidden, m.byVisibilityCause.hidden]] as const) {
    const spec = SPEC_CAUSES.reduce((n, c) => n + byC[c], 0);
    out.push(`| ${name} | ${t.lots} | ${t.passes} | ${used.map((c) => byC[c]).join(' | ')} | ${spec} (${pct(spec, t.passes)}) |`);
  }
  out.push('');
  if (m.agreement.reviewed > 0) out.push(`Échantillon relu à la main : ${m.agreement.reviewed} passes, le modèle local est d'accord avec la relecture sur ${m.agreement.agree} (${pct(m.agreement.agree, m.agreement.reviewed)}) ; la cause relue prime dans les tableaux.`, '');
  if (bugCode) out.push(...renderSousCauses(bugCode));
  return out.join('\n');
}
