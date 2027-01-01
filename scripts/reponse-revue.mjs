// L1307 : `cadence run --reponse <id> "<texte>" [--piece revue.md]…` après la relecture d'une branche `fini-sans-integration` refusée. La session qui a
// écrit le lot corrige, dans son worktree, au lieu d'une session neuve qui relit tout (relevé du 30-12 : 55 lancements sur 94 refaisaient un lot déjà lancé).
// Ici : les pièces de la reprise, leur copie à côté du worktree, le texte envoyé à la session, et le refus quand la session ou le worktree n'existe plus.
// JavaScript sans dépendance, comme scripts/reponse-fond.mjs : le budget de lignes de v2/src (R29) garde la colle seule.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { DOC_ANALYSE } from './commandes-du-brief.mjs';
import { figuresCitees } from './figures.mjs';
import { optionAvec } from './fournee-run.mjs';
import { gitSpawnSync } from './git-tampon.mjs';
import { lecture } from './pieces-run.mjs';

/** Le code de sortie d'une reprise impossible (session ou worktree disparu) : ni 1 (refus, échec), ni 2 (usage). Un script y lit « lancer un run neuf ». */
export const CODE_REPRISE_IMPOSSIBLE = 3;

/** Une commande collée telle quelle dans bash : entre apostrophes (ni $, ni `, ni ! interprétés), une apostrophe fermée, échappée, rouverte. */
export const cite = (t) => `'${String(t).replaceAll("'", "'\\''")}'`;

/** Sépare les `--piece <chemin>` d'une reprise de ses autres mots ; une valeur manquante, ou `--piece=<chemin>` (il partirait dans le texte), rend ''
 * (cli.ts refuse alors l'usage). */
export function lirePieces(mots) {
  const pieces = [], reste = [];
  for (let i = 0; i < mots.length; i++) {
    if (mots[i] === '--piece') pieces.push(mots[++i] ?? '');
    else if (mots[i].startsWith('--piece=')) pieces.push('');
    else reste.push(mots[i]);
  }
  return { pieces, reste };
}

const dossierTranscripts = (env) => join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude'), 'projects');

/**
 * Le chemin du transcript de la session, ou null. Cherché dans le dossier du worktree, puis dans tous (un chemin long y porte un autre nom, l'id de
 * session est unique) ; `env` : celui où tourne la session (CLAUDE_CONFIG_DIR, HOME). Lu aussi par compactages-run.mjs (L1304).
 */
export function transcriptDeSession(e, env) {
  const d = dossierTranscripts(env), f = `${e.session}.jsonl`;
  if (!e.session) return null;
  const direct = join(d, e.worktree.replace(/[^A-Za-z0-9]/g, '-'), f);
  if (existsSync(direct)) return direct;
  const ailleurs = existsSync(d) ? readdirSync(d).find((x) => existsSync(join(d, x, f))) : undefined;
  return ailleurs === undefined ? null : join(d, ailleurs, f);
}
/** Vrai si Claude Code n'a plus le transcript de la session : `--resume` échouerait. */
export const sessionAbsente = (e, env) => transcriptDeSession(e, env) === null;

/** Vrai si --reponse trouverait encore le worktree et la session du run (les deux motifs de `refusDisparu`) ; `transcripts` : comme là. */
export const reprenable = (e, transcripts) => existsSync(e.worktree) && !(transcripts && sessionAbsente(e, transcripts));

/** La branche du run tant qu'elle porte un travail qu'un run neuf n'aurait pas ; null quand git la dit retirée ou déjà là. Un dépôt illisible la garde. */
function brancheDue(e) {
  if (!e.branche) return null;
  const r = gitSpawnSync(['for-each-ref', '--no-merged=HEAD', `refs/heads/${e.branche}`], { cwd: e.repo, encoding: 'utf8' });
  return r.status === 0 && !r.stdout.trim() ? null : e.branche;
}

/** Comment reprendre `branche` dans un run neuf (L1328). Les commits un par un : le run et la porte lisent leurs messages (sous-tâches déclarées, reverts
 * visés par leur titre, lignes Analyse-), qu'un squash réécrit. Sans commit de fusion : le rebase avant la porte l'aplatirait et rouvrirait les conflits que la
 * session vient de résoudre (sur un lot sous contrat, celui du contrat). Un commit vide se garde : passé, un revert laisserait close la sous-tâche qu'il
 * annule ; le report du moteur le reprend (src/lead/moteur-conflits.ts). */
