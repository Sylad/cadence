// L1322 : le contrat du lot commité sans la demande (`run.privateContract: true` de cadence.yaml, dépôt partagé). Le fichier commité ne garde que ce qui
// sert au contrôle (numéros, sources, rendus) et l'empreinte du contrat entier ; celui-ci (demande, textes, citations, ⚠) reste dans une copie locale sous
// `<git-common-dir>/cadence/contrats/`, commune aux worktrees du clone et jamais commitée. L'empreinte nomme la copie : deux contrats du même lot ont deux
// copies, et une copie changée ou absente se voit. Ce qui n'est pas sûrement étranger à la demande n'est pas commité.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { gitSpawnSync } from './git-tampon.mjs';
import { lireContratPrive } from './regeneration.mjs';

/** Le texte comparé : casse, espaces, guillemets et apostrophes typographiques, ponctuation de bord. Deux citations qui ne diffèrent que par là sont la même. */
export function normaliser(s) {
  const t = String(s ?? '').normalize('NFKC').toLowerCase().replace(/\\"/g, '"').replace(/[‘’ʼ`]/g, "'").replace(/[«»“”„"]/g, ' ').replace(/…/g, '...')
    .replace(/\s+/g, ' ');
  const bord = (c) => " .,;:!?'—–-".includes(c);
  let i = 0, j = t.length;
  while (i < j && bord(t[i])) i++;
  while (j > i && bord(t[j - 1])) j--;
  return t.slice(i, j);
}

/** En dessous, un bout de texte est un mot (« plan », « notes »), pas une phrase. */
const PHRASE_MIN = 12;
/** Les phrases d'une demande, sans ces bouts. */
export const phrasesDe = (demande) => demande.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter((s) => normaliser(s).length >= PHRASE_MIN);

/** `run.privateContract` du cadence.yaml de `dossier` ; faux sans fichier ni clé, une autre forme que true ou false lève. */
export function reglagePrive(dossier) {
  const f = join(dossier, 'cadence.yaml');
  return existsSync(f) && lireContratPrive(parse(readFileSync(f, 'utf8'))?.run, 'cadence.yaml');
}

/** Un contrat commité sans la demande : il porte l'empreinte de sa copie locale. */
export const estPrive = (c) => typeof c?.empreinte === 'string';

/** Ce que la copie locale garde : le contrat entier sans ses rendus, qui restent dans le fichier commité. */
const entier = (c) => ({ lot: c.lot, demande: c.demande ?? '',
  points: c.points.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'rendu'))), alertes: Array.isArray(c.alertes) ? c.alertes : [] });
const empreinteDe = (e) => createHash('sha256').update(JSON.stringify(e)).digest('hex').slice(0, 32);

function fichierCopie(cwd, lot, empreinte) {
  const commun = gitSpawnSync(['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8' }).stdout.trim();
  return join(resolve(cwd, commun), 'cadence', 'contrats', `${lot}-${empreinte}.json`);
}

/** Écrit la copie locale d'un contrat entier et rend son empreinte et son chemin. */
export function garderCopie(cwd, contrat) {
  const e = entier(contrat), empreinte = empreinteDe(e), f = fichierCopie(cwd, contrat.lot, empreinte), tmp = `${f}.${process.pid}.tmp`;
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(tmp, `${JSON.stringify(e, null, 2)}\n`); renameSync(tmp, f);
  return { empreinte, copie: f };
}

/** La copie locale de cette empreinte ; null si elle manque ou n'est plus celle qui a été écrite. */
function lireCopie(cwd, lot, empreinte) {
  if (!/^[0-9a-f]{32}$/.test(empreinte)) return null;
  try {
    const e = JSON.parse(readFileSync(fichierCopie(cwd, lot, empreinte), 'utf8'));
    return empreinteDe(e) === empreinte ? e : null;
  } catch { return null; }
}

/** Le contrat entier (demande, textes, citations) avec les rendus du fichier commité `c`. `secours` : l'instantané du run, quand la copie a disparu pendant
 * le run. Rend null quand ni l'un ni l'autre ne donne le texte. */
export function completer(cwd, lot, c, secours) {
  const empreinte = secours?.empreinte ?? c.empreinte, e = lireCopie(cwd, lot, empreinte) ?? secours;
  if (!e) return null;
  const rendus = new Map((Array.isArray(c.points) ? c.points : []).map((p) => [p?.n, p?.rendu ?? null]));
  const points = e.points.map((p) => ({ ...p, rendu: rendus.get(p.n) ?? null }));
  return { lot, demande: e.demande, points, alertes: e.alertes ?? [], empreinte };
}

