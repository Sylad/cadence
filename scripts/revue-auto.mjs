// L1140 (revue r1) : la revue automatique que le moteur dépose en fichier, et la lecture du plan qui ne garde pas une file d'attente périmée — pour
// l'escalade vers Fable de cadence run (v2/src/run/escalade.ts). 10-12, L1061 : le report d'une revue sur main bute sur un conflit, le moteur relance
// « depuis main » sans raf review ; la revue non conforme n'existait que dans son fichier, et le run repartait en Opus.
// JavaScript sans dépendance de src/, comme scripts/runs-du-lot.mjs : v2 l'importe hors de son rootDir.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { chaine, cleRevue, conforme, memeCle, poser } from './revue-cle.mjs';

/** Le nom que le moteur donne au fichier de revue du lot : « / » remplacé par « _ » (revue-auto.sh ; lot `L1126/t3`, lot maritime `Q4/a-propos-3`). */
const nomDuLot = (lot) => lot.replaceAll('/', '_');

/**
 * La revue automatique du lot `lot` que le moteur dépose à côté du dépôt principal `principal`, `<parent>/.cadence/revues/<dépôt>-<lot>.md` (« / » du
 * lot écrit « _ » ; en-tête `projet:`, `lot:`, `sha:`, `date:` jusqu'à `---`, puis des lignes `VERDICT: …`), qu'elle soit passée par raf review ou non.
 * Revue r2 : le verdict est la DERNIÈRE ligne `VERDICT:`, comme le lit le moteur — quand le second avis contredit le premier, il ajoute la sienne en
 * fin de fichier (« VERDICT: non conforme (second avis Codex…) » après « VERDICT: conforme »). Le fichier est réécrit à chaque revue du lot : un run qui
 * la voit la garde dans son état (`revue`), le suivant la compte encore. Rien sans fichier ou pour un autre lot ou un autre dépôt dans
 * l'en-tête ; `erreur` s'il ne se lit pas, s'il n'a pas encore de ligne VERDICT (revue en cours), ou si son en-tête nomme le lot sous son nom de fichier (`Q4_a` pour `Q4/a` : le fichier est aussi celui
 * d'un lot `Q4_a`, rien ne dit lequel a été relu). Le verdict rendu cite `revue auto <sha>`, le sha entier de l'en-tête : le raf review qui la reporte
 * sur main la cite aussi, c'est la même revue (cleRevue, memeCle). `time` : l'heure de `date:`, pour la placer parmi les revues du jour (sequence).
 * Revue r3 : `precedente`, la revue que ce fichier a remplacée, lue dans `<fichier>.prec.md` quand le moteur l'y a gardée — deux non conformes de
 * suite du moteur sans raf review entre elles comptent deux, même sans run local entre les deux.
 */
export function revueAuto(repo, principal, lot) {
  const ici = basename(principal), nom = `${ici}-${nomDuLot(lot)}.md`, dossier = join(dirname(principal), '.cadence', 'revues');
  const r = lireRevue(dossier, nom, ici, lot);
  if (!r.revue) return r;
  // Revue r3 : la revue d'avant, que le moteur garde à côté quand il réécrit le fichier — comptée si elle se lit, sinon rien (elle est remplacée).
  const precedente = NOMS_PREC(nom).map((n) => lireRevue(dossier, n, ici, lot).revue).find((p) => !!p);
  return precedente ? { ...r, precedente } : r;
}

/** Les noms que peut porter la revue précédente du fichier `nom` : `<fichier>.prec.md`, avec ou sans le `.md` du fichier. Hypothèse (revue-auto.sh
 * est dans le moteur, hors du dépôt) : les deux sont lus, le premier trouvé qui donne une revue. */
const NOMS_PREC = (nom) => [`${nom}.prec.md`, `${nom.slice(0, -'.md'.length)}.prec.md`];

/** La revue du fichier `nom` de `dossier` pour le lot `lot` du dépôt `ici`, ou l'erreur à dire ; rien sans fichier ou pour un autre lot ou dépôt. */
function lireRevue(dossier, nom, ici, lot) {
  const f = join(dossier, nom);
  if (!existsSync(f)) return {};
  let texte;
  try { texte = readFileSync(f, 'utf8'); } catch (x) { return { erreur: `revue auto illisible (${f} : ${x.message.replace(/\s+/g, ' ').trim()})` }; }
  const lu = lireFichier(texte);
  if (!lu || (lu.projet ?? ici) !== ici) return {};
  if (lu.lot !== lot) {
    return lu.lot !== nomDuLot(lot) ? {}
      : { erreur: `revue auto non comptée (${nom} : son en-tête dit « lot: ${lu.lot} », attendu « lot: ${lot} » — le fichier est aussi celui d'un lot ${lu.lot})` };
  }
  // L'en-tête est posé avant la revue, le VERDICT à la fin : lu entre les deux (revue en cours, ou interrompue), le fichier ne dit rien — et le dit.
  if (!lu.verdict) return { erreur: `revue auto sans ligne VERDICT (${nom} du ${lu.jour}${lu.heure ? ` ${lu.heure}` : ''} : revue en cours ou interrompue)` };
  return { revue: { date: lu.jour, ...(lu.heure ? { time: lu.heure } : {}), verdict: `${lu.verdict} (revue auto ${lu.sha}, ${nom})`, commit: lu.sha, auto: true } };
}

