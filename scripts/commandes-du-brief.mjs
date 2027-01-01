// Issue #68 : le brief de cadence run (v2/src/run/run.ts) nomme les commandes de vérification du projet quand le travail touche des fiches d'écran.
// Une session chargée d'amener des fiches à « fiche valide », à qui le brief ne dit rien de `cadence spec check` (et interdit `cadence`), reconstruit
// les règles depuis git et se croit à 0 écart alors qu'il en reste. Cause : découverte. Le brief nomme donc la commande, et la session
// peut la lancer (interdiction de `cadence` levée pour `cadence spec check|qa` seules). Générique : tout est lu dans la clé `porte` de cadence.yaml
// (spec.dir, build, test, accept), rien n'est propre à un projet. Le run ne juge rien contre une fiche : il dit à la session quelle commande le fait.
// Les motifs de --disallowedTools ne savent pas dire « cadence spec sauf check|qa » (un deny `cadence spec:*` l'emporterait sur tout) ;
// le hook PreToolUse v2/hooks/seul-spec-check.mjs (posé par avecRefusCadence) refuse donc tout appel de cadence ou de raf autre que `cadence spec check|qa`.
// `cadence analyse` (--help, --init, sans option, --contre <ref>, filtrée par --outil <nom>) est permise dans TOUTE session de run : une session
// d'adoption qui voit `cadence analyse --init` et même `--help` refusées (deny `Bash(cadence:*)`) s'arrête sur une question.
// Ses autres modes (--ecrire, --migrer) réécrivent une ligne de base : refusés par le hook. Une demande ou un lot qui cite l'analyse reçoit docs/analyse.md,
// sauf quand il en donne déjà la commande exacte (L1276).
// JavaScript, comme scripts/etapes-porte.mjs : v2 l'importe hors de son rootDir.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { lireEtapes } from './etapes-porte.mjs';
import { etapeMaquette } from './maquette-du-run.mjs';
import { lotDuPlan, notesChezLeParent, textes } from './nouveautes-du-run.mjs';
import { clePorte } from './cle-porte.mjs';
import { argShell, lirePorteRapide } from './porte-rapide.mjs';
import { consigneCorrection } from './echanges-ia.mjs'; // L1195 : les défauts majeurs d'une revue jointe, tels quels

/** Les outils de bin/cadence.js hors `spec` (ses verbes autres que check|qa sont refusés par le hook) ; une session de run n'en lance aucun, sauf ceux
 * d'OUTILS_PERMIS dans les limites du hook. */
export const OUTILS_CADENCE = ['run', 'sondes', 'analyse', 'ecriture', 'vitesse', 'raf', 'news', 'session', 'deliver', 'verify', 'eval', 'skills', 'lead', 'suivant', 'projets', 'moteur', 'corrections', 'perf',
  'cost', 'inspect', 'ref', 'config', 'release', 'local', 'claude-hook', 'migrate', 'relecture', 'init', 'salle', 'inquisition', 'docs'];
const SPEC_DU_LEAD = ['green', 'reseal', 'pret'];
/** Les outils de cadence qu'une session de run peut lancer, options bornées par le hook (cadence-permise.mjs). */
export const OUTILS_PERMIS = ['analyse'];
/** La documentation de `cadence analyse`, publiée avec le paquet (files de package.json), jointe comme pièce quand la demande ou le lot la cite
 * sans en donner la commande exacte. */
export const DOC_ANALYSE = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'analyse.md');
const OPTIONS_ANALYSE = new Set(['--help', '-h', '--init']), OPTIONS_ANALYSE_VALEUR = new Set(['--contre', '--outil']);