const commentReprendre = (branche) => `git merge --ff-only ${branche}, ou, si git le refuse, git cherry-pick --no-merges --allow-empty HEAD..${branche} ; `
  + 'un commit que git dit vide, après un conflit ou non, se garde, jamais de --skip : GIT_EDITOR=true git commit --allow-empty puis git cherry-pick --continue ; '
  + 'ni squash ni commit de fusion, le run lit les déclarations et les reverts commit par commit';

/** La commande d'un run neuf sur la même demande, sur une ligne et collable telle quelle : la demande, parfois longue, est relue dans l'état du run.
 * Le run neuf part de la cible : son brief nomme la branche du travail déjà fait, à reprendre d'abord. Cette demande sera relue à son tour si
 * le run neuf est perdu : les branches s'y ajoutent, et la dernière porte d'ordinaire le travail des précédentes. */
function commandeNeuve(e, texte, pieces) {
  const branche = brancheDue(e);
  const deja = branche ? [cite(`Le travail déjà fait est sur la branche ${branche} : reprends-le d'abord (${commentReprendre(branche)}). `
    + 'Une autre branche nommée avant elle n\'est à reprendre que si son travail n\'y est pas.')] : [];
  const demande = `"$(node -p 'JSON.parse(fs.readFileSync(process.argv[1], "utf8")).demande' ${cite(e.fichier)})"`;
  // Une référence du dépôt est notée dans l'ancien worktree (aiguillage) : son double dans le dépôt, jamais une version qui part avec ce worktree
  const auDepot = (p) => (p.startsWith(`${e.worktree}/`) ? join(e.repo, relative(e.worktree, p)) : p);
  const gardees = (e.pieces ?? []).map(auDepot).filter((p) => isAbsolute(p) && existsSync(p));
  // --demande-humaine inscrit la demande mot pour mot au registre : la revue n'y entre pas (refusDisparu le dit)
  return ['cadence run', demande, ...(e.registre === 'humaine' ? [] : [...deja, cite(`Revue du lot : ${texte.replace(/[\r\n]+/g, ' ')}`)]), ...(e.lot ? [`--lot ${cite(e.lot)}${optionAvec(e)}`] : []),
    ...(e.registre === 'humaine' ? ['--demande-humaine'] : e.registre ? [`--registre ${cite(e.registre)}`] : []), ...(e.sans_integration ? ['--sans-integration'] : []),
    ...[...new Set([...gardees, ...pieces])].map((p) => `--piece ${cite(p)}`)].join(' ');
}

/**
 * Lève quand le worktree ou la session du run n'existe plus, avant toute écriture (refusReponse, scripts/environnement-run.mjs) ; l'erreur porte
 * `codeSortie`. `o.transcripts` : l'environnement où chercher la session, null quand elle est simulée (exécuteur injecté par un test : aucun transcript).
 */
