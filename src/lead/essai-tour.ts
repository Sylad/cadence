// Revue L1011 : l'essai A-petit (l'échelle « plus petit changement complet » au banc) attend une décision, adopter ou retirer
// (docs/v2/banc.md, « Bras A-petit »). Le tour du lead le rappelle tant qu'elle n'est pas prise : ce qui reste à mesurer, ou,
// les deux mesures jouées, la décision. Pris : l'échelle dans bras-A.md (adoptée) ou bras-A-petit.md absent (retiré).
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { racineBanc } from '../../scripts/verrou-banc.mjs';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

const BRIEF_A = 'v2/briefs/bras-A.md', BRIEF_PETIT = 'v2/briefs/bras-A-petit.md', ECHELLE = '## Le plus petit changement complet';
const CANDIDAT = 'A-petit', REFERENCE = 'A', SEQUENCE = 'aether-b68-court', REPETITIONS = 2;
/** Les bancs du court (v2 : BANCS_COURT, vérifié égal par le test). */
export const BANCS_ESSAI = ['1', '3', '7'];
const SUITE = `puis adopter (l'échelle recopiée dans ${BRIEF_A}) ou retirer (le bras et ${BRIEF_PETIT}) selon docs/v2/banc.md, « Bras A-petit »`;
const commande = (quoi: string) => `« cadence2 bench ${quoi} --candidat ${CANDIDAT} --reference ${REFERENCE} --repetitions ${REPETITIONS} »`;

type Ligne = { type?: string; sequence?: string; run?: string; repetition?: number; repetitions?: number; date?: string; candidat?: string;
  reference?: string; niveau?: string; bancs?: string[]; non_mesurable?: string[]; rouges?: unknown };

/** Revue L1011, 3e passe : la ligne d'une répétition interrompue (quota, session plantée), écrite par echecRepetition
 * (v2/src/sequence/verdict.ts), porte le même run, repetition et repetitions qu'une ligne jouée, sans non_mesurable ; seul
 * son rouge la distingue, qui commence par « répétition non terminée : ». */
const interrompue = (x: Ligne) => Array.isArray(x.rouges) && x.rouges.some((r) => typeof r === 'string' && r.startsWith('répétition non terminée : '));

/** Date du dernier commit qui change l'un des deux briefs : une mesure d'avant a mesuré d'autres briefs. null : pas de git lisible. */
function changementDesBriefs(root: string): number | null {
  const r = gitSpawnSync(['log', '-1', '--format=%cI', '--', BRIEF_A, BRIEF_PETIT], { cwd: root, encoding: 'utf8' });
  const t = r.status === 0 ? Date.parse(r.stdout.trim()) : Number.NaN;
  return Number.isNaN(t) ? null : t;
}

/** Les passages A-petit contre A, mesurés (ni non mesurables ni coupés), datés après `depuis`. */
function passagesEssai(texte: string, depuis: number | null): Ligne[] {
  return texte.split('\n').flatMap((l) => {
    try {
      const x = JSON.parse(l) as Ligne, t = Date.parse(x?.date ?? '');
      const mesure = x.candidat === CANDIDAT && x.reference === REFERENCE && !x.non_mesurable?.length;
      return mesure && !Number.isNaN(t) && (depuis === null || t >= depuis) ? [x] : [];
    } catch { return []; }
  });
}

/** Un banc court : chacun des bancs 1, 3 et 7 joué au moins REPETITIONS fois dans le même passage (ids « 1-x#k »). */
const courtJoue = (h: Ligne[]) => h.some((x) => x.type !== 'sequence' && !x.niveau
  && BANCS_ESSAI.every((n) => (x.bancs ?? []).filter((id) => id.split('-')[0] === n).length >= REPETITIONS));

/** La séquence : un run dont les REPETITIONS répétitions (1..N, N ≥ REPETITIONS) sont toutes écrites et terminées. Un run
 * qui porte une répétition interrompue ne compte pas, même si une ligne terminée du même run suit (mesure incomplète). */
const sequenceJouee = (h: Ligne[]) => {
  const s = h.filter((x) => x.type === 'sequence' && x.sequence === SEQUENCE && typeof x.run === 'string');
  const coupes = new Set(s.filter(interrompue).map((x) => x.run));
  return s.some((x) => {
    if (coupes.has(x.run)) return false;
    const n = x.repetitions ?? 0, run = s.filter((y) => y.run === x.run && y.repetitions === n);
    const dans = (k: number | undefined) => Number.isInteger(k) && k! >= 1 && k! <= n;
    return n >= REPETITIONS && new Set(run.map((y) => y.repetition)).size === n && run.every((y) => dans(y.repetition));
  });
};

/** Une ligne ⚠ par dépôt qui porte l'essai sans décision ; rien ailleurs. */
export function tourEssaiLines(roots: string[], env: NodeJS.ProcessEnv): string[] {
  return roots.flatMap((root) => {
    if (!existsSync(join(root, BRIEF_PETIT)) || !existsSync(join(root, BRIEF_A)) || readFileSync(join(root, BRIEF_A), 'utf8').includes(ECHELLE)) return [];
    const tete = `⚠ ${basename(root)} · essai ${CANDIDAT} (L1011)`, fichier = join(racineBanc(env), 'historique.jsonl');
    let texte = '';
    if (existsSync(fichier)) {
      try { texte = readFileSync(fichier, 'utf8'); } catch (e) {
        return [`${tete} sans décision : historique du banc illisible (${fichier} : ${e instanceof Error ? e.message : String(e)}) ; ${SUITE}`];
      }
    }
    const h = passagesEssai(texte, changementDesBriefs(root));
    const reste = [...(courtJoue(h) ? [] : [['court', 'court']]), ...(sequenceJouee(h) ? [] : [[`séquence ${SEQUENCE}`, `sequence ${SEQUENCE}`]])];
    if (!reste.length) return [`${tete} mesuré (court et séquence ${SEQUENCE}, ${CANDIDAT} contre ${REFERENCE}, ${REPETITIONS} répétitions) : décision à prendre, ${SUITE}`];
    const ou = existsSync(fichier) ? `à mesurer dans ${fichier}` : `à mesurer, ${fichier} absent`;
    return [`${tete} sans décision : ${ou} : ${reste.map(([q]) => q).join(', ')} (${reste.map(([, c]) => commande(c)).join(', ')}) ; ${SUITE}`];
  });
}
