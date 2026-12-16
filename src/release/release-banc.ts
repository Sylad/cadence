// La garde du banc de cadence 2 à la publication (sortie de release.ts, L1099 : le fichier tient sous 400 lignes).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RafError } from '../plan/plan.js';

const PUBLICATIONS = 'docs/v2/publications';

/**
 * Une version 2.x ne se prépare qu'avec un banc vert sur l'empreinte de v2 (cadence2 bench verifier-publication).
 * Le dernier passage seul ne distingue pas deux bras identiques (banc court A contre A rouge à ×2,2) ;
 * à défaut de banc vert, un dossier de publication versionné (`docs/v2/publications/<version>.md`) qui cite l'empreinte exacte
 * et les mesures bras par bras (critères du candidat, cumul sur ≥ 3 comparaisons) vaut décision.
 * Un banc complet rouge d'une autre empreinte ne bloque pas ; son alerte (lignes ⚠ de `verifier-publication`)
 * est rendue pour que `cadence release` l'affiche avec les bancs à rejouer (quatre règles, docs/v2/banc.md).
 * Le banc complet coûte cher en quota (29 % sur 120 h) : la porte de publication est seule à le déclencher ; une
 * version 2.x demande le banc complet vert de son empreinte de v2 (court avec juges et chaque séquence), une fois par version de v2. Le refus de
 * `verifier-publication` donne la commande ; une release qui ne change pas v2 garde le banc complet de la précédente.
 * Rend les lignes ⚠ de la garde quand la publication est permise ; lève sinon.
 */
export function gardeBancV2(version: string, verifier: () => { code: number; sortie: string }, dossier?: (version: string) => string | undefined): string[] {
  if (Number(version.split('.')[0]) < 2) return [];
  const r = verifier();
  const alertes = r.sortie.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('⚠'));
  if (r.code === 0) return alertes;
  const emp = /empreinte ([0-9a-f]{12})\b/.exec(r.sortie)?.[1];
  const texte = dossier?.(version);
  if (emp && texte !== undefined && new RegExp(`^Empreinte de v2 : ${emp}$`, 'm').test(texte)) return alertes;
  const raison = texte === undefined ? `ni dossier ${PUBLICATIONS}/${version}.md` : `et le dossier ${PUBLICATIONS}/${version}.md ne cite pas l'empreinte ${emp ?? '?'} (ligne « Empreinte de v2 : … »)`;
  throw new RafError(`release : ${version} demande un banc vert sur cette version de v2, ${raison} — ${r.sortie.trim() || 'cadence2 introuvable'}`);
}

/** La garde du banc jouée sur le dépôt : `cadence2 bench verifier-publication` (60 s au plus), le dossier de publication lu dans `docs/v2/publications`. */
export function gardeBancDuDepot(root: string, version: string): string[] {
  return gardeBancV2(version, () => {
    const r = spawnSync('node', [join(root, 'v2', 'bin', 'cadence2.js'), 'bench', 'verifier-publication'], { cwd: root, encoding: 'utf8', timeout: 60_000 });
    const delai = r.error || r.signal ? `cadence2 n'a pas répondu en 60 s (${r.error?.message ?? r.signal}) — ` : '';
    return { code: r.status ?? 1, sortie: `${delai}${r.stdout ?? ''}${r.stderr ?? ''}` };
  }, (v) => { const f = join(root, PUBLICATIONS, `${v}.md`); return existsSync(f) ? readFileSync(f, 'utf8') : undefined; });
}
