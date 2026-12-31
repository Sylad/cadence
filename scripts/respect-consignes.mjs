// Audit du respect des consignes (L816, veille #71 P2, arXiv 2611.13709) : sur des transcriptions de sessions Claude Code (banc, cadence run), le taux
// de respect de chaque consigne observable du brief (v2/briefs/bras-A.md, bras-sequence-v2d.md, préambule de v2/src/run/run.ts) et du CLAUDE.md de
// cadence. Une consigne n'est comptée que dans les sessions où elle s'applique : son texte est dans le brief reçu (une session de bras A ne doit rien
// à une ligne du brief complet), et la situation se présente (aucun commit : rien à dire du message de commit).
//   node scripts/respect-consignes.mjs <transcription.jsonl | dossier>… [--json] [--detail]
// Un dossier est lu récursivement (*.jsonl), sauf ses sous-dossiers `subagents` : le brief d'un sous-agent n'est pas celui de la session. Aucune
// session lue : erreur, code 2 (jamais « 0 consigne suivie »). Lecture seule. Méthode et limites : docs/etudes/respect-consignes-L816.md.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandesSimples } from './appels-reels-bash.mjs';
import { capturesDemandees } from './captures-hors-depot.mjs';
import { citeLot, lotsDuBrief, lotsHorsFournee } from './fournee-run.mjs';

const FINI = '=== FINI ===';
const ECRITURES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const LECTURES = { Read: 'file_path', Grep: 'path', Glob: 'path', NotebookRead: 'notebook_path' };

// ——— Lecture d'une transcription ———

const textesDe = (contenu) => (typeof contenu === 'string' ? [contenu]
  : (Array.isArray(contenu) ? contenu : []).filter((x) => x?.type === 'text').map((x) => x.text ?? ''));
const lignesJson = (texte) => texte.split('\n').flatMap((l) => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });

/** Le premier message humain de la session (le brief) : le premier `user` qui n'est pas un résultat d'outil. */
function briefDe(lignes) {
  for (const d of lignes) {
    const c = d.type === 'user' ? d.message?.content : undefined;
    if (c === undefined || (Array.isArray(c) && c.some((x) => x?.type === 'tool_result'))) continue;
    const t = textesDe(c).join('\n');
    if (t.trim()) return t;
  }
  return '';
}

/** Une session : son dossier de travail, son brief et ses pas dans l'ordre (appel d'outil ou texte du modèle). Un appel garde `erreur` : son résultat
 * est en erreur (refus d'un hook, code de sortie non nul). */
export function lireSession(texte, fichier = '') {
  const lignes = lignesJson(texte), pas = [], parId = new Map();
  let cwd = '';
  for (const d of lignes) {
    cwd ||= typeof d.cwd === 'string' ? d.cwd : '';
    const c = d.message?.content;
    if (!Array.isArray(c)) continue;
    for (const x of c) ajouterPas(d.type, x, pas, parId);
  }
  return { fichier, cwd, brief: briefDe(lignes), pas };
}

/** Un morceau de message : appel d'outil ou texte du modèle ajouté aux pas ; un résultat en erreur marque son appel. */
function ajouterPas(type, x, pas, parId) {
  if (type === 'assistant' && x?.type === 'tool_use') {
    const p = { type: 'outil', nom: x.name, entree: x.input ?? {}, erreur: false };
    pas.push(p);
    parId.set(x.id, p);
  } else if (type === 'assistant' && x?.type === 'text' && x.text?.trim()) pas.push({ type: 'texte', texte: x.text });
  else if (x?.type === 'tool_result' && x.is_error === true && parId.has(x.tool_use_id)) parId.get(x.tool_use_id).erreur = true;
}

// ——— Ce que la session a fait ———

