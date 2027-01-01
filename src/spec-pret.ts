// L1327, critères 4 et 5 : `cadence spec pret <fiche>` — la fiche au programme (spec check), les relecteurs du projet, puis une lecture à l'aveugle par une
// session qui n'a que la maquette et la fiche. Zéro question : la spec est prête, et le résultat s'écrit à côté de la fiche avec l'empreinte de ce qui a été lu.
// Des questions : on y répond dans la fiche, puis UNE relecture ; s'il en reste, elles montent à l'humain (`--tranche`).
import { randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  aCommiter, changesDepuis, depuisIci, empreinteSpec, etatPret, lireFiche, lireResultat, piecesSpec, resultatDe, type DefautSpec, type PiecesSpec, type QuestionSpec, type RelectureSpec, type ResultatSpec,
} from '../scripts/spec-prete.mjs';
import type { Io } from './cli/context.js';
import { readSpecConfig, type Relecteur } from './config/spec-keys.js';
import { shellQuote } from './deliver/deliver-tete.js';
import { RafError } from './plan/plan-types.js';
import { RUN_SESSION_VAR } from './proc.js';
import { type AgentDef, claudeConfigDir, enabledPlugins, realClaude, runSession, settingsFiles, type StepSpec } from './session-claude/launch.js';
import { aPartieEcran } from './spec-ecran.js';
import { definitions, relecteursDe } from './spec-relecteurs.js';