/** Le contrat commité d'une relance, entier ; null si son texte n'est pas dans ce clone ou si ses points ne sont pas ceux de la copie. */
export function relire(cwd, lot, c) {
  const e = completer(cwd, lot, c);
  return e && e.points.length === c.points.length && e.points.every((p, i) => p.n === c.points[i]?.n) ? e : null;
}

/** `texte` est un extrait de la demande, ou en contient une phrase. */
function citeLaDemande(texte, demande) {
  const t = normaliser(texte);
  return t.length >= PHRASE_MIN && (normaliser(demande).includes(t) || phrasesDe(demande).some((s) => t.includes(normaliser(s))));
}

/** Un point tel qu'il est commité : entier quand il vient du plan ou d'une pièce et ne reprend rien de la demande ; sinon son numéro et sa source. */
function pointCommis(p, demande) {
  const { n, texte, source, ou, citation } = p, sure = p.citation_verifiee !== false;
  if (source !== 'demande' && sure && ![texte, ou, citation].some((x) => citeLaDemande(x, demande))) return { n, texte, source, ou, citation };
  return { n, ...(source === 'demande' || source === 'plan' ? { source } : {}) };
}
/** Les points commités d'un contrat entier, sans leurs rendus : ce que le contrôle de fin attend. */
export const pointsCommis = (c) => c.points.map((p) => pointCommis(p, c.demande ?? ''));
/** Le fichier commité d'un contrat privé. */
export const contratCommis = (c, empreinte) => ({ lot: c.lot, empreinte,
  points: pointsCommis(c).map((p, i) => ({ ...p, rendu: c.points[i].rendu ?? null })) });

/** En dessous, un extrait commun à la demande et à une raison est un tour de phrase (« avant l'intégration »), pas une recopie. */
const RECOPIE_MIN = 25;
/** Ce qu'un rendu dit librement d'un champ : tout, sauf le chemin de la preuve (une citation peut être un chemin). */
function texteDuChamp([k, v]) {
  if (typeof v !== 'string') return JSON.stringify(v);
  return k === 'preuve' ? v.trim().replace(/^\S+/, '') : v;
}
const texteDuRendu = (r) => normaliser(Object.entries(r && typeof r === 'object' ? r : {}).map(texteDuChamp).join(' '));

/** Les phrases de la demande et les citations que le fichier commité ne porte pas, normalisées. */
const extraitsGardes = ({ demande, points, commis }) => [
  ...phrasesDe(demande), ...points.filter((_, i) => commis[i].citation === undefined).map((p) => p.citation)].map(normaliser)
  .filter((x) => x.length >= RECOPIE_MIN);

/** Les clés de `o` hors de `permises`, dites ; null quand il n'y en a pas. */
function clesEnTrop(o, permises) {
  const l = Object.keys(o).filter((k) => !permises.includes(k)).map((k) => `« ${k} »`);
  return l.length ? `${l.join(', ')} en trop : contrat privé (run.privateContract), à retirer du fichier` : null;
}

/** Ce que la session a remis de la demande dans un point du fichier commité. `connu` : le même point au lancement. */
function ecartsDuPoint(p, connu, extraits) {
  if (!connu) return [{ n: p?.n, texte: 'point ajouté', pourquoi: 'ajouté depuis le lancement : un contrat privé n\'en reçoit pas, à retirer du fichier' }];
  const t = texteDuRendu(p.rendu), recopie = extraits.some((x) => t.includes(x));
  return [clesEnTrop(p, ['n', 'texte', 'source', 'ou', 'citation', 'rendu']),
    recopie ? 'son rendu recopie la demande : contrat privé (run.privateContract), à dire autrement' : null]
    .filter(Boolean).map((pourquoi) => ({ n: p.n, texte: connu.texte, pourquoi }));
}

/** Ce que la session a remis de la demande dans le fichier commité `c` d'un contrat privé (`instantane` : celui du lancement) : { n, texte, pourquoi }. */
export function ecartsPrives(c, instantane) {
  const textes = new Map(instantane.points.map((p) => [p.n, p])), extraits = extraitsGardes(instantane);
  const duFichier = [clesEnTrop(c, ['lot', 'empreinte', 'points']),
    c.empreinte === instantane.empreinte ? null : `« empreinte » changée ou retirée depuis le lancement (attendue : ${instantane.empreinte})`];
  return [...duFichier.filter(Boolean).map((pourquoi) => ({ n: 0, texte: 'le fichier du contrat', pourquoi })),
    ...c.points.flatMap((p) => ecartsDuPoint(p, textes.get(p?.n), extraits))];
}