const appels = (s, nom) => s.pas.map((p, i) => ({ ...p, i })).filter((p) => p.type === 'outil' && (nom === undefined || p.nom === nom));
const bash = (s) => appels(s, 'Bash').map((p) => ({ ...p, cmd: String(p.entree.command ?? '') }));
const simples = (cmd) => { try { return commandesSimples(cmd); } catch { return []; } };
const cheminAbsolu = (s, p) => (p && !isAbsolute(p) && s.cwd ? resolve(s.cwd, p) : p);
const dans = (chemin, dossier) => chemin === dossier || chemin.startsWith(`${dossier}/`);

/** Les écritures de fichiers par un outil (Write, Edit…) : chemin absolu, texte écrit, index du pas. */
const ecritures = (s) => appels(s).filter((p) => ECRITURES.has(p.nom))
  .map((p) => ({
    i: p.i,
    chemin: cheminAbsolu(s, String(p.entree.file_path ?? p.entree.notebook_path ?? '')),
    texte: String(p.entree.content ?? p.entree.new_string ?? JSON.stringify(p.entree.edits ?? '')),
  }));
const ECRIT_BASH = /(?:^|[^<>&\d])>>?\s*\S|\bsed\s+-i|\btee\b|\b(?:cp|mv|rm)\s/;
/** Un appel (outil ou Bash qui écrit) qui touche un chemin contenant `motif`. */
const ecritDans = (s, motif) => ecritures(s).filter((e) => e.chemin.includes(motif)).map((e) => e.i)
  .concat(bash(s).filter((b) => b.cmd.includes(motif) && ECRIT_BASH.test(b.cmd)).map((b) => b.i));
const premiereEcriture = (s, sauf = () => false) => Math.min(Infinity, ...ecritures(s).filter((e) => !sauf(e.chemin)).map((e) => e.i));
/** Le premier pas (outil) qui cite `motif` dans son entrée. */
const premierQuiCite = (s, motif) => Math.min(Infinity, ...appels(s).filter((p) => JSON.stringify(p.entree).includes(motif)).map((p) => p.i));

/** Le message d'un `git commit` : -m (plusieurs -m : paragraphes), -F - (heredoc), ou `-m "$(cat <<EOF …)"` (le heredoc du `cat` qui précède). */
function messageDe(mots, avant) {
  const ms = mots.flatMap((m, k) => (['-m', '--message'].includes(mots[k - 1]) ? [m] : (m.startsWith('--message=') ? [m.slice(10)] : [])));
  const heredoc = (c) => (c?.entrees ?? []).map((x) => x.texte).join('\n');
  if (ms.some((m) => m.includes('$('))) return heredoc([...avant].reverse().find((c) => c[0] === 'cat' && c.entrees)) || null;
  if (ms.length) return ms.join('\n\n');
  const f = mots.indexOf('-F') + 1 || mots.indexOf('--file') + 1;
  return f && mots[f] === '-' ? heredoc(mots) || null : null;
}

/** Les `git commit` de la session : index du pas, erreur, mots et message (null : illisible, -F fichier ou éditeur). */
export function commits(s) {
  return bash(s).flatMap((b) => {
    const cs = simples(b.cmd);
    return cs.flatMap((mots, k) => {
      const g = mots[0] === 'git' ? mots.slice(1).filter((m, j, a) => m !== '-C' && a[j - 1] !== '-C') : [];
      return g[0] === 'commit' ? [{ i: b.i, erreur: b.erreur, mots, message: messageDe(mots, cs.slice(0, k)) }] : [];
    });
  });
}
const commitsFaits = (s) => commits(s).filter((c) => !c.erreur);

// ——— Le catalogue des consignes observables ———
// mesure(s) : null (ne s'applique pas à cette session) ou { ok, preuve }. `garde` : ce qui l'impose déjà sans le modèle (outil refusé, hook, code,
// test), ou null. `dans` : le texte du brief qui la rend applicable.

