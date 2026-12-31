// L1346 (D-149, D-140) : la fournée d'un run, les lots qu'il porte dans une seule session (`cadence run "<demande>" --lot L1 --avec L2,L3`). Le porteur
// (`lot` de l'état) reste ce qu'il était : la maquette, les Nouveautés, l'escalade et le coût du lot le suivent. `lots` dit tous les lots, porteur en
// premier ; il n'est écrit que pour une fournée. Un état sans `lots` (run d'un seul lot, version d'avant) se lit par `lotsDuRun` comme avant.
// JavaScript sans dépendance de src/, comme scripts/lot-du-plan.mjs : src et v2 l'importent hors de leur rootDir ; sa déclaration est fournee-run.d.mts.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gitSpawnSync } from './git-tampon.mjs';
import { lireLots, lotEtTache } from './lot-du-plan.mjs';
import { depotPrincipal, runsDuDepot } from './runs-du-lot.mjs';
import { subjectRefs } from './refs-du-sujet.mjs';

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

/** Les ids `source` cités entiers, sous-tâche comprise : « feat(L11): … » cite L11, jamais L1 ni L118 ; « beta:L11 » est le lot d'un autre projet. */
const idsEntiers = (source, drapeaux) => new RegExp(`(?<![\\p{L}\\p{N}_/.:-])(?:${source})(?:/[\\p{L}\\p{N}_-]+)?(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}_])`, drapeaux);

/** Vrai quand `message` cite le lot `id` en identifiant entier, ou une de ses sous-tâches. */
export const citeLot = (message, id) => idsEntiers(echappe(id), 'u').test(message);

/**
 * Les ids que désigne le SUJET d'un message (son premier paragraphe), par la règle de `raf commits` (scripts/refs-du-sujet.mjs) : ceux de la fournée et ceux
 * de même forme (« L1308 » à côté de L1307, « AB-2 » à côté de AB-1). Un id cité en passant ou dans le corps n'est pas désigné.
 */
function lotsDesignes(message, lots) {
  const formes = lots.flatMap((id) => {
    const lot = id.split('/')[0];
    const prefixe = lot.slice(0, [...lot].findLastIndex((c) => !/\d/.test(c)) + 1); // « L » de L1346, « E-NC » de E-NC1
    return prefixe && prefixe !== lot ? [echappe(id), `${echappe(prefixe)}\\d+`] : [echappe(id)];
  });
  const sujet = message.trim().split(/\n[ \t]*\n/)[0].replace(/\n/g, ' '), ids = idsEntiers(formes.join('|'), 'gu');
  return subjectRefs(sujet, (texteLu) => [...texteLu.matchAll(ids)].map((m) => m[0])).refs;
}

/** `ref` est le lot `lot`, ou une de ses sous-tâches. */
const dedans = (ref, lot) => ref === lot || ref.startsWith(`${lot}/`);

