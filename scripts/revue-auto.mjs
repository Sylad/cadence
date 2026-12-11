// L1140 (revue r1) : la revue automatique que le moteur dépose en fichier, et la lecture du plan qui ne garde pas une file d'attente périmée — pour
// l'escalade vers Fable de cadence run (v2/src/run/escalade.ts). 10-12, L1061 : le report d'une revue sur main bute sur un conflit, le moteur relance
// « depuis main » sans raf review ; la revue non conforme n'existait que dans son fichier, et le run repartait en Opus.
// JavaScript sans dépendance de src/, comme scripts/runs-du-lot.mjs : v2 l'importe hors de son rootDir.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { cleRevue } from './revue-cle.mjs';

/**
 * La revue automatique du lot `lot` que le moteur dépose à côté du dépôt principal `principal`, `<parent>/.cadence/revues/<dépôt>-<lot>.md` (en-tête
 * `projet:`, `lot:`, `sha:`, `date:` jusqu'à `---`, puis une ligne `VERDICT: …`), qu'elle soit passée par raf review ou non. Le fichier est réécrit à
 * chaque revue du lot : un run qui la voit la garde dans son état (`revue`), le suivant la compte encore. Rien sans fichier, sans VERDICT, ou pour un
 * autre lot ou un autre dépôt dans l'en-tête ; `erreur` s'il ne se lit pas. Le verdict rendu cite `revue auto <sha>` : le raf review qui la reporte
 * sur main la cite aussi, c'est la même revue (cleRevue).
 */
export function revueAuto(repo, principal, lot) {
  const ici = basename(principal), nom = `${ici}-${lot}.md`, f = join(dirname(principal), '.cadence', 'revues', nom);
  if (!existsSync(f)) return {};
  let texte;
  try { texte = readFileSync(f, 'utf8'); } catch (x) { return { erreur: `revue auto illisible (${f} : ${x.message.replace(/\s+/g, ' ').trim()})` }; }
  const lignes = texte.split('\n').map((l) => l.trim()), fin = lignes.indexOf('---');
  if (fin < 0) return {};
  const champ = (k) => lignes.slice(0, fin).find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1).trim();
  const ligne = lignes.slice(fin + 1).map((l) => l.replace(/\*/g, '')).find((l) => l.startsWith('VERDICT:'));
  const verdict = ligne?.slice('VERDICT:'.length).replace(/^[^\p{L}\p{N}]+/u, '').trim(), sha = champ('sha') ?? '';
  const jour = /^\d{4}-\d{2}-\d{2}/.exec(champ('date') ?? '')?.[0];
  if (!verdict || !/^[0-9a-f]{7,40}$/i.test(sha) || !jour || champ('lot') !== lot || (champ('projet') ?? ici) !== ici) return {};
  const court = sha.slice(0, 8).toLowerCase();
  return { revue: { date: jour, verdict: `${verdict} (revue auto ${court}, ${nom})`, commit: court, auto: true } };
}

/** La séquence des revues de code du plan, avec la revue du fichier placée à son jour (après les revues du plan du même jour) ; inchangée si le plan la cite. */
export function avecFichier(plan, fichier) {
  if (!fichier || plan.some((r) => cleRevue(r) === cleRevue(fichier))) return plan;
  const i = plan.reduce((k, r, j) => (r.date <= fichier.date ? j + 1 : k), 0);
  return [...plan.slice(0, i), fichier, ...plan.slice(i)];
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