/** porte.spec.dir (défaut docs/specs), lu comme src/porte/porte-config.ts : « ./docs//specs/ » vaut docs/specs ; une valeur qu'il refuserait garde le défaut. */
export function dossierSpecs(o) {
  const brut = typeof o.spec?.dir === 'string' ? o.spec.dir.trim() : '', d = brut && posix.normalize(brut).replace(/\/+$/, '');
  return d && !isAbsolute(d) && !d.split(/[\\/]/).includes('..') ? d : 'docs/specs';
}
/** Le nombre de fiches `<dir>/<écran>/fiche.yaml` présentes. */
const fichesPresentes = (repo, dir) => (existsSync(join(repo, dir))
  ? readdirSync(join(repo, dir), { withFileTypes: true }).filter((x) => x.isDirectory() && existsSync(join(repo, dir, x.name, 'fiche.yaml'))).length
  : 0);
const plat = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** La demande parle de fiches (d'écran, back, mixtes, valides, fiche.yaml, spec check). */
export const demandeToucheFiches = (demande) => /fiches? (d['’]ecrans?|back|mixtes?|valides?)|fiche\.yaml|spec check/.test(plat(demande));
const code = (cs) => cs.map((c) => `\`${c}\``).join(', puis ');

/** Le lot du plan (`lot`, sous-tâche comprise) a la spec (`spec: true`) ou un écran (`screen: page`, qui l'implique). Plan lu par
 * lotDuPlan (scripts/nouveautes-du-run.mjs) ; un plan absent ou illisible vaut non. */
export function lotAFiches(repo, lot) {
  const trouve = lotDuPlan(repo, lot);
  return trouve?.spec === true || trouve?.screen === 'page';
}

/**
 * Le paragraphe du brief (`texte`, vide quand ni la demande, ni le dépôt, ni le lot du plan n'ont de fiches) et s'il nomme `cadence spec check` (`nommeSpec`).
 * `{ valeur, sansMaquette }` : la clé `porte:` du cadence.yaml du worktree du run, déjà lue (clePorte), et `sansMaquette` (le bras témoin) ; `lot` : le lot
 * du plan du run, s'il en a un ; `plan` : l'arbre où lire ce lot, pour tout le paragraphe (l'arbre principal, comme aiguiller, L1291 : `raf add` ne commite pas ; sinon `repo`). Suivi du paragraphe sur
 * `cadence analyse` (consigneAnalyse) ; `analyse` : le brief la nomme ; `pieces` : celles du run, docs/analyse.md ajoutée quand la demande ou le lot la cite sans
 * en donner la commande exacte (L1276).
 * L'étape maquette d'un écran neuf active (L875, etapeMaquette de scripts/maquette-du-run.mjs) : sa consigne interdit fiche et tests scellés pour le lot,
 * le paragraphe ne garde donc que le build et les tests, sans fiche, sans `cadence spec check` ni tests d'acceptation (revue du 08-12, L875/t1).
 */
export function commandesNommees(repo, { valeur, sansMaquette, plan = repo } = {}, demande, lot, pieces = []) {
  const a = consigneAnalyse(plan, demande, lot, analyseDeclaree(repo));
  const analyse = { analyse: a.nomme, pieces: a.piece && !pieces.includes(a.piece) ? [...pieces, a.piece] : pieces };
  const porteRapide = testsTouchesDuBrief(repo);
  const spec = etapeMaquette(plan, lot, sansMaquette) ? verificationsMaquette(valeur, porteRapide)
    : verificationsSpec(repo, valeur, { demande, lot, porteRapide, plan });
  return { texte: `${spec.texte}${a.texte}${consigneCorrection(pieces)}`, nommeSpec: spec.nommeSpec, porteRapide, ...analyse };
}
/**
 * L1293 : la commande des tests touchés que `run.fastGate` déclare dans le cadence.yaml de `repo` (`{files}` gardé), ou null : clé absente ou `false`,
 * fichier illisible, forme refusée (la porte du run, qui relit la clé, dit elle-même pourquoi).
 */
export function testsTouchesDuBrief(repo) {
  const f = join(repo, 'cadence.yaml');
  try {
    const doc = parse(readFileSync(f, 'utf8')), cfg = lirePorteRapide(doc?.run, clePorte(doc).valeur, f);
    return cfg && (cfg.dir === '.' ? cfg.command : `cd ${argShell(cfg.dir)} && ${cfg.command}`);
  } catch {
    return null;
  }
}
const commandeTouches = (porteRapide) => code([porteRapide.replaceAll('{files}', '<fichiers>')]);
const TETE_VERIFICATIONS = 'Vérifications du projet (lues dans cadence.yaml) : lance-les toi-même et fie-toi à leur sortie, jamais à une relecture des règles '
  + '(code, historique git)';
/** Les lignes du build et des tests de la porte ; avec run.fastGate (`porteRapide`), les tests des fichiers touchés au lieu de porte.test. */
const lignesPorte = (o, porteRapide) => (lireEtapes(o).etapes ?? []).map((e) => (e.nom !== 'build' && porteRapide
  ? `- Tests des fichiers touchés (run.fastGate) : ${commandeTouches(porteRapide)}.`
  : `- ${e.nom === 'build' ? 'Build (porte.build)' : 'Tests (porte.test)'} : ${code(e.commandes)}.`));
/** Écran neuf avec maquette : le build et les tests seuls (rien quand la porte n'en déclare pas), `cadence spec` reste interdite. */
function verificationsMaquette(porte, porteRapide) {
  const lignes = lignesPorte(porte ?? {}, porteRapide);
  return { texte: lignes.length ? `${[`${TETE_VERIFICATIONS}.`, ...lignes].join('\n')}\n\n` : '', nommeSpec: false };
}
function verificationsSpec(repo, porte, { demande, lot, porteRapide, plan }) {
  const o = porte ?? {}, dir = dossierSpecs(o), n = fichesPresentes(repo, dir);
  if (!n && !demandeToucheFiches(demande) && !lotAFiches(plan, lot)) return { texte: '', nommeSpec: false };
  const lignes = [
    `- Fiches d'écran (\`${dir}/<écran>/fiche.yaml\`, ${n ? `${n} dans le dépôt` : 'aucune encore'}) : \`cadence spec check <fiche.yaml>\`, une fiche par appel ; `
    + 'code 0 et son résumé quand elle est valide, sinon une ligne « ✗ … » par écart et code 1. '
    + `Toutes : \`for f in ${dir}/*/fiche.yaml; do cadence spec check "$f"; done\`. C'est la seule commande \`cadence\` permise dans cette session.`,
    ...lignesPorte(o, porteRapide),
  ];
  const accept = (typeof o.accept === 'string' ? [o.accept] : Array.isArray(o.accept) ? o.accept : []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim());
  if (accept.length) lignes.push(`- Tests d'acceptation (porte.accept) : ${code(accept)} ; ils ne lancent que les tests listés par \`CADENCE_ACCEPTATION\` `
    + `(chemin de \`${dir}/<écran>/acceptation-<lot>.json\`, aussi substitué à \`{acceptation}\`).`);
  const tete = `${TETE_VERIFICATIONS} ; ne dis pas qu'une fiche est valide tant que \`cadence spec check\` ne l'a pas dit.`;
  return { texte: `${[tete, ...lignes].join('\n')}\n\n`, nommeSpec: true };
}

const ANALYSE_DITE = '`cadence analyse` (sans option, `--init`, `--contre <ref>`, `--outil <nom>`, `--help`)';
/** L1294 : où écrire un test. Posée par cadence run dans les deux briefs, sous leur ligne sur les tests (le bras A du banc, lui, reste Claude seul). */
export const PLACE_DES_TESTS = "- Place des tests : un test par comportement visible, ajouté au fichier de test du module touché (s'il n'en a pas, crée-le au nom du module), "
  + 'jamais dans un fichier au nom du lot ou de la demande. Quand la demande remplace un écran ou une commande, supprime les tests de ce qui disparaît au lieu de les '
  + 'réécrire, et nomme-les dans le message de commit : c\'est le seul cas où un test se supprime.';
const LIGNE_DES_TESTS = /^- (?:Fais le changement avec ses tests|Travaille comme une session Claude Code normale) : .*$/m;
/** Les phrases des briefs (bras-sequence-v2d.md, bras-A.md) qui demandent à la session de jouer tous les tests elle-même. */
const TOUS_LES_TESTS = ['lance la suite COMPLÈTE du projet, pas seulement les fichiers touchés.', 'écris ou ajuste les tests, lance-les.'];
/**
 * L1293 : avec run.fastGate, la session joue les tests des fichiers touchés et laisse la suite entière à la porte (elle la jouait 1,4 fois en moyenne avant
 * une porte qui la rejouait). Les briefs du dépôt ne changent pas (le banc les lit tels quels) : la phrase est remplacée au lancement.
 */
function direTestsTouches(brief, porteRapide) {
  const phrase = `joue les tests des fichiers touchés, pas la suite entière : la porte s'en charge (${commandeTouches(porteRapide)} pour toi ; `
    + 'la suite entière à la porte de livraison).';
  return TOUS_LES_TESTS.reduce((b, dit) => b.replaceAll(dit, () => (dit.startsWith('écris') ? `écris ou ajuste les tests, ${phrase}` : phrase)), brief);
}
/** La ligne « N'utilise ni raf ni cadence » des briefs, avec ses exceptions : `cadence spec check` (`specCheck`), `cadence analyse` (`analyse`) ; la place des tests ; et la phrase
 * des tests quand le projet déclare run.fastGate (`porteRapide`, la commande de testsTouchesDuBrief). */
export function leverPourCadence(envoye, { specCheck = false, analyse = false, porteRapide } = {}) {
  const place = envoye.replace(LIGNE_DES_TESTS, (l) => `${l}\n${PLACE_DES_TESTS}`);
  const brief = porteRapide ? direTestsTouches(place, porteRapide) : place;
  const ex = [...(specCheck ? ['`cadence spec check`, nommée dans les vérifications plus haut'] : []), ...(analyse ? [`${ANALYSE_DITE}, nommée plus haut`] : [])];
  if (!ex.length) return brief;
  return brief.replaceAll("N'utilise ni `raf` ni `cadence`", `N'utilise ni \`raf\` ni \`cadence\` (${ex.length > 1 ? 'seules exceptions' : 'seule exception'} : ${ex.join(' ; ')})`);
}

/** cadence.yaml du dépôt déclare une clé analyse: ; illisible : non. */
function analyseDeclaree(repo) {
  try {
    return parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8'))?.analyse !== undefined;
  } catch {
    return false;
  }
}
/** La demande ou le lot du plan (titre, notes) cite l'analyse : `cadence analyse`, la clé `analyse:` ou « analyse statique ». Aucun identifiant
 * de demande (chaque dépôt a son registre, ses D-<n> n'ont pas le même sens ailleurs). */
const CITE_ANALYSE = /cadence analyse|(^|[^\w-])analyse:|analyse statique/;
const texteAnalyse = (repo, demande, lot, l = lotDuPlan(repo, lot)) => [demande, ...textes({ ...l, tasks: undefined }), ...notesChezLeParent(repo, l)].join('\n');
export const analyseCitee = (repo, demande, lot) => CITE_ANALYSE.test(plat(texteAnalyse(repo, demande, lot)));
/**
 * L1276 (#104) : la demande ou le lot donne une commande `cadence analyse` prête à lancer : suivie d'une option permise qui travaille (--init,
 * --contre <ref>, --outil <nom>, valeur écrite), et d'aucune autre. La session n'a alors pas à lire la documentation en entier (vécu du 28-12 : 81 080
 * caractères lus avant la première écriture). Ne le sont pas : la commande nue, --help, une valeur à remplir (<ref>, REF, ...) ; un mode du lead
 * (--ecrire, --migrer) cité à côté l'emporte. Une commande niée ou racontée compte comme donnée : le brief dit donc toujours où est la documentation.
 */
function commandeExacte(texte) {
  const suites = texte.replace(/(--(?:contre|outil)[ \t]+)(["'])([^"'\s]+)\2/g, '$1$3').split(/cadence analyse/i).slice(1).map(optionsExactes);
  return suites.includes(true) && !suites.includes(false);
}
/** Les options qui suivent la commande, jusqu'à la fin de la commande (ponctuation, guillemet, gras) ou au premier mot de la phrase (« --init et
 * commite ») : true, exactes ; false, une autre option ou une valeur à remplir ; undefined, aucune. */
function optionsExactes(suite) {
  const [colle, ...mots] = suite.split(/[\n`'"«»;|&()*]/, 1)[0].split(/[ \t]+/);
  let donnee;
  while (colle === '' && mots.length > 0) {
    const mot = mots.shift().replace(/[.,:]$/, '');
    if (!mot.startsWith('-')) break;
    if (mot !== '--init' && !(OPTIONS_A_VALEUR.has(mot) && valeurEcrite(mots.shift()))) return false;
    donnee = true;
  }
  return donnee;
}
const OPTIONS_A_VALEUR = new Set(['--contre', '--outil']);
/** Une ref ou un outil écrit ; `<ref>`, `...`, `{ref}`, `$REF`, `REF`, `ref` (les noms de l'aide, ou tout en capitales, HEAD excepté) restent à remplir. */
const valeurEcrite = (v) => /^\w/.test(v ?? '') && !/[<>{}$…]/.test(v) && !/^(?:ref|nom|name)[.,:]?$/i.test(v) && !/^(?!HEAD)[A-Z_]+[.,:]?$/.test(v);
/**
 * Le paragraphe du brief sur `cadence analyse` (vide quand ni la demande, ni le lot, ni la clé analyse: du dépôt n'en parlent) et la pièce à joindre
 * (`piece` : DOC_ANALYSE quand la demande ou le lot la cite sans en donner la commande exacte, et qu'elle existe). `declare` : cadence.yaml du worktree a une clé analyse:.
 */
export function consigneAnalyse(repo, demande, lot, declare) {
  const cite = analyseCitee(repo, demande, lot), exacte = commandeExacte(texteAnalyse(repo, demande, lot));
  const piece = cite && !exacte && existsSync(DOC_ANALYSE) ? DOC_ANALYSE : undefined;
  if (!cite && !declare) return { texte: '', nomme: false };
  const texte = `Analyse statique : ${ANALYSE_DITE} est permise dans cette session (les autres modes, --ecrire et --migrer, restent au lead) ; `
    + 'elle joue les outils de la clé analyse: de cadence.yaml contre leur ligne de base (.cadence/analyse/<outil>.json).'
    + `${piece ? ` Pièce jointe : ${piece} (la documentation de cadence analyse), à lire en entier avant d'écrire.` : ''}`
    + `${cite && exacte && existsSync(DOC_ANALYSE) ? ` Documentation, à lire au besoin : ${DOC_ANALYSE}` : ''}\n\n`;
  return { texte, nomme: true, ...(piece ? { piece } : {}) };
}

/** Les interdits de la session : `Bash(cadence:*)` remplacé par chaque outil de cadence sauf ceux d'OUTILS_PERMIS ; `spec` (fiches nommées au
 * brief, `specCheck`) : `cadence spec` permise sauf ses verbes du lead, le reste (`<lot> on|off`, qui écrit le plan)
 * refusé par le hook ; sinon `cadence spec` interdite. `Bash(gh:*)` levé (L953) : gh hors lecture est refusé par le même hook (ghHorsLecture).
 */
export const interditsDuRun = (interdits, { specCheck = false } = {}) => interdits.flatMap((x) => (x === 'Bash(cadence:*)'
  ? [...OUTILS_CADENCE.filter((t) => !OUTILS_PERMIS.includes(t)).map((t) => `Bash(cadence ${t}:*)`),
    ...(specCheck ? SPEC_DU_LEAD.map((v) => `Bash(cadence spec ${v}:*)`) : ['Bash(cadence spec:*)'])] : x === 'Bash(gh:*)' ? [] : [x]));

/** L1286 : ce que porte chaque garde d'une session de run. Introuvable, plantée ou trop lente, elle refuse l'appel (`onFailure`, Claude Code ≥ 2.1.295) ;
 * 30 s, pour qu'une machine chargée ne fasse pas refuser. */
export const GARDE = { timeout: 30, onFailure: 'block' };

/**
 * Les réglages de la session avec le hook PreToolUse qui refuse tout cadence ou raf hors `cadence analyse` bornée et, avec `specCheck`, `cadence spec check|qa`,
 * et tout gh hors lecture (L953) (`hooks` : le dossier v2/hooks). */
export const avecRefusCadence = (reglages, hooks, { specCheck = false } = {}) => ({ ...reglages, hooks: { ...reglages.hooks, PreToolUse: [...(reglages.hooks?.PreToolUse ?? []),
  { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${join(hooks, 'cadence-permise.mjs')}"${specCheck ? ' --spec' : ''}`, ...GARDE }] }] } });

/** Les morceaux d'une commande shell : texte entre guillemets, caractère échappé, heredoc (`<<[-]MOT`, dont le corps est sauté), opérateur de redirection
 * (`&>`, `&>>`, `>&`, `<&`, `>|`, `>>`, `<>`, `>`, `<` : son `&` ou son `|` ne sépare pas), séparateur (&& || ; | & retour à la ligne,
 * `$(`, `(`, `)`, `` ` ``), texte. */
const MORCEAU = /"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?|\\[\s\S]|<<<|<<(-?)[ \t]*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s;|&<>()`'"]+))|&>>?|[<>]&|>\||>>|<>|[<>]|&&|\|\||\|&|\$\(|[;|&\n()`]|[^"'\\;|&\n()`$<>]+|\$/gy;
const SEPARE = /^(?:&&|\|\||\|&|\$\(|[;|&\n()`])$/;
/** Ce qui précède le programme sans le changer : affectation, `!`, `{`, mot-clé, env/command/exec/time/nohup/sudo (chemin compris : `/usr/bin/env`), npx et
 * npm|pnpm|yarn exec|dlx, node, et leurs options. */
const PREFIXE = /^(?:[A-Za-z_]\w*=\S*|[!{]|if|then|elif|else|do|while|until|(?:\S*\/)?(?:time|command|exec|sudo|nohup|env)|npx|node|(?:npm|pnpm|yarn)\s+(?:exec|dlx)|-\S*)$/;
/** Les options de sudo et de env suivies d'une valeur (`sudo -u x cadence`, `env -u VAR cadence`) : la valeur n'est pas le programme. */
const AVEC_VALEUR = {
  sudo: new Set(['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U', '-T', '-R', '--user', '--group', '--close-from', '--chdir', '--host', '--prompt', '--role',
    '--type', '--other-user', '--command-timeout', '--chroot']),
  env: new Set(['-u', '-C', '--unset', '--chdir']),
};
/** cadence ou raf : nom, chemin, `.js|.cjs|.mjs` (bin/cadence.js, bin/raf.js) et version de npx (`cadence@latest`, `@sylad/cadence@2.0.12`). */
const PROGRAMME = /^(?:\S*\/)?(cadence|raf)(?:\.[cm]?js)?(?:@[^\s/]+)?$/;
const PAQUETS_CADENCE = new Set(['@sylad/cadence', '@sylad/cadence-v2']);

/** `node …/dist/cli.js` est le CLI de raf (`bin/raf.js` l'importe ; `v2/dist/cli.js`, celui de cadence v2) quand le paquet qui porte ce `dist`
 * est cadence : son package.json (lu depuis `cwd`), ou un chemin qui nomme cadence (`node_modules/@sylad/cadence/dist/cli.js`, paquet absent compris). */
function cliDeCadence(mot, cwd) {
  if (!/(?:^|\/)dist\/cli\.[cm]?js$/.test(mot)) return false;
  if (/(?:^|\/)(?:@sylad\/)?cadence(?:-v2)?\/(?:v2\/)?dist\//.test(mot)) return true;
  try {
    return PAQUETS_CADENCE.has(JSON.parse(readFileSync(join(dirname(dirname(resolve(cwd ?? process.cwd(), mot))), 'package.json'), 'utf8')).name);
  } catch {
    return false;
  }
}
const programmeDe = (mot, cwd) => PROGRAMME.exec(mot)?.[1] ?? (cliDeCadence(mot, cwd) ? 'raf' : undefined);

/** L'indice qui suit la ligne de fin du heredoc `fin` dont le corps commence en `i` (`tabs` : `<<-`, tabulations de tête ôtées) ; jamais fermé : la fin. */
function apresHeredoc(commande, i, { fin, tabs }) {
  while (i < commande.length) {
    const j = commande.indexOf('\n', i), bout = j < 0 ? commande.length : j;
    const ligne = commande.slice(i, bout);
    i = j < 0 ? bout : j + 1;
    if ((tabs ? ligne.replace(/^\t+/, '') : ligne) === fin) return i;
  }
  return i;
}

/** Les segments d'une commande ; le corps d'un heredoc (`<<MOT` … `MOT`, `<<-` : tabulations de tête ôtées) est du texte, pas une commande. */
function segmentsDe(commande) {
  const segments = [''], attendus = [];
  MORCEAU.lastIndex = 0;
  for (let m; MORCEAU.lastIndex < commande.length && (m = MORCEAU.exec(commande));) {
    const heredoc = m[0].startsWith('<<') && m[0] !== '<<<';
    if (heredoc) attendus.push({ fin: m[2] ?? m[3] ?? m[4], tabs: m[1] === '-' });
    if (heredoc || !SEPARE.test(m[0])) { segments[segments.length - 1] += heredoc ? ' ' : m[0]; continue; }
    segments.push('');
    if (m[0] === '\n') MORCEAU.lastIndex = attendus.splice(0).reduce((i, h) => apresHeredoc(commande, i, h), MORCEAU.lastIndex);
  }
  return segments;
}

/** Une redirection en tête de mot : descripteur facultatif (`2`, `{fd}`) puis `&>`, `&>>`, `>&`, `<&`, `>|`, `>>`, `<>`, `>` ou `<`. */
const REDIRECTION = /^(?:\d+|\{\w+\})?(?:&>>?|[<>]&|>\||>>|<>|[<>])/;
/** Les mots d'une commande sans ses redirections (`2>&1`, `>&2`, `&>/dev/null`, `2>&-`, `> f`, `&> f` : un opérateur seul a sa cible
 * dans le mot suivant) ; ni une redirection ni sa cible ne sont des arguments du programme. */
function sansRedirections(mots) {
  const reste = [];
  for (let i = 0; i < mots.length; i++) {
    const r = REDIRECTION.exec(mots[i]);
    if (!r) reste.push(mots[i]);
    else if (r[0] === mots[i]) i++;
  }
  return reste;
}
/** Les arguments de `cadence analyse` permis : --help, -h, --init, --contre <ref>, --outil <nom> (chacun une fois), rien d'autre ; `args` est déjà
 * sans redirections (sansRedirections). */
function analysePermise(args) {
  const vus = new Set();
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (vus.has(a)) return false;
    vus.add(a);
    if (OPTIONS_ANALYSE.has(a)) continue;
    if (!OPTIONS_ANALYSE_VALEUR.has(a) || !args[i + 1] || args[i + 1].startsWith('-')) return false;
    i++;
  }
  return true;
}
/** `cadence analyse` bornée, ou `cadence spec check|qa` quand le brief nomme les fiches ; `args` : les mots après le programme. */
function permise(programme, args, specCheck) {
  if (programme !== 'cadence') return false;
  if (args[0] === 'analyse') return analysePermise(args.slice(1));
  return specCheck && args[0] === 'spec' && (args[1] === 'check' || args[1] === 'qa');
}

/** Un mot du shell : texte entre guillemets compris (`-H "Accept: x"` fait deux mots, pas trois). */
const MOT = /(?:"[^"]*"?|'[^']*'?|[^\s"'])+/g;
/** Les mots de chaque segment de `commande`, sans redirections ni ce qui précède le programme (affectations, env, sudo, npx…). */
function* programmes(commande, cwd) {
  for (const segment of segmentsDe(String(commande))) {
    const mots = sansRedirections(segment.trim().replace(/(?:npm|pnpm|yarn)\s+(?:exec|dlx)\b/g, 'npx').match(MOT) ?? [])
      .map((w) => w.replace(/^["']|["']$/g, ''));
    let avant = '';
    while (mots.length && PREFIXE.test(mots[0]) && !programmeDe(mots[0], cwd)) {
      const mot = mots.shift();
      if (!mot.startsWith('-')) avant = mot.replace(/^\S*\//, '');
      else if (AVEC_VALEUR[avant]?.has(mot)) mots.shift();
    }
    yield { segment: segment.trim(), mots };
  }
}

/** Le premier segment de `commande` qui lance cadence ou raf autrement que `cadence analyse` bornée ou, avec `specCheck`, `cadence spec check|qa`, ou
 * null. `cwd` : le dossier de la session (chemins relatifs de `node …/dist/cli.js`). Lecture du texte : variables, `eval`, `xargs`, `sh -c '…'` /
 * `bash -c '…'` ne sont pas ouverts. */
export function cadenceHorsPermises(commande, cwd, { specCheck = false } = {}) {
  for (const { segment, mots } of programmes(commande, cwd)) {
    const programme = programmeDe(mots[0] ?? '', cwd);
    if (programme && !permise(programme, mots.slice(1), specCheck)) return segment;
  }
  return null;
}

/** L953 : gh en lecture seule dans une session de run (lire l'issue citée par la demande). Les sous-commandes qui ne font que lire, toutes options
 * permises ; `gh api` en GET seulement : sans -f, -F, --field, --raw-field, --input (qui passent en POST), sans -X autre que GET, sans `graphql`
 * (une mutation y passe), sans en-tête qui change la méthode. Tout le reste de gh (issue create|comment|close, pr merge, auth token, alias,
 * extension…) est refusé. */
const GH_LECTURE = new Set(['issue view', 'issue list', 'issue status', 'pr view', 'pr list', 'pr diff', 'pr checks', 'pr status', 'repo view',
  'release view', 'release list', 'run view', 'run list', 'search issues', 'search prs', 'search code', 'search repos', 'search commits', 'label list']);
const GH_API_OPTIONS = new Set(['--paginate', '--slurp', '-i', '--include', '--silent', '--verbose']);
const GH_API_VALEUR = new Set(['-q', '--jq', '-t', '--template', '-H', '--header', '--cache', '--hostname', '-X', '--method']);
/** `--option=valeur` coupé en deux mots. */
const coupe = (a) => (a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a]);
/** La valeur d'une option de `gh api` : présente, GET pour -X, et un en-tête qui ne nomme pas de méthode (X-HTTP-Method-Override). */
const valeurPermise = (o, v) => v !== undefined && (!['-X', '--method'].includes(o) || v.toUpperCase() === 'GET')
  && (!['-H', '--header'].includes(o) || !/method/i.test(v));
function ghApiLecture(args) {
  const mots = args.flatMap(coupe), chemins = [];
  for (let i = 0; i < mots.length; i++) {
    if (!mots[i].startsWith('-')) chemins.push(mots[i]);
    else if (GH_API_VALEUR.has(mots[i])) {
      if (!valeurPermise(mots[i], mots[++i])) return false;
    } else if (!GH_API_OPTIONS.has(mots[i])) return false;
  }
  return chemins.length === 1 && chemins[0] !== 'graphql';
}
const ghLecture = (args) => (args[0] === 'api' ? ghApiLecture(args.slice(1)) : GH_LECTURE.has(`${args[0]} ${args[1]}`));

/** Le premier segment de `commande` qui lance gh autrement qu'en lecture (GH_LECTURE, `gh api` en GET), ou null ; même lecture du texte que
 * cadenceHorsPermises. */
export function ghHorsLecture(commande, cwd) {
  for (const { segment, mots } of programmes(commande, cwd)) if (/^(?:\S*\/)?gh$/.test(mots[0] ?? '') && !ghLecture(mots.slice(1))) return segment;
  return null;
}