/** Le message d'un commit convient-il aux lots du run ? Un seul lot : il le cite. Une fournée : son sujet désigne un de ses lots, et aucun hors d'elle. */
export function commitConforme(message, lots) {
  if (lots.length < 2) return lots.some((l) => citeLot(message, l));
  const designes = lotsDesignes(message, lots);
  return designes.length > 0 && designes.every((x) => lots.some((l) => dedans(x, l)));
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

const REPRENABLES = ['en-cours', 'attente', 'quota']; // le run n'est pas fini : vivant, ou arrêté et repris par --reponse
/**
 * Les lots dont ce run est un run (L1346) : le porteur, et ceux de sa fournée, sauf un passager que le run fini a laissé sans commit (il reste à faire).
 * Un run qui se reprend les porte tous : un `lots_sans_commit` d'avant sa reprise ne dit rien de sa fin.
 */
export function lotsJoues(e) {
  const sans = !REPRENABLES.includes(e.etat) && Array.isArray(e.lots_sans_commit) ? e.lots_sans_commit : [];
  return lotsDuRun(e).filter((l) => l === e.lot || !sans.includes(l));
}

/** Les runs arrêtés qui portent encore leurs lots : le dernier run d'un lot (règle de `lastRunByLot`, src/perf/perf-runs.ts), ni fini ni clos, que
 * `reprenable(e)` dit encore repris par --reponse (worktree et session là : sinon la reprise conseille un run neuf, qui doit passer). Rend id de lot → run. */
function runsArretes(repo, { reprenable, sauf }) {
  const runs = runsDuDepot(join(dirname(repo), '.cadence-run'), repo).filter((e) => e.id !== sauf && texte(e.debut)).sort((a, z) => Date.parse(a.debut) - Date.parse(z.debut));
  const derniers = new Map(runs.flatMap((e) => lotsJoues(e).map((l) => [l, e]))); // le plus récent gagne
  return new Map([...derniers].filter(([, e]) => REPRENABLES.includes(e.etat) && !e.clos && texte(e.worktree) && reprenable(e)));
}

/** Pourquoi un run tient ce lot, ou null : vivant, ou arrêté et à reprendre ; `est(l)` : `l` est ce lot (ou une de ses tâches). */
function refusPorte(id, est, vivants, arretes) {
  const vif = vivants.find((e) => lotsDuRun(e).some(est));
  if (vif) return `${id} est déjà porté par le run ${vif.id}, vivant (${lotsDits(vif)})`;
  const e = [...arretes].find(([l]) => est(l))?.[1];
  return e ? `${id} est encore porté par le run ${e.id}, en ${e.etat} (${lotsDits(e)}) : cadence run --reponse ${e.id} "<réponse>" le reprend, `
    + `cadence run --clore ${e.id} --abandon "<raison>" le clôt` : null;
}

/** Pourquoi ce lot ne part pas dans la fournée, ou null : absent du plan, clos, abandonné, porté par un run, dépendance ouverte hors d'elle. */
function refusDuLot(id, fournee, lire, vivants, arretes) {
  const vu = lotEtTache(lire, id);
  if (!vu || (vu.tache && id !== fournee[0])) return `${id} n'est pas un lot du plan`;
  const { lot, tache } = vu, status = tache?.status ?? lot.status;
  if (!ouvert(lot.status) || !ouvert(status)) return `${id} est ${(ouvert(lot.status) ? status : lot.status) === 'dropped' ? 'abandonné (dropped)' : 'clos (done)'} au plan`;
  const porte = refusPorte(id, (l) => l === id || lotEtTache(lire, l)?.lot.id === lot.id, vivants, arretes);
  if (porte) return porte;
  const dep = (lot.after ?? []).find((d) => {
    const x = lotEtTache(lire, d);
    return x && ouvert(x.tache?.status ?? x.lot.status) && !fournee.includes(x.lot.id);
  });
  return dep ? `${id} dépend de ${dep}, encore ouvert et hors de la fournée` : null;
}

/**
 * Le refus d'un `--avec` avant tout lancement, une ligne qui nomme le lot, ou null. Le plan et les runs vivants sont lus à cet instant ; un plan illisible
 * refuse (rien ne peut être vérifié). `o.registre` : le dossier runs/ du registre des vivants ; `o.occupant(verrou)` : son porteur vivant ; `o.sauf` :
 * l'id de ce run ; `o.reprenable(e)` : un run arrêté se reprend encore (scripts/reponse-revue.mjs). Un run d'une autre machine n'est pas au registre local : le tirage et le moteur, qui interrogent les machines, le voient.
 */
export function refusFournee(fournee, repo, o) {
  const dit = (m) => `cadence run : --avec refusé : ${m} (L1346)`;
  const { lots, erreur } = lireLots(repo, o.raf);
  if (erreur) return dit(`plan illisible, ${fournee.join(', ')} non vérifiés : ${erreur}`);
  const parId = new Map(lots.map((l) => [l.id, l])), vivants = runsVivants(repo, o), arretes = runsArretes(repo, o);
  for (const id of fournee) {
    const r = refusDuLot(id, fournee, (x) => parId.get(x), vivants, arretes);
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
  return `Lots du plan : ${lots.join(', ')}. Fais un commit par lot, dont le sujet cite l'id de ce lot, selon les conventions de commit du dépôt (par exemple `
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

/**
 * Pose `e.lots_sans_commit` : les lots de la fournée qu'aucun sujet de commit du run (`depuis..HEAD` dans son worktree) ne désigne. Un commit qui ne touche que les
 * contrats (celui que cadence fait au lancement) n'est pas un travail. Commits illisibles : null, dit tel quel. Rien pour un run d'un seul lot. Un lot vu une fois avec un commit dans ce run le
 * reste : repris après que sa branche a été livrée à la main, le run ne la voit plus dans `depuis..HEAD`. La note survit donc à une question ou au quota.
 */
export function noterLotsSansCommit(e, depuis) {
  const lots = champLots(e).lots, avant = e.lots_sans_commit;
  if (!lots || e.etat === 'attente' || e.etat === 'quota') return e; // « en-cours » : l'intégration vient de se faire, la fin l'écrira
  const r = gitSpawnSync(['log', '-z', '--format=%B', `${depuis}..HEAD`, '--', '.', ':(exclude).cadence/contrats'], { cwd: e.worktree, encoding: 'utf8', maxBuffer: 1 << 30 });
  const designes = r.status === 0 ? r.stdout.split('\0').flatMap((m) => lotsDesignes(m, lots)) : null;
  e.lots_sans_commit = designes && (avant ?? lots).filter((id) => !designes.some((x) => dedans(x, id)));
  return e;
}

/** La ligne de fin d'une fournée ; [] pour un run d'un seul lot, ou qui attend encore (question, quota). */
export function lignesLots(e) {
  if (e.lots_sans_commit === undefined || REPRENABLES.includes(e.etat)) return [];
  if (e.lots_sans_commit === null) return [`lots du run : ${lotsDits(e)} — ⚠ commits illisibles, lots sans commit inconnus`];
  return [`lots du run : ${lotsDits(e)} — ${e.lots_sans_commit.length ? `⚠ sans commit : ${e.lots_sans_commit.join(', ')}` : 'chacun a son commit'}`];
}

/** L'aide de `--avec`, dans AIDE_RUN (v2/src/run/cli.ts). */
export const AIDE_AVEC = `  --avec L2,L3 (L1346) : les lots que ce run porte avec celui de --lot, faits dans la même session, un commit par lot ; l'état le dit (lots, porteur en premier),
           chaque lot est tenu tant que le run vit (ni tiré, ni lancé, ses uses: et ses fichiers aussi), --liste écrit « L1 + 2 (L2, L3) », la fin nomme les lots
           sans commit ; refusé (code 2) sans --lot, avec --reponse ou --relire (un run repris garde ses lots), ou pour un lot absent du plan, clos, abandonné,
           porté par un run de cette machine, vivant ou à reprendre (--reponse), ou dont une dépendance ouverte n'est pas dans la liste`;