/** L'en-tête (`projet`, `lot`, `sha`, jour et heure de `date:`) et le verdict (dernière ligne `VERDICT:`, '' sans elle) d'un fichier de revue ; null sans
 * `---`, sans sha ou sans date lisibles. */
function lireFichier(texte) {
  const lignes = texte.split('\n').map((l) => l.trim()), fin = lignes.indexOf('---');
  const champ = (k) => lignes.slice(0, Math.max(fin, 0)).find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1).trim();
  const ligne = lignes.slice(fin + 1).map((l) => l.replace(/\*/g, '')).filter((l) => l.startsWith('VERDICT:')).at(-1) ?? '';
  const sha = (champ('sha') ?? '').toLowerCase(), [, jour, heure] = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(champ('date') ?? '') ?? [];
  if (fin < 0 || !/^[0-9a-f]{7,40}$/.test(sha) || !jour) return null;
  return { projet: champ('projet'), lot: champ('lot'), sha, jour, heure, verdict: ligne.slice('VERDICT:'.length).replace(/^[^\p{L}\p{N}]+/u, '').trim() };
}

/**
 * La revue du fichier est-elle postérieure à la revue `r` de la séquence ? Par le jour, puis par l'heure (`time` : celle que raf écrit au plan depuis
 * la revue r2, celle de la mise en attente, celle de `date:` du fichier). Dans le doute — même jour et une heure absente (verdict écrit avant r2 ou
 * à la main), ou même minute — le fichier ne peut que compter : non conforme, il est placé après ; conforme, avant (il n'efface rien).
 */
function fichierApres(fichier, r) {
  if (r.date !== fichier.date) return r.date < fichier.date;
  if (r.time && fichier.time && r.time !== fichier.time) return r.time < fichier.time;
  return !conforme(fichier.verdict);
}

/**
 * Les revues d'une sorte (de code, ou UX) dans l'ordre où elles valent : celles du plan (`plan` : l'historique puis la revue courante), les revues en
 * attente, et la revue du fichier (r3 : précédée de celle qu'il a remplacée, `<fichier>.prec.md`), placée à son heure (après la dernière revue
 * antérieure ; écartée si l'une d'elles la cite). Chacune est posée comme le plan la poserait (poser) : une conforme périmée restée en attente —
 * refusée par raf, revue r2 — ne remet rien à zéro. Rend la dernière revue et les non conformes écrites depuis la dernière conforme (chaine).
 */
export function sequence(plan, attente = [], fichier = undefined) {
  let toutes = [...plan, ...attente];
  // un fichier, ou plusieurs dans leur ordre (la revue précédente du moteur, puis la courante) ; chacun placé parmi les revues déjà rangées
  for (const f of [fichier ?? []].flat().filter(Boolean)) {
    if (toutes.some((r) => memeCle(cleRevue(r), cleRevue(f)))) continue;
    const i = toutes.reduce((k, r, j) => (fichierApres(f, r) ? j + 1 : k), 0);
    toutes = [...toutes.slice(0, i), f, ...toutes.slice(i)];
  }
  let avant = [], courante;
  for (const r of toutes) ({ avant, courante } = poser(avant, courante, r));
  return chaine(courante ? [...avant, courante] : []);
}

const brut = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };

/**
 * `lire()` relu tant que le fichier `temoin` (le plan en attente) change pendant la lecture, trois essais : une attente appliquée entre la lecture de la
 * file et celle du plan laisserait une revue conforme déjà appliquée revenir en fin de séquence, et les non conformes écrites depuis seraient écartées.
 * Au 3e essai encore changé, le dernier résultat avec l'erreur dite.
 */
export function lectureStable(temoin, lire) {
  for (let essai = 1; ; essai++) {
    const avant = brut(temoin), r = lire();
    if (brut(temoin) === avant) return r;
    if (essai === 3) return { ...r, erreur: [r.erreur, `plan en attente appliqué pendant la lecture (${basename(temoin)} a changé à chaque essai)`].filter(Boolean).join(' ; ') };
  }
}