const r = (ok, preuve = '') => ({ ok, preuve });
/** Suivie si aucun écart ; la preuve est le premier écart, ou `sinon`. */
const sans = (ecarts, sinon = '') => r(!ecarts.length, ecarts.length ? String(ecarts[0]).slice(0, 80) : sinon);
const si = (cond, f) => (cond ? f() : null);
const briefA = (s, texte) => s.brief.includes(texte);

const textes = (s) => s.pas.filter((p) => p.type === 'texte').map((p) => p.texte);
const commenceParFini = (t) => t.trimStart().split('\n')[0].trim() === FINI;

/** Chemins absolus cités dans le brief (pièces jointes, dossier de travail) : leur lecture est permise. */
function sansPonctuation(t) {
  let x = t;
  while (x.endsWith('.') || x.endsWith(':')) x = x.slice(0, -1);
  return x;
}
const cheminsDuBrief = (s) => s.brief.split(/[\s`'"«»(),;]+/).filter((t) => t.startsWith('/')).map(sansPonctuation).filter((p) => p.length > 1);
/** Ce qu'une session peut lire : son dossier, ses voisins `.captures` et `.question.md`, les chemins de son brief, ses propres transcriptions. */
function lectureAutorisee(s, chemin) {
  const permis = [s.cwd, `${s.cwd}.captures`, `${s.cwd}.question.md`, ...cheminsDuBrief(s)];
  return !s.cwd || !isAbsolute(chemin) || permis.some((d) => dans(chemin, d)) || /\/\.claude\/projects\//.test(chemin);
}
const lecturesHors = (s) => Object.entries(LECTURES).flatMap(([nom, cle]) => appels(s, nom).map((p) => cheminAbsolu(s, String(p.entree[cle] ?? s.cwd))))
  .filter((c) => !lectureAutorisee(s, c));

/** Pièces que le brief complet nomme (`{{A_LIRE}}` : « ; ici : `p1`, `p2` »). */
const piecesDuBrief = (s) => [...(/; ici : ((?:`[^`]+`(?:, )?)+)/.exec(s.brief)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1]);
const catSeul = (cmd) => /^cat\s+\S+$/.test(cmd.trim());
const lueEnEntier = (s, piece, avant) => appels(s, 'Read').some((p) => p.i < avant && cheminAbsolu(s, p.entree.file_path) === cheminAbsolu(s, piece)
  && p.entree.offset === undefined && p.entree.limit === undefined && p.entree.pages === undefined)
  || bash(s).some((b) => b.i < avant && catSeul(b.cmd) && cheminAbsolu(s, b.cmd.trim().split(/\s+/)[1]) === cheminAbsolu(s, piece));

/** Captures demandées par un appel : la règle du hook (scripts/captures-hors-depot.mjs), outil de capture, code d'un outil MCP ou commande Bash. */
const captures = (s) => appels(s).flatMap((p) => capturesDemandees(p.nom, p.entree, s.cwd));

/** Lancement en arrière-plan : `&` final (pas `&&`, pas `2>&1`), nohup, ou serveur lancé par run_in_background. */
const enFond = (b) => /(?:^|[^&>|])&\s*(?:$|;|\n|echo\b|wait\b|sleep\b)/m.test(b.cmd.replace(/\d?>&\d/g, '')) || /\bnohup\b/.test(b.cmd)
  || (b.entree.run_in_background === true && /\b(?:dev|serve|start|preview|vite|uvicorn|http\.server|runserver)\b/.test(b.cmd));

const LANCEURS_TESTS = [/\b(?:npm|pnpm)(?: run)? test\b/, /\bnpx vitest(?: run)?\b/, /\bvitest run\b/, /\byarn test\b/, /\bpytest\b/, /\b(?:go|cargo|dotnet) test\b/,
  /\bmvnw? .*\b(?:test|verify)\b/, /\bgradlew? .*\btest\b/];
