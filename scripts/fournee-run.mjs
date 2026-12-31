// L1346 (D-149, D-140) : la fournée d'un run, les lots qu'il porte dans une seule session (`cadence run "<demande>" --lot L1 --avec L2,L3`). Le porteur
// (`lot` de l'état) reste ce qu'il était : la maquette, les Nouveautés, l'escalade et le coût du lot le suivent. `lots` dit tous les lots, porteur en
// premier ; il n'est écrit que pour une fournée. Un état sans `lots` (run d'un seul lot, version d'avant) se lit par `lotsDuRun` comme avant.
// JavaScript sans dépendance de src/, comme scripts/lot-du-plan.mjs : src et v2 l'importent hors de leur rootDir ; sa déclaration est fournee-run.d.mts.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';
import { lireLots, lotEtTache } from './lot-du-plan.mjs';
import { depotPrincipal } from './runs-du-lot.mjs';

const texte = (v) => typeof v === 'string' && v !== '';
const echappe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ouvert = (status) => status === 'todo' || status === 'doing';

/** Les lots qu'un run porte, lus dans son état (ou une mention de lui) : `lots`, sinon son seul `lot`, sinon aucun. Un `lots` mal formé est ignoré. */
export function lotsDuRun(e) {
  const lots = Array.isArray(e?.lots) ? [...new Set(e.lots.filter(texte))] : [];
  if (!texte(e?.lot)) return lots;
  return [e.lot, ...lots.filter((l) => l !== e.lot)];
}

/** Le champ `lots` à recopier d'un état ou d'une mention ; rien pour un run d'un seul lot, dont l'enregistrement reste celui d'avant. */
export function champLots(e) {
  const lots = lotsDuRun(e);
  return lots.length > 1 ? { lots } : {};
}

/** « L1 », ou « L1 + 2 (L2, L3) » pour une fournée ; '' sans lot. */
export function lotsDits(e) {
  const [porteur, ...autres] = lotsDuRun(e);
  return autres.length ? `${porteur} + ${autres.length} (${autres.join(', ')})` : porteur ?? '';
}

/** Ce que la liste des runs ajoute à la ligne d'une fournée ; '' pour un run d'un seul lot, dont la ligne reste celle d'avant. */
export const fourneeDite = (e) => (champLots(e).lots ? lotsDits(e) : '');

/** L'option d'une commande conseillée qui relance la même fournée : « --avec L2,L3 », '' pour un seul lot. Les ids du plan n'ont ni espace ni guillemet. */
export function optionAvec(e) {
  const autres = lotsDuRun(e).slice(1);
  return autres.length ? ` --avec ${autres.join(',')}` : '';
}

/** Ce que `--avec` ajoute au porteur : la fournée, porteur en premier, sans doublon ; undefined sans `--avec`. Une valeur vide est refusée avant (`refusAvec`). */
export function lireAvec(lot, avec) {
  if (avec === undefined) return undefined;
  return [...new Set([...(lot ? [lot] : []), ...avec.split(',').map((x) => x.trim())])];
}

/** Vrai quand `message` cite le lot `id` en identifiant entier, ou une de ses sous-tâches : « feat(L11): … » cite L11, jamais L1 ni L118 ; « beta:L11 » est le lot d'un autre projet. */
export const citeLot = (message, id) =>
  new RegExp(`(?<![\\p{L}\\p{N}_/.:-])${echappe(id)}(?:/[\\p{L}\\p{N}_-]+)?(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}_])`, 'u').test(message);

/** Les ids hors de la fournée dans la portée d'un message (« feat(L1,L9): … » : L9), de la même forme que ceux du run ; [] pour un run d'un seul lot. */
export function lotsHorsFournee(message, lots) {
  const portee = /^[^\s(:]+\(([^)]*)\)/.exec(message)?.[1], porteur = lots[0] ?? '';
  const prefixe = porteur.slice(0, [...porteur].findLastIndex((c) => !/\d/.test(c)) + 1); // « L » de L1346, « E-NC » de E-NC1
  if (lots.length < 2 || !portee || !prefixe || prefixe === porteur) return [];
  const forme = new RegExp(`^${echappe(prefixe)}\\d+$`);
  return portee.split(',').map((x) => x.trim().split('/')[0]).filter((x) => forme.test(x) && !lots.some((l) => l.split('/')[0] === x));
}