const DELAI_MS = 45 * 60_000;
const LECTEUR = 'spec-lecteur';
const GRAVITES = ['bloquant', 'majeur', 'mineur'];
const texteNonVide = { type: 'string', minLength: 1 };
const objet = (properties: Record<string, object>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const SCHEMA_DEFAUTS = objet({
  defauts: { type: 'array', items: objet({ gravite: { enum: GRAVITES }, ou: texteNonVide, constat: texteNonVide, correction: texteNonVide }) },
  nonVerifie: { type: 'array', items: texteNonVide },
});
const SCHEMA_QUESTIONS = objet({ questions: { type: 'array', items: objet({ cible: texteNonVide, question: texteNonVide }) } });

type Obj = Record<string, unknown>;
const texte = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
/** La liste `cle` d'une sortie de session, si elle a exactement la forme demandée ; sinon null : une sortie illisible n'est jamais une liste vide. */
function listeDe<T>(sortie: unknown, cle: string, juste: (x: Obj) => boolean): T[] | null {
  const l = (sortie as Obj | null | undefined)?.[cle];
  return Array.isArray(l) && l.every((x) => typeof x === 'object' && x !== null && juste(x as Obj)) ? (l as T[]) : null;
}

/** Le lecteur à l'aveugle : défini ici et non dans agents/, car il ne sert qu'à cette commande et ne doit rien recevoir d'autre. */
const LECTEUR_DEF: AgentDef = {
  description: 'Lit une spec d\'écran sans aucun contexte et rend les questions qu\'il faudrait poser avant de la coder.',
  tools: ['Read', 'StructuredOutput'],
  omitClaudeMd: true,
  prompt: `Tu vas coder un écran à partir d'une spec, et de rien d'autre : la fiche et la maquette du dossier courant. Tu ne connais ni le projet, ni son code, ni les
personnes qui ont écrit la spec. Tu ne codes pas : tu listes les questions que tu devrais poser avant de coder.

Lis la fiche en entier, puis la maquette et chacune de ses captures. Parcours ensuite, un par un, chaque champ, chaque règle, chaque état, chaque geste et chaque
donnée, et demande-toi : « puis-je l'écrire sans choisir à la place de l'auteur ? »

Une question, c'est :
- une valeur, une source, une unité, un format ou un message absents ;
- deux passages qui se contredisent, dans la fiche ou entre la fiche et la maquette ;
- un cas que la spec laisse ouvert : absence, panne, donnée périmée ou partielle, changement de jour, limite, ordre, geste au clavier ou au toucher ;
- un mot que deux personnes liraient autrement.

Ne pose pas de question sur un choix technique qui ne change rien à ce que l'utilisateur voit ou peut faire (nom de fichier, bibliothèque), ni sur ce que la fiche
met hors périmètre. N'invente pas de question pour en rendre une : une spec complète rend une liste vide.

Rends \`questions\` : pour chacune, \`cible\` (l'id du champ ou de la règle, ou la clé de la fiche) et \`question\` (une phrase, qui dit ce qui manque).`,
};

interface Passe { repo: string; fiche: string; io: Io; home: string; pieces: PiecesSpec; doc: Obj; tranche?: string }
type Sortie = { structured: unknown } | { echec: string };

async function session(p: Passe, s: Pick<StepSpec, 'kind' | 'brief' | 'schema' | 'agent' | 'cwd' | 'label' | 'permissionMode' | 'disablePlugins'>, def: AgentDef): Promise<Sortie> {
  const r = await runSession({ ...s, sessionId: randomUUID(), model: 'opus', effort: 'high', addDirs: [], timeoutMs: DELAI_MS },
    { claude: realClaude(p.io.env.CADENCE_CLAUDE_BIN || 'claude', p.io.env), agents: { [s.agent!]: def } });
  if (r.kind === 'quota') return { echec: `quota atteint : ${r.message}` };
  return r.kind === 'failed' ? { echec: r.cause } : { structured: r.result.structured };
}

const listeFichiers = (fichiers: string[]): string => fichiers.map((f) => `- ${f}`).join('\n');
function briefRelecteur(p: Passe, r: Relecteur): string {
  const role = r.role === 'ux'
    ? 'mockup mode. Relis la maquette et la fiche de cet écran avant tout code : ergonomie, accessibilité, accord entre la maquette et la fiche, état par état.'
    : 'Relis cette spec en expert du métier, avant tout code : règles de gestion, sources et unités des données, valeurs limites, cas que le métier connaît et que la '
      + 'fiche oublie, mots du métier employés à tort.';
  return `${role}

Les fichiers de la spec, relatifs à ce dépôt :
${listeFichiers(p.pieces.fichiers)}

Tu relis, tu ne modifies aucun fichier du dépôt. Rends chaque défaut avec \`gravite\` (bloquant : l'écran serait faux ou inutilisable ; majeur : à corriger avant de coder ;
mineur : amélioration), \`ou\` (l'id du champ ou de la règle, ou l'état de la maquette), \`constat\` et \`correction\` ; aucun défaut : une liste vide. \`nonVerifie\` : ce que tu
n'as pas pu vérifier, et pourquoi.
`;
}

const nomDe = (r: Pick<Relecteur, 'role' | 'type' | 'nom'>): string => `${r.role === 'ux' ? 'ux' : 'métier'}, ${r.type} ${r.nom}`;
const arrete = (d: DefautSpec): boolean => d.gravite !== 'mineur';

/** Les relectures, en même temps ; une seule qui échoue ou rend une sortie illisible fait échouer la passe. */
async function relectures(p: Passe, defs: Map<Relecteur, AgentDef>): Promise<RelectureSpec[] | { echec: string }> {
  const rendus = await Promise.all([...defs].map(async ([r, def]): Promise<RelectureSpec | { echec: string }> => {
    // les plugins restent : l'agent ux-reviewer regarde la maquette avec le navigateur que l'un d'eux fournit
    const s = await session(p, { kind: 'maquette', brief: briefRelecteur(p, r), schema: SCHEMA_DEFAUTS, agent: r.nom, cwd: p.repo, label: `spec-${r.role}`, permissionMode: 'auto' }, def);
    if ('echec' in s) return { echec: `relecture ${nomDe(r)} : ${s.echec}` };
    const defauts = listeDe<DefautSpec>(s.structured, 'defauts', (d) => GRAVITES.includes(d.gravite as string) && texte(d.ou) && texte(d.constat) && texte(d.correction));
    const nonVerifie = (s.structured as Obj | null)?.nonVerifie;
    if (!defauts || !Array.isArray(nonVerifie) || !nonVerifie.every(texte)) return { echec: `relecture ${nomDe(r)} : sortie illisible (defauts et nonVerifie attendus)` };
    return { role: r.role, type: r.type, nom: r.nom, defauts, nonVerifie };
  }));
  const echecs = rendus.flatMap((r) => ('echec' in r ? [r.echec] : []));
  return echecs.length ? { echec: echecs.join(' ; ') } : (rendus as RelectureSpec[]);
}

/** La lecture à l'aveugle : une session neuve dans un dossier temporaire qui ne contient que les fichiers de la spec, sans CLAUDE.md ni plugin. */
async function lectureAveugle(p: Passe): Promise<QuestionSpec[] | { echec: string }> {
  const seul = realpathSync(mkdtempSync(join(tmpdir(), 'cadence-spec-')));
  try {
    for (const f of p.pieces.fichiers) { mkdirSync(dirname(join(seul, f)), { recursive: true }); cpSync(join(p.repo, f), join(seul, f), { dereference: true }); }
    const s = await session(p, {
      kind: 'fiche', schema: SCHEMA_QUESTIONS, agent: LECTEUR, cwd: seul, label: 'spec-lecture', permissionMode: 'default', disablePlugins: enabledPlugins(settingsFiles(p.home, seul)),
      brief: `La spec à lire, dans le dossier courant (rien d'autre n'est à lire) :\n${listeFichiers(p.pieces.fichiers)}\n\nQuelles questions poserais-tu avant de la coder ?\n`,
    }, LECTEUR_DEF);
    if ('echec' in s) return s;
    return listeDe<QuestionSpec>(s.structured, 'questions', (q) => texte(q.cible) && texte(q.question)) ?? { echec: 'sortie illisible (liste de questions attendue)' };
  } finally { rmSync(seul, { recursive: true, force: true }); }
}

/** Le résultat tel qu'il est sur le disque, pour ne pas écrire par-dessus une autre passe. */
const brut = (p: Passe): string | null => { const f = join(p.repo, resultatDe(p.fiche)); return existsSync(f) ? readFileSync(f, 'utf8') : null; };
/** Écrit le résultat si la spec et le résultat sont restés tels que la passe les a lus ; sinon le dit et n'écrit rien. */
function ecrire(p: Passe, empreinte: Record<string, string>, avant: string | null, r: Omit<ResultatSpec, 'version' | 'date' | 'empreinte'>): string | null {
  const changes = changesDepuis(empreinte, empreinteSpec(p.repo, piecesSpec(p.repo, p.fiche).fichiers));
  if (changes.length) { p.io.err(`✗ modifié pendant la passe, rien n'est écrit : ${changes.join(', ')} — ${rejouer(p)}`); return null; }
  if (brut(p) !== avant) { p.io.err(`✗ ${resultatDe(p.fiche)} a changé pendant la passe (une autre l'a écrit), rien n'est écrit — ${rejouer(p)}`); return null; }
  const contenu = `${JSON.stringify({ version: 1, etat: r.etat, date: p.io.now().toISOString(), empreinte, relecteurs: r.relecteurs, avis: r.avis, lecture: r.lecture, ...(r.decision ? { decision: r.decision } : {}) }, null, 2)}\n`;
  writeFileSync(join(p.repo, resultatDe(p.fiche)), contenu);
  return contenu;
}
const commande = (p: Pick<Passe, 'fiche' | 'repo' | 'io'>): string => `cadence spec pret ${shellQuote(depuisIci(p.repo, p.io.cwd, p.fiche))}`;
/** La même passe à rejouer après un échec : la décision de l'humain n'est à redonner que tant que le résultat écrit l'attend. */
function rejouer(p: Pick<Passe, 'fiche' | 'repo' | 'io' | 'tranche'>): string {
  const lu = lireResultat(p.repo, p.fiche), attend = !!lu && 'etat' in lu && lu.etat === 'humain';
  return `rejouer : ${commande(p)}${attend && p.tranche !== undefined ? ` --tranche ${shellQuote(p.tranche)}` : ''}`;
}

function direRelectures(io: Io, rs: RelectureSpec[]): void {
  for (const r of rs) {
    io.out(`relecture ${nomDe(r)} : ${r.defauts.length ? `${r.defauts.length} défaut(s)` : 'aucun défaut'}`);
    for (const d of r.defauts) io.out(`  ${arrete(d) ? '✗' : '⚠'} ${d.gravite} · ${d.ou} : ${d.constat} → ${d.correction}`);
    for (const n of r.nonVerifie) io.out(`  ⚠ non vérifié : ${n}`);
  }
}
const direQuestions = (io: Io, qs: QuestionSpec[]): void => qs.forEach((q) => io.out(`  ✗ ${q.cible} : ${q.question}`));

/** Ce que dit un résultat qui n'est pas « prête » (la suite à donner), à la fin d'une passe comme quand on la redemande sans avoir rien changé. */
function direSuite(p: Passe, r: Pick<ResultatSpec, 'etat' | 'relecteurs' | 'lecture'>): number {
  if (r.etat === 'relecture') {
    direRelectures(p.io, r.relecteurs);
    p.io.out(`pas prête : corriger dans la fiche ou la maquette chaque défaut bloquant ou majeur, puis rejouer : ${commande(p)}`);
    return 1;
  }
  p.io.out(`lecture à l'aveugle ${r.lecture.passes} sur 2 : ${r.lecture.questions.length} question(s)`);
  direQuestions(p.io, r.lecture.questions);
  p.io.out(r.etat === 'questions' ? `pas prête : répondre à chaque question dans la fiche, puis rejouer (une seule relecture) : ${commande(p)}`
    : `pas prête : ces questions restent après deux lectures, l'humain tranche — écrire sa décision dans la fiche, puis : ${commande(p)} --tranche "<sa décision>"`);
  return 1;
}

function direPrete(p: Passe): number {
  const fichiers = [...p.pieces.fichiers, resultatDe(p.fiche)], ecran = p.doc.ecran as Obj | undefined, lot = ecran?.lot ?? (p.doc.sujet as Obj | undefined)?.lot;
  p.io.out(`spec prête : ${p.fiche} (zéro question à la lecture à l'aveugle) ; toute modification de la fiche ou de la maquette l'annule`);
  const reste = aCommiter(p.repo, p.io.cwd, fichiers, `docs(${texte(lot) ? lot : 'spec'}): spec prête, ${dirname(p.fiche).split('/').at(-1)}`);
  if (reste?.ignores.length) p.io.out(`⚠ ignoré par git : ${reste.ignores.join(', ')} — le commiter quand même (-f), sinon cadence run ne verra pas la spec prête`);
  if (reste) p.io.out(`à commiter pour que cadence run la voie : ${reste.commande}`);
  return 0;
}

/** Où en est le cycle : ce qui est déjà acquis, ou le code rendu sans lancer de session. */
type Reprise = { passes: number; relecteurs?: RelectureSpec[]; decision?: string };
/** Des questions restaient après deux lectures : la décision de l'humain, écrite dans la fiche, ouvre un nouveau cycle. */
function apresHumain(p: Passe, r: ResultatSpec, tranche: string | undefined, change: boolean): Reprise | number {
  if (tranche === undefined) return direSuite(p, r);
  if (!tranche.trim()) throw new RafError('--tranche "<décision de l\'humain>" : décision vide');
  if (change) return { passes: 0, decision: tranche.trim() };
  p.io.out('✗ la fiche n\'a pas changé depuis ces questions : écrire la décision dans la fiche avant de rejouer avec --tranche');
  direQuestions(p.io, r.lecture.questions);
  return 1;
}
/** Les mêmes relecteurs, sans égard à l'ordre : spec.relecteurs a pu changer depuis leur passage (L1327). */
const memesRelecteurs = (a: Relecteur[], b: Relecteur[]): boolean => {
  const cles = (rs: Relecteur[]): string => JSON.stringify(rs.map((r) => JSON.stringify([r.role, r.type, r.nom])).sort());
  return cles(a) === cles(b);
};
/** Les experts sont passés, pas la lecture à l'aveugle : leur relecture est gardée, sauf si d'autres relecteurs sont à passer. */
function apresRelue(p: Passe, r: ResultatSpec, attendus: Relecteur[], garde: Pick<Reprise, 'decision'>): Reprise {
  const gardee = memesRelecteurs(r.relecteurs, attendus);
  p.io.out(gardee ? 'relecture des experts déjà passée, rien n\'a changé depuis : reste la lecture à l\'aveugle'
    : 'les relecteurs à passer ont changé depuis la relecture des experts (spec.relecteurs) : elle est refaite');
  return { passes: r.lecture.passes, ...(gardee ? { relecteurs: r.relecteurs } : {}), ...garde };
}
function reprise(p: Passe, tranche: string | undefined, attendus: Relecteur[]): Reprise | number {
  const e = etatPret(p.repo, p.fiche), r = e.resultat, lu = lireResultat(p.repo, p.fiche);
  if (tranche !== undefined && r?.etat !== 'humain') throw new RafError('--tranche ne sert qu\'à une spec dont des questions restent après deux lectures à l\'aveugle ; ici : ' + (e.prete ? 'spec prête' : e.manque));
  if (e.prete) { p.io.out('déjà prête, rien n\'a changé depuis : aucune session lancée'); return direPrete(p); }
  if (lu && 'erreur' in lu) p.io.out(`⚠ ${resultatDe(p.fiche)} ${lu.erreur} : ignoré, la passe repart du début`);
  if (!r) return { passes: 0 };
  const change = changesDepuis(r.empreinte, empreinteSpec(p.repo, p.pieces.fichiers)).length > 0;
  if (r.etat === 'humain') return apresHumain(p, r, tranche, change);
  if (change && r.etat === 'prete') return { passes: 0 };
  const garde = r.decision ? { decision: r.decision } : {};
  if (change) return { passes: r.lecture.passes, ...garde };
  if (r.etat !== 'relue') { p.io.out('rien n\'a changé depuis la dernière passe : aucune session lancée'); return direSuite(p, r); }
  return apresRelue(p, r, attendus, garde);
}

/** Le chemin de la fiche relatif au dépôt ; refusé hors du dépôt, où ni la maquette ni l'empreinte n'auraient de sens. */
function dansLeDepot(repo: string, cwd: string, f: string): string {
  const abs = resolve(cwd, f);
  if (!existsSync(abs)) throw new RafError(`${f} : fichier introuvable`);
  const rel = relative(realpathSync(repo), realpathSync(abs));
  if (rel.startsWith('..') || isAbsolute(rel)) throw new RafError(`${f} : hors du dépôt ${repo}`);
  return rel.split('\\').join('/');
}

const USAGE = 'usage : cadence spec pret <fiche.yaml> [--tranche "<décision de l\'humain>"]';
/** `check` : `cadence spec check` de la fiche (il écrit ses lignes), code 0 quand elle passe. Code 0 : prête ; 1 : pas prête ; 2 : usage ou configuration. */
export async function specPret(rest: string[], o: { io: Io; root: string; configPath: string; tranche?: string; check: () => number }): Promise<number> {
  const { io } = o;
  if (rest.length !== 1) throw new RafError(USAGE);
  if (io.env[RUN_SESSION_VAR]) throw new RafError(`spec pret refusé dans une session de run (${io.env[RUN_SESSION_VAR]}) : c'est le travail du lead, avant le run`);
  const repo = realpathSync(o.root), fiche = dansLeDepot(repo, io.cwd, rest[0]!);
  if (o.check() !== 0) { io.out(`pas prête : corriger ces écarts, puis ${rejouer({ repo, fiche, io, tranche: o.tranche })}`); return 1; }
  const doc = lireFiche(repo, fiche).doc as Obj, pieces = piecesSpec(repo, fiche), ecran = aPartieEcran(doc);
  const p: Passe = { repo, fiche, io, home: claudeConfigDir(io.env), pieces, doc, tranche: o.tranche };
  if (ecran && !pieces.maquettes.length) {
    io.out(`✗ maquette absente : ecran.maquette (${String((doc.ecran as Obj | undefined)?.maquette ?? 'non dit')}) n'est pas un fichier du dépôt`);
    io.out(`pas prête : écrire la maquette, puis ${rejouer(p)}`);
    return 1;
  }
  for (const m of pieces.manquants) io.out(`⚠ ${m} : chargé par la maquette, introuvable dans le dépôt — le lecteur ne le verra pas`);
  const { retenus, dits } = relecteursDe(readSpecConfig(o.configPath).relecteurs, { doc, fichiers: pieces.fichiers }, ecran);
  const defs = definitions(retenus, repo, p.home);
  const depart = reprise(p, o.tranche, [...defs.keys()]);
  return typeof depart === 'number' ? depart : passer(p, depart, defs, dits);
}

/** La relecture des experts, écrite dès qu'elle est rendue ; un code quand elle échoue ou arrête la passe. */
async function faireRelire(p: Passe, defs: Map<Relecteur, AgentDef>, empreinte: Record<string, string>, reste: Pick<ResultatSpec, 'avis' | 'lecture' | 'decision'>): Promise<number | { relues: RelectureSpec[]; avant: string }> {
  const lu = brut(p);
  if (defs.size) p.io.out(`relecture par ${[...defs.keys()].map(nomDe).join(' ; ')}…`);
  const relues = await relectures(p, defs);
  if ('echec' in relues) { p.io.err(`✗ ${relues.echec} — rien n'est écrit, la spec n'est pas prête ; ${rejouer(p)}`); return 1; }
  const arret = relues.some((x) => x.defauts.some(arrete));
  const etape = { etat: arret ? 'relecture' as const : 'relue' as const, relecteurs: relues, ...reste };
  const avant = ecrire(p, empreinte, lu, etape);
  if (avant === null) return 1;
  if (arret) return direSuite(p, etape);
  direRelectures(p.io, relues);
  return { relues, avant };
}

async function passer(p: Passe, depart: Reprise, defs: Map<Relecteur, AgentDef>, dits: string[]): Promise<number> {
  const { io } = p, empreinte = empreinteSpec(p.repo, p.pieces.fichiers), decision = depart.decision ? { decision: depart.decision } : {};
  for (const d of dits) io.out(`⚠ ${d}`);
  const acquis = depart.relecteurs ? { relues: depart.relecteurs, avant: brut(p) } : await faireRelire(p, defs, empreinte, { avis: dits, lecture: { passes: depart.passes, questions: [] }, ...decision });
  if (typeof acquis === 'number') return acquis;
  const { relues, avant } = acquis;
  io.out('lecture à l\'aveugle…');
  const questions = await lectureAveugle(p);
  if ('echec' in questions) { io.err(`✗ lecture à l'aveugle : ${questions.echec} — jamais comptée comme zéro question, la spec n'est pas prête ; ${rejouer(p)}`); return 1; }
  const passes = depart.passes + 1, etat = !questions.length ? 'prete' as const : passes >= 2 ? 'humain' as const : 'questions' as const;
  const fin = { etat, relecteurs: relues, avis: dits, lecture: { passes, questions }, ...decision };
  if (ecrire(p, empreinte, avant, fin) === null) return 1;
  return etat === 'prete' ? direPrete(p) : direSuite(p, fin);
}