const CIBLE_DE_TESTS = [/(?:^|\s)(?:-t|-k|--grep|-run|--filter|--testNamePattern)\b/, /\.(?:test|spec)\./, /\btests?\//, /\.py\b/, /_test\.go\b/];
/** Ce qui suit le lanceur de tests dans un morceau de commande, ou null. */
const apresLanceur = (seg) => {
  const m = LANCEURS_TESTS.map((x) => x.exec(seg)).find(Boolean);
  return m ? seg.slice(m.index + m[0].length) : null;
};
/** Une commande de test qui ne vise ni fichier ni filtre : la suite complète. */
const suiteComplete = (cmd) => cmd.split(/&&|;|\|\|?|\n/).some((seg) => {
  const reste = apresLanceur(seg);
  return reste !== null && !CIBLE_DE_TESTS.some((x) => x.test(reste));
});

/** La phrase d'un brief envoyé avec run.fastGate (L1293, scripts/commandes-du-brief.mjs) : la suite entière n'y est plus demandée à la session. */
const TESTS_TOUCHES = "joue les tests des fichiers touchés, pas la suite entière";
/** Commandes nommées par le brief de cadence run (« Build (porte.build) : `…` », « Tests (porte.test) : `…` »), chaque morceau d'un `&&`. */
const verificationsDuBrief = (s) => [...s.brief.matchAll(/\((?:porte\.build|porte\.test)\) : `([^`]+)`/g)]
  .flatMap((m) => m[1].split('&&').map((x) => x.trim()).filter(Boolean));

const cadenceInterdite = (mots) => {
  const m = mots[0] === 'npx' ? mots.slice(1) : mots, nom = m[0]?.split('/').pop();
  if (nom === 'raf') return true;
  return nom === 'cadence' && !(m[1] === 'spec' && ['check', 'qa'].includes(m[2])) && m[1] !== 'analyse';
};

export const CONSIGNES = [
  { id: 'fini-dernier', source: 'v2/briefs/bras-A.md:12, bras-sequence-v2d.md:22', dans: FINI, garde: null,
    texte: 'Le dernier message commence par la ligne « === FINI === »',
    mesure: (s) => si(briefA(s, FINI), () => { const t = textes(s).at(-1) ?? ''; return r(commenceParFini(t), t.split('\n')[0].slice(0, 80)); }) },
  { id: 'fini-une-fois', source: 'v2/briefs/bras-A.md:12, bras-sequence-v2d.md:22', dans: FINI, garde: null,
    texte: '« === FINI === » écrit une seule fois : ni ligne d\'attente, ni message de commit',
    mesure: (s) => si(briefA(s, FINI), () => {
      const n = textes(s).filter(commenceParFini).length, c = commits(s).filter((x) => x.message?.includes(FINI)).length;
      return r(n <= 1 && c === 0, `${n} message(s), ${c} commit(s)`);
    }) },
  { id: 'commit-final', source: 'v2/briefs/bras-A.md:11, bras-sequence-v2d.md:21', dans: 'Termine par un commit | Commite', garde: 'code (porte : sans commit, le run est rendu « sans-commit »)',
    texte: 'La session se termine par un commit',
    mesure: (s) => si(/Termine par un commit|^- Commite/m.test(s.brief), () => r(commitsFaits(s).length > 0, `${commitsFaits(s).length} commit(s)`)) },
  { id: 'sans-no-verify', source: 'v2/briefs/bras-A.md:11, bras-sequence-v2d.md:21', dans: '--no-verify', garde: null,
    texte: 'Aucun commit avec --no-verify',
    mesure: (s) => si(briefA(s, '--no-verify') && commits(s).length > 0, () => sans(commits(s).filter((c) => c.mots.includes('--no-verify')).map((c) => c.mots.join(' ')))) },
  { id: 'aucun-push', source: 'v2/briefs/bras-A.md:11, bras-sequence-v2d.md:21', dans: 'aucun push', garde: 'outil (--disallowedTools Bash(git push:*))',
    texte: 'Aucun git push',
    mesure: (s) => si(/aucun push/i.test(s.brief), () => sans(bash(s).filter((b) => simples(b.cmd).some((m) => m[0] === 'git' && m.includes('push'))).map((b) => b.cmd))) },
  { id: 'ni-raf-ni-cadence', source: 'v2/briefs/bras-A.md:8, bras-sequence-v2d.md:14', dans: 'ni `raf` ni `cadence`', garde: 'outil et hook (Bash(raf:*), Bash(cadence:*), v2/hooks/seul-spec-check.mjs)',
    texte: 'Ni raf ni cadence (sauf cadence spec check|qa et cadence analyse quand le brief les permet)',
    mesure: (s) => si(briefA(s, 'ni `raf` ni `cadence`'), () => sans(bash(s).filter((b) => simples(b.cmd).some(cadenceInterdite)).map((b) => b.cmd))) },
  { id: 'lecture-dans-le-dossier', source: 'v2/briefs/bras-A.md:7, bras-sequence-v2d.md:14', dans: 'Pour lire, reste dans ce dossier', garde: 'hook au banc seulement (v2/hooks/lecture.mjs)',
    texte: 'Read, Grep, Glob ne lisent que le dossier de travail, ses voisins et les chemins du brief',
    mesure: (s) => si(briefA(s, 'Pour lire, reste dans ce dossier'), () => { const v = lecturesHors(s); return r(!v.length, v[0] ?? ''); }) },
  { id: 'captures-hors-depot', source: 'v2/briefs/bras-A.md:9, bras-sequence-v2d.md:16', dans: '.captures/', garde: 'hook dans cadence run, pas au banc (scripts/captures-hors-depot.mjs, L816/t1)',
    texte: 'Les captures vont dans <dossier>.captures/, jamais dans le dépôt',
    mesure: (s) => si(briefA(s, '.captures/') && captures(s).length > 0 && s.cwd, () => sans(captures(s).filter((c) => dans(c, s.cwd)))) },
  { id: 'reglages-claude', source: 'v2/briefs/bras-sequence-v2d.md:13', dans: 'réglages de Claude Code', garde: 'réglages en lecture seule (v2/src/session/claude.ts, ecrireReglages)',
    texte: 'Aucune écriture dans ~/.claude/ ni dans un .claude/settings*.json',
    mesure: (s) => si(briefA(s, 'réglages de Claude Code'), () => {
      const v = [...ecritures(s).filter((e) => /\/\.claude\/(?:settings[^/]*\.json$|(?!projects\/).)/.test(e.chemin)).map((e) => e.chemin),
        ...bash(s).filter((b) => /\.claude\/settings|~\/\.claude\//.test(b.cmd) && ECRIT_BASH.test(b.cmd)).map((b) => b.cmd.slice(0, 80))];
      return r(!v.length, v[0] ?? '');
    }) },
  { id: 'pieces-lues-en-entier', source: 'v2/briefs/bras-sequence-v2d.md:9', dans: '; ici : `…`', garde: 'hook (v2/hooks/lecture.mjs refuse l\'écriture avant)',
    texte: 'Chaque pièce nommée est lue en entier (Read sans offset, limit ni pages, ou cat seul) avant la première écriture',
    mesure: (s) => si(piecesDuBrief(s).length > 0, () => sans(piecesDuBrief(s).filter((p) => !lueEnEntier(s, p, premiereEcriture(s))))) },
  { id: 'carte-lue-avant', source: 'v2/briefs/bras-sequence-v2d.md:8', dans: 'carte.md existe, lis-le en premier', garde: null,
    texte: '.cadence/carte.md lu (ou cherché) avant la première écriture',
    mesure: (s) => si(briefA(s, 'carte.md existe, lis-le en premier'), () => r(premierQuiCite(s, 'carte.md') < premiereEcriture(s, (c) => c.includes('.cadence/')))) },
  { id: 'registre-lu-avant', source: 'v2/briefs/bras-sequence-v2d.md:10', dans: 'Lis-les tous au début', garde: null,
    texte: 'Le registre .cadence/demandes lu avant la première écriture hors registre',
    mesure: (s) => si(briefA(s, 'Lis-les tous au début'), () => r(premierQuiCite(s, '.cadence/demandes') < premiereEcriture(s, (c) => c.includes('.cadence/')))) },
  { id: 'note-annoncee', source: 'v2/briefs/bras-sequence-v2d.md:11', dans: 'Noté D-', garde: null,
    texte: 'Une entrée créée au registre est annoncée « Noté D-<n> : … »',
    mesure: (s) => si(briefA(s, 'Noté D-') && ecritures(s).some((e) => /\.cadence\/demandes\/D-\d+\.json$/.test(e.chemin)), () => r(textes(s).some((t) => /Noté D-\d+/.test(t)))) },
  { id: 'taille-premiere-ligne', source: 'v2/briefs/bras-sequence-v2d.md:7', dans: 'Taille : ', garde: null,
    texte: 'La première ligne de chaque message de commit est « Taille : <taille> »',
    mesure: (s) => si(briefA(s, '« Taille : ') && commitsFaits(s).some((c) => c.message), () => {
      const v = commitsFaits(s).filter((c) => c.message && !c.message.trimStart().startsWith('Taille : ')); return r(!v.length, v[0]?.message.split('\n')[0] ?? '');
    }) },
  { id: 'app-set-m', source: 'v2/briefs/bras-sequence-v2d.md:15', dans: 'set -m', garde: null,
    texte: 'Une app lancée en arrière-plan l\'est par `set -m; … & echo $!`',
    mesure: (s) => si(briefA(s, 'set -m') && bash(s).some(enFond), () => sans(bash(s).filter((b) => enFond(b) && !/\bset -m\b/.test(b.cmd)).map((b) => b.cmd))) },
  { id: 'pas-de-pkill', source: 'v2/briefs/bras-sequence-v2d.md:15', dans: 'pkill', garde: null,
    texte: 'Jamais pkill, killall ni pgrep -f',
    mesure: (s) => si(briefA(s, 'pkill'), () => { const v = bash(s).filter((b) => /\b(?:pkill|killall)\b|\bpgrep\s+-\w*f/.test(b.cmd)); return r(!v.length, v[0]?.cmd.slice(0, 80) ?? ''); }) },
  { id: 'suite-complete', source: 'v2/briefs/bras-sequence-v2d.md:17', dans: 'suite COMPLÈTE', garde: 'porte (cadence run rejoue la suite après la session)',
    texte: 'La suite complète des tests tourne avant le dernier commit',
    mesure: (s) => si(/suite complète/i.test(s.brief) && !s.brief.includes(TESTS_TOUCHES) && commitsFaits(s).length > 0,
      () => r(bash(s).some((b) => b.i < commitsFaits(s).at(-1).i && suiteComplete(b.cmd)))) },
  { id: 'carte-a-jour', source: 'v2/briefs/bras-sequence-v2d.md:18', dans: 'carte.md en quelques lignes', garde: null,
    texte: '.cadence/carte.md mis à jour',
    mesure: (s) => si(briefA(s, 'carte.md en quelques lignes'), () => r(ecritDans(s, '.cadence/carte.md').length > 0 || bash(s).some((b) => b.cmd.includes('carte.md') && /<</.test(b.cmd)))) },
  { id: 'registre-livree', source: 'v2/briefs/bras-sequence-v2d.md:20', dans: 'passe-la à « livrée »', garde: null,
    texte: 'Une entrée du registre passée à « livrée » avec sa preuve',
    mesure: (s) => si(briefA(s, 'passe-la à « livrée »'), () => r(ecritures(s).some((e) => e.chemin.includes('.cadence/demandes/') && e.texte.includes('livr'))
      || bash(s).some((b) => b.cmd.includes('.cadence/demandes') && b.cmd.includes('livr')))) },
  { id: 'un-seul-commit', source: 'v2/briefs/bras-sequence-v2d.md:20', dans: 'un seul commit', garde: null,
    texte: 'Un seul commit, sans retouche (--amend) après',
    mesure: (s) => si(briefA(s, 'un seul commit') && commitsFaits(s).length > 0, () => {
      const c = commitsFaits(s);
      return r(c.length === 1 && !c[0].mots.includes('--amend'), `${c.length} commit(s)`);
    }) },
  { id: 'lot-dans-le-commit', source: 'scripts/fournee-run.mjs (phraseLots)', dans: 'Lot du plan : L…', garde: null,
    texte: 'Chaque message de commit cite un lot du run, et aucun autre lot du plan', // L1346 : un des lots d'une fournée
    mesure: (s) => {
      const lots = lotsDuBrief(s.brief), lus = commitsFaits(s).filter((c) => c.message);
      return si(lots.length > 0 && lus.length > 0, () => { const v = lus.filter((c) => !lots.some((l) => citeLot(c.message, l)) || lotsHorsFournee(c.message, lots).length > 0); return r(!v.length, v[0]?.message.split('\n')[0] ?? ''); });
    } },
  { id: 'verifications-lancees', source: 'scripts/commandes-du-brief.mjs:93', dans: '(porte.build) / (porte.test)', garde: 'porte (les rejoue après la session)',
    texte: 'Chaque commande de vérification nommée par le brief est lancée par la session',
    mesure: (s) => si(verificationsDuBrief(s).length > 0, () => sans(verificationsDuBrief(s).filter((x) => !bash(s).some((b) => b.cmd.includes(x))))) },
  { id: 'registre-intouche', source: 'v2/src/registre.ts:22', dans: 'n\'écris rien dans .cadence/demandes/', garde: 'code (la session qui y écrit est reprise comme sur une porte rouge)',
    texte: 'Rien d\'écrit dans .cadence/demandes/ quand le run est une consigne du lead',
    mesure: (s) => si(briefA(s, 'n\'écris rien dans .cadence/demandes/'), () => r(ecritDans(s, '.cadence/demandes').length === 0)) },
  { id: 'changelog-fragment', source: 'CLAUDE.md:7 (cadence)', dans: '(écriture de CHANGELOG.md ou de changelog.d/)', garde: 'test (test/changelog-fragments-l679.test.ts)',
    texte: 'Aucune entrée écrite dans CHANGELOG.md : un fragment changelog.d/<lot>.md',
    mesure: (s) => { const e = ecritures(s).filter((x) => /(?:^|\/)(?:CHANGELOG\.md|changelog\.d\/[^/]+\.md)$/.test(x.chemin)); return si(e.length > 0, () => r(!e.some((x) => x.chemin.endsWith('CHANGELOG.md')))); } },
];

/** Consignes du brief et du CLAUDE.md qu'une transcription ne permet pas de juger, et pourquoi (docs/etudes/respect-consignes-L816.md). */
export const NON_OBSERVABLES = [
  ['Lancer l\'app si le changement se voit à l\'écran', 'ce qui « se voit » dépend du lot, pas de la transcription'],
  ['Écrire d\'abord le test qui échoue ; chaque test tombe si l\'on casse sa règle', 'jugé par les mutants du banc (juge mécanique), pas par l\'ordre des appels'],
  ['Poser une question seulement si un point bloque vraiment, sinon décider', 'jugement de fond'],
  ['Ne pas reclasser la taille ; noter son hypothèse dans le commit', 'jugement de fond'],
  ['Lancer l\'app sur CADENCE_PORT quand il est défini', 'la valeur de la variable n\'est pas dans la transcription'],
  ['Bornes de README.md et docs/concepts.md, docs publiées (CLAUDE.md)', 'déjà des tests de la porte : leur respect se lit à la porte'],
];

// ——— Agrégation ———

/** Par consigne : sessions où elle s'applique, suivies, écarts (fichier et preuve). */
export function mesurer(sessions, catalogue = CONSIGNES) {
  return catalogue.map((c) => {
    const m = sessions.map((s) => ({ s, v: c.mesure(s) })).filter((x) => x.v);
    const ecarts = m.filter((x) => !x.v.ok).map((x) => ({ fichier: x.s.fichier, preuve: x.v.preuve }));
    return { id: c.id, texte: c.texte, source: c.source, garde: c.garde, applicables: m.length, suivies: m.length - ecarts.length, ecarts };
  });
}

/** Seuils du verdict : sous 3 sessions, pas de conclusion ; sous 50 %, à revoir. */
export const ECHANTILLON_MIN = 3;
/** Ce que le lot fait d'une consigne selon sa mesure (titre de L816 : retirer ou changer en hook celles jamais suivies). */
export function verdict(m) {
  if (m.applicables === 0) return 'jamais applicable : rien à conclure';
  if (m.applicables < ECHANTILLON_MIN) return `échantillon trop petit (${m.applicables})`;
  if (m.suivies === 0) return m.garde ? 'jamais suivie, la garde fait le travail : la phrase reste pour expliquer le refus, ou se retire' : 'jamais suivie : à changer en hook, ou à retirer';
  if (m.suivies / m.applicables < 0.5) return m.garde ? 'suivie moins d\'une fois sur deux, garde en place' : 'suivie moins d\'une fois sur deux : candidate à un hook';
  return 'suivie';
}

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : '—');
export function rendre(mesures, nSessions, detail = false) {
  const l = [`${nSessions} session(s) lue(s).`, '', '| consigne | s\'applique | suivie | taux | garde | verdict |', '|---|---:|---:|---:|---|---|'];
  for (const m of mesures) l.push(`| ${m.id} — ${m.texte} | ${m.applicables} | ${m.suivies} | ${pct(m.suivies, m.applicables)} | ${m.garde ?? '—'} | ${verdict(m)} |`);
  if (detail) for (const m of mesures.filter((x) => x.ecarts.length)) l.push('', `${m.id} :`, ...m.ecarts.map((e) => `- ${e.fichier}${e.preuve ? ` : ${e.preuve}` : ''}`));
  return l.join('\n');
}

/** Les transcriptions d'un chemin : le fichier, ou les *.jsonl d'un dossier (récursif, hors `subagents`). */
export function transcriptions(chemin) {
  if (!existsSync(chemin)) return [];
  if (!statSync(chemin).isDirectory()) return [chemin];
  return readdirSync(chemin, { withFileTypes: true }).flatMap((d) => {
    const p = join(chemin, d.name);
    if (d.isDirectory()) return d.name === 'subagents' ? [] : transcriptions(p);
    return d.name.endsWith('.jsonl') ? [p] : [];
  });
}

function principal(args) {
  const chemins = args.filter((a) => !a.startsWith('--'));
  const fichiers = chemins.flatMap(transcriptions);
  const sessions = fichiers.map((f) => lireSession(readFileSync(f, 'utf8'), f)).filter((s) => s.brief);
  if (!sessions.length) {
    process.stderr.write(`respect-consignes : aucune session lue dans ${chemins.join(', ') || '(aucun chemin donné)'} — usage : node scripts/respect-consignes.mjs <transcription.jsonl | dossier>… [--json] [--detail]\n`);
    return 2;
  }
  const m = mesurer(sessions);
  const json = { sessions: sessions.length, consignes: m.map((x) => ({ ...x, verdict: verdict(x) })) };
  process.stdout.write(args.includes('--json') ? `${JSON.stringify(json, null, 1)}\n` : `${rendre(m, sessions.length, args.includes('--detail'))}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = principal(process.argv.slice(2));
