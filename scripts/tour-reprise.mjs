// L1250 (issue #95) : le tour de reprise d'un run après un mur de quota. À la remise à zéro, tous les runs qui attendaient reprenaient à la
// même minute (8 sessions pour 2 places : machine morte). Le run demande son tour au moteur de lots (`cadence moteur reprise <run>`, joué
// depuis son dépôt : places de la machine, seuils de la clé lancement:) et attend tant que la réponse est « en attente » (code 1).
// JavaScript sans dépendance (v2 l'importe hors de son rootDir) ; sa déclaration est tour-reprise.d.mts.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CADENCE = fileURLToPath(new URL('../bin/cadence.js', import.meta.url));
/** Entre deux demandes de tour. */
export const PAS_TOUR_MS = 60_000;

/**
 * Le vrai `cadence moteur reprise <id> --json`, joué dans `depot`, borné à deux minutes. La réponse se lit dans un champ fixe de sa sortie
 * (`{ "accord": true|false, "raison": "…" }`), jamais dans son seul code (node rend aussi 1 quand cadence ne démarre pas) : `code` 0, tour
 * venu ; 1, attendre ; null, non jugé (`sortie` dit pourquoi).
 */
export function demanderTour(id, depot, bin = CADENCE) {
  const r = spawnSync(process.execPath, [bin, 'moteur', 'reprise', id, '--json'], { cwd: depot, encoding: 'utf8', timeout: 120_000 });
  try {
    const j = JSON.parse(r.stdout);
    if (typeof j?.accord === 'boolean' && r.status === (j.accord ? 0 : 1)) return { code: r.status, sortie: String(j.raison ?? '') };
  } catch { /* pas la réponse du moteur : non jugé */ }
  const lignes = `${r.stderr ?? ''}\n${r.stdout ?? ''}`.split('\n').map((l) => l.trim()).filter(Boolean);
  return { code: null, sortie: r.error?.message ?? (r.signal ? `arrêté par ${r.signal}` : `code ${r.status}${lignes.length ? ` : ${lignes.at(-1)}` : ''}`) };
}

/**
 * Attend le tour du run `id` : rend vrai quand il peut reprendre, faux quand `attendu()` dit que l'attente n'est plus la sienne (repris
 * ailleurs). Code 1 : la raison est dite quand elle change, puis `attendre(PAS_TOUR_MS)` et une nouvelle demande. Un tour non jugé (cadence
 * en échec, sortie illisible, délai) ne retient jamais un run : il reprend, et la ligne dit pourquoi le tour n'a pas été jugé.
 */
export function attendreTour(id, depot, o) {
  let dite;
  for (;;) {
    const r = (o.tour ?? demanderTour)(id, depot);
    if (r.code === 0) return true;
    if (r.code !== 1) {
      o.out(`cadence run ${id} : tour de reprise non jugé (${r.sortie || `code ${r.code}`}) : reprise sans attendre son tour`);
      return true;
    }
    if (r.sortie !== dite) o.out(`cadence run ${id} : quota revenu, la reprise attend son tour : ${r.sortie || 'raison non dite'}`);
    dite = r.sortie;
    o.attendre(PAS_TOUR_MS);
    if (!o.attendu()) return false;
  }
}