export function refusDisparu(e, o) {
  const quoi = !existsSync(e.worktree) ? `son worktree n'existe plus (${e.worktree})`
    : o.transcripts && sessionAbsente(e, o.transcripts) ? `sa session n'existe plus (${e.session || 'aucune notée dans son état'} : transcript introuvable dans ${dossierTranscripts(o.transcripts)})` : '';
  if (!quoi) return;
  const branche = brancheDue(e);
  throw Object.assign(new Error(`cadence run : ${e.id} ne peut pas être repris, ${quoi} ; rien n'est modifié ; lance un run neuf${e.registre === 'humaine'
    ? ` (ton texte n'y est pas : --demande-humaine inscrit la demande mot pour mot ; mets-le dans une pièce${branche ? `, avec « ${commentReprendre(branche)} » pour reprendre le travail déjà fait` : ''})` : ''} : `
    + commandeNeuve(e, o.texte, o.pieces ?? [])), { codeSortie: CODE_REPRISE_IMPOSSIBLE });
}

const sous = (dossier, f) => !`${relative(dossier, f)}/`.startsWith('../');

/**
 * Copie les pièces (fichiers absolus) dans `<worktree>.revue/<n>/` : rien n'entre dans le worktree, où un fichier non suivi rendrait le run
 * « sans-commit » ; `--purger` retire ce dossier avec le run. Les figures qu'une pièce cite sous son dossier la suivent ; une figure d'ailleurs reste lue où
 * elle est, sauf donnée aussi en pièce. Chaque fichier n'est copié qu'une fois : les pièces d'une même arborescence partagent un `<n>` et gardent leurs
 * chemins relatifs (les liens des documents tiennent), deux arborescences ou deux reprises ne s'écrasent pas. Les copies s'ajoutent à `e.pieces` (hook de
 * lecture) et leurs tailles, figures comprises, à `e.pieces_octets` (cadence inspect) ; rend leurs chemins.
 */
export function copierPieces(e, pieces) {
  if (!pieces.length) return [];
  const figures = pieces.flatMap((p) => figuresCitees(p).map((f) => ({ f, suit: sous(dirname(p), f) })));
  const aCopier = [...new Set([...pieces, ...figures.filter((x) => x.suit).map((x) => x.f)])];
  const ailleurs = figures.map((x) => x.f).filter((f) => !aCopier.includes(f));
  const racine = `${e.worktree}.revue`, hauts = aCopier.map((f) => dirname(f)).sort((a, b) => a.length - b.length), numeros = new Map(), copie = new Map();
  let n = existsSync(racine) ? Math.max(0, ...readdirSync(racine).map(Number).filter(Number.isInteger)) : 0;
  for (const f of aCopier) {
    const haut = hauts.find((d) => sous(d, f));
    if (!numeros.has(haut)) numeros.set(haut, String(++n));
    copie.set(f, join(racine, numeros.get(haut), relative(haut, f)));
  }
  try {
    for (const [f, c] of copie) {
      mkdirSync(dirname(c), { recursive: true });
      copyFileSync(f, c);
    }
  } catch (x) {
    for (const d of numeros.values()) rmSync(join(racine, d), { recursive: true, force: true });
    throw x;
  }
  const copies = [...new Set([...pieces.map((p) => copie.get(p)), ...ailleurs])];
  e.pieces = [...(e.pieces ?? []), ...copies];
  e.pieces_octets = { ...e.pieces_octets, ...lecture(e.mode, copies).pieces_octets };
  return copies;
}

/** Un état d'avant L1389 n'a pas `doc_analyse` : la doc s'y reconnaît aux places où cadence s'installe, copie en service (`releases/<sha12>`) ou paquet npm
 * (global, ou porté sur une autre machine). */
const DOC_D_UNE_COPIE = /\/(?:releases\/[0-9a-f]{12}|node_modules\/@sylad\/cadence)\/docs\/analyse\.md$/;
/**
 * L1389 : la doc de cadence analyse, jointe au lancement, est lue dans la copie de cadence d'alors. Un run en pause sur une question ne tient aucune copie
 * (aucun processus) : reprise après des mises en service, la copie a pu partir, et le hook de lecture refusait toute écriture, faute d'un fichier que
 * personne ne peut plus lire. Remplace dans `e` ce chemin disparu par `doc`, la même page de la copie qui reprend, et le dit par `out`. Toute autre pièce
 * disparue reste : elle n'est pas à cadence.
 */
export function relierDocAnalyse(e, out, doc = DOC_ANALYSE) {
  const partie = (e.pieces ?? []).find((p) => (e.doc_analyse ? p === e.doc_analyse : DOC_D_UNE_COPIE.test(p)) && p !== doc && !existsSync(p));
  if (!partie) return;
  e.doc_analyse = doc;
  e.pieces = [...new Set(e.pieces.map((p) => (p === partie ? doc : p)))];
  if (e.pieces_octets) {
    e.pieces_octets = { ...e.pieces_octets, ...lecture(e.mode, [doc]).pieces_octets };
    delete e.pieces_octets[partie];
  }
  out(`cadence run ${e.id} : la copie de cadence du lancement n'est plus là (${dirname(dirname(partie))}) ; `
    + `la session reprend avec la copie actuelle, et relira ${doc} avant d'écrire`);
}

/** Une reprise est la correction d'une revue d'après l'état du run (champ fixe), jamais d'après le texte : fini sans intégration, ou rendu avec une pièce
 * jointe (une passe de correction coupée ou rouge). Un run en `attente` a posé une question : une pièce y accompagne la réponse. */
export const estRevue = (e, pieces) => e.etat === 'fini-sans-integration' || (pieces.length > 0 && e.etat !== 'attente');

/** Le texte envoyé à la session reprise ; `copies` : les pièces copiées ; à appeler avant que l'état repasse « en-cours ». */
export function texteDeReprise(e, texte, copies) {
  const lire = copies.length ? `\n\nÀ lire en entier avant toute écriture :\n${copies.map((p) => `- ${p}`).join('\n')}` : '';
  if (!estRevue(e, copies)) return `Réponse de Sylvain : ${texte}${lire}`;
  const contrat = e.contrat && e.lot ? ` Le contrat du lot (.cadence/contrats/${e.lot}.json) reste dû : mets à jour les preuves que ta correction déplace.` : '';
  return `Revue du lot : corrige les seuls défauts majeurs, dans ce même dossier, puis commite ; les règles de ta demande tiennent toujours.${contrat}\n\n${texte}${lire}`;
}