/** Les runs vivants de cette machine dans ce dépôt (en session, ou en attente du quota) : l'inscription du registre, l'état, le verrou d'un processus vivant. */
function runsVivants(repo, { registre, occupant, sauf }) {
  const lire = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
  let noms;
  try { noms = readdirSync(registre).filter((n) => n.endsWith('.json')); } catch { return []; }
  const principal = depotPrincipal(repo);
  return noms.sort().flatMap((n) => {
    const fichier = lire(join(registre, n))?.fichier;
    if (!texte(fichier) || !occupant(fichier.replace(/\.json$/, '.verrou'))) return [];
    const e = lire(fichier);
    return e && e.id !== sauf && depotPrincipal(e.depot ?? e.repo) === principal ? [e] : [];
  });
}

/** Pourquoi ce lot ne part pas dans la fournée, ou null : absent du plan, clos, abandonné, déjà porté par un run vivant, dépendance ouverte hors d'elle. */
function refusDuLot(id, fournee, lire, vivants) {
  const vu = lotEtTache(lire, id);
  if (!vu || (vu.tache && id !== fournee[0])) return `${id} n'est pas un lot du plan`;
  const { lot, tache } = vu, status = tache?.status ?? lot.status;
  if (!ouvert(lot.status) || !ouvert(status)) return `${id} est ${(ouvert(lot.status) ? status : lot.status) === 'dropped' ? 'abandonné (dropped)' : 'clos (done)'} au plan`;
  const run = vivants.find((e) => lotsDuRun(e).some((l) => l === id || lotEtTache(lire, l)?.lot.id === lot.id));
  if (run) return `${id} est déjà porté par le run ${run.id}, vivant (${lotsDits(run)})`;
  const dep = (lot.after ?? []).find((d) => {
    const x = lotEtTache(lire, d);
    return x && ouvert(x.tache?.status ?? x.lot.status) && !fournee.includes(x.lot.id);
  });
  return dep ? `${id} dépend de ${dep}, encore ouvert et hors de la fournée` : null;
}

/**
 * Le refus d'un `--avec` avant tout lancement, une ligne qui nomme le lot, ou null. Le plan et les runs vivants sont lus à cet instant ; un plan illisible
 * refuse (rien ne peut être vérifié). `o.registre` : le dossier runs/ du registre des vivants ; `o.occupant(verrou)` : son porteur vivant ; `o.sauf` :
 * l'id de ce run. Un run d'une autre machine n'est pas au registre local : le tirage et le moteur, qui interrogent les machines, le voient.
 */
export function refusFournee(fournee, repo, o) {
  const dit = (m) => `cadence run : --avec refusé : ${m} (L1346)`;
  const { lots, erreur } = lireLots(repo, o.raf);
  if (erreur) return dit(`plan illisible, ${fournee.join(', ')} non vérifiés : ${erreur}`);
  const parId = new Map(lots.map((l) => [l.id, l])), vivants = runsVivants(repo, o);
  for (const id of fournee) {
    const r = refusDuLot(id, fournee, (x) => parId.get(x), vivants);
    if (r) return dit(r);
  }
  return null;
}

/** La garde de `cadence run` : lève le refus de `refusFournee` avec le code de sortie 2 ; rien sans fournée. */
export function garderFournee(fournee, repo, o) {
  const refus = fournee && refusFournee(fournee, repo, o);
  if (refus) throw Object.assign(new Error(refus), { codeSortie: 2 });
}

/** La phrase du brief qui dit le ou les lots du run ; `type` : celui du commit donné en exemple. Lue par scripts/respect-consignes.mjs (`lotsDuBrief`). */
export function phraseLots(e, type) {
  const lots = lotsDuRun(e);
  if (!lots.length) return '';
  if (lots.length === 1) return `Lot du plan : ${lots[0]}. Cite-le dans chaque message de commit, selon les conventions de commit du dépôt (par exemple ${type}(${lots[0]}): …).\n\n`;
  return `Lots du plan : ${lots.join(', ')}. Fais un commit par lot, dont le message cite l'id de ce lot, selon les conventions de commit du dépôt (par exemple `
    + `${type}(${lots[1]}): …) ; aucun commit ne porte l'id d'un lot hors de cette liste, et la fin du run nomme les lots sans commit.\n\n`;
}

const PHRASE = /Lots? du plan : ([^\s,]+(?:, [^\s,]+)*)\. (?:Cite-le dans chaque message de commit|Fais un commit par lot)/;
/** Les lots que le brief d'une session lui donne (`phraseLots`) ; [] sans lot. */
export const lotsDuBrief = (brief) => PHRASE.exec(brief)?.[1].split(', ') ?? [];

/** Le titre et les notes de chaque lot d'une fournée, lus au plan, à la suite de `phraseLots` ; '' pour un seul lot. */
export function detailLots(e, repo, raf) {
  const lots = lotsDuRun(e);
  if (lots.length < 2) return '';
  const lu = lireLots(repo, raf), parId = new Map(lu.lots.map((l) => [l.id, l]));
  if (lu.erreur) return `Titres et notes des lots non lus au plan (${lu.erreur}) : lis-les dans le plan du dépôt.\n\n`;
  const bloc = (id) => {
    const vu = lotEtTache((x) => parId.get(x), id);
    const notes = (vu?.lot.notes ?? []).map((n) => `- ${n.date} : ${n.text.replace(/\n/g, '\n  ')}`);
    return `### ${id} : ${vu ? vu.tache?.title ?? vu.lot.title : 'absent du plan'}\n${notes.length ? notes.join('\n') : 'Aucune note.'}`;
  };
  return `Les lots de ce run, tels que le plan les dit :\n\n${lots.map(bloc).join('\n\n')}\n\n`;
}

const EN_ATTENTE = ['attente', 'quota']; // le run n'est pas fini : ses commits viendront
/**
 * Pose `e.lots_sans_commit` : les lots de la fournée qu'aucun commit du run (`depuis..HEAD` dans son worktree) ne cite. Un commit qui ne touche que les
 * contrats (celui que cadence fait au lancement) n'est pas un travail. Commits illisibles : null, dit tel quel. Rien pour un run d'un seul lot.
 */
export function noterLotsSansCommit(e, depuis) {
  delete e.lots_sans_commit;
  const lots = champLots(e).lots;
  if (!lots || EN_ATTENTE.includes(e.etat)) return e;
  const r = gitSpawnSync(['log', '-z', '--format=%B', `${depuis}..HEAD`, '--', '.', ':(exclude).cadence/contrats'], { cwd: e.worktree, encoding: 'utf8', maxBuffer: 1 << 30 });
  const messages = r.status === 0 ? r.stdout.split('\0') : null;
  e.lots_sans_commit = messages && lots.filter((id) => !messages.some((m) => citeLot(m, id)));
  return e;
}

/** La ligne de fin d'une fournée ; [] pour un run d'un seul lot, ou qui attend encore (question, quota). */
export function lignesLots(e) {
  if (e.lots_sans_commit === undefined) return [];
  if (e.lots_sans_commit === null) return [`lots du run : ${lotsDits(e)} — ⚠ commits illisibles, lots sans commit inconnus`];
  return [`lots du run : ${lotsDits(e)} — ${e.lots_sans_commit.length ? `⚠ sans commit : ${e.lots_sans_commit.join(', ')}` : 'chacun a son commit'}`];
}

/** L'aide de `--avec`, dans AIDE_RUN (v2/src/run/cli.ts). */
export const AIDE_AVEC = `  --avec L2,L3 (L1346) : les lots que ce run porte avec celui de --lot, faits dans la même session, un commit par lot ; l'état le dit (lots, porteur en premier),
           chaque lot est tenu tant que le run vit (ni tiré, ni lancé, ses uses: et ses fichiers aussi), --liste écrit « L1 + 2 (L2, L3) », la fin nomme les lots
           sans commit ; refusé (code 2) sans --lot, avec --reponse ou --relire (un run repris garde ses lots), ou pour un lot absent du plan, clos, abandonné,
           déjà porté par un run vivant de cette machine, ou dont une dépendance ouverte n'est pas dans la liste`;
