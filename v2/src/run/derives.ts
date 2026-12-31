// Le plan et ses fichiers dérivés (`plan.onWrite.files` de cadence.yaml, ce que `raf` régénère après chaque écriture du plan, par exemple
// frontend/public/plan-data/plan.json) dans l'arbre principal d'un run. `raf start` les régénère dans l'arbre principal, le run les change aussi
// (un build qui republie le plan) : sans ce traitement, l'intégration est refusée pour un fichier que le plan suffit à reproduire.
// Le commit au lancement d'un `raf start` laissé non commité vit ici aussi : il emporte ces fichiers avec le plan.
// La lecture des dérivés déclarés (plan.onWrite, plan.generated, plan.regenerate) et le lanceur de leurs commandes vivent dans scripts/derives-du-plan.mjs,
// partagés avec raf et cadence deliver. Un fichier de plan.files seul (un journal) n'en est pas un : le refus d'intégration le protège.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { fichiersNonCommites } from '../../../scripts/arbre-non-commite.mjs';
import { derivesDuPlan, estDerive, rejouer } from '../../../scripts/derives-du-plan.mjs';

const essaiGit = (cwd: string, ...a: string[]) => spawnSync('git', a, { cwd, encoding: 'utf8' });
const suivi = (repo: string, f: string) => essaiGit(repo, 'cat-file', '-e', `HEAD:${f}`).status === 0;

/** Le contenu de chaque fichier de `repo` (null : absent), pour le remettre tel quel si l'avance rapide échoue. */
const garder = (repo: string, fichiers: string[]) => new Map(fichiers.map((f) => [f, existsSync(join(repo, f)) ? readFileSync(join(repo, f)) : null] as const));
/** Remet chaque fichier au commit HEAD ; un fichier que HEAD ne suit pas est retiré de l'index puis de l'arbre. */
function remettre(repo: string, fichiers: string[]): void {
  for (const f of fichiers) {
    if (suivi(repo, f)) essaiGit(repo, 'checkout', '-q', 'HEAD', '--', f);
    else { essaiGit(repo, 'reset', '-q', '--', f); rmSync(join(repo, f), { force: true }); }
  }
}
function restaurer(repo: string, avant: Map<string, Buffer | null>): void {
  for (const [f, contenu] of avant) if (contenu) { mkdirSync(dirname(join(repo, f)), { recursive: true }); writeFileSync(join(repo, f), contenu); }
}

export interface Refus { avance: boolean; raison: string }
/** `avancer` : l'avance rapide (code et stderr de git) ; `aAvance` : la cible a bougé ; `refus` : le refus d'intégration ; `dire` : la ligne du détail. */
export interface AvanceSurDerives {
  avancer: () => { status: number | null; stderr: string }; aAvance: () => boolean; refus: () => Refus; dire: (ligne: string) => void;
}

/**
 * `sales`, les fichiers non commités de l'arbre principal que le run modifie aussi. S'ils ne sont pas tous dérivés du plan (ou sans commande qui les régénère),
 * le refus d'intégration. Sinon ils sont remis au commit de la cible, l'avance rapide est jouée, puis `plan.onWrite` et `plan.regenerate` les régénèrent depuis
 * le plan de l'arbre : le fichier final suit le plan, comme après un `raf start`. Une avance rapide refusée remet leurs contenus tels quels. Null : intégré.
 */
export function avancerSurDerives(repo: string, sales: string[], o: AvanceSurDerives): Refus | null {
  const d = derivesDuPlan(repo);
  if (!d.commandes.length || !sales.every((f) => estDerive(d, f))) return o.refus();
  const avant = garder(repo, sales);
  remettre(repo, sales);
  const m = o.avancer();
  if (m.status !== 0) { restaurer(repo, avant); return { avance: o.aAvance(), raison: m.stderr.trim() || 'avance rapide impossible' }; }
  const debut = `fichier dérivé du plan modifié dans l'arbre principal et par le run (${sales.join(', ')})`;
  const echec = d.commandes.map((c) => ({ ...c, raison: rejouer(repo, c.commande) })).find((c) => c.raison);
  o.dire(echec ? `${debut} : ${echec.cle} en échec après l'avance rapide (${echec.raison}) — le fichier est celui du run ; le régénérer (une écriture du plan par raf) (L923)`
    : `${debut} : régénéré par ${d.commandes.map((c) => c.cle).join(' puis ')} après l'avance rapide (L923)`);
  return null;
}
/** La ligne du détail de fin d'un run intégré malgré des fichiers dérivés du plan modifiés dans l'arbre principal. */
export const lignesDerives = (e: { derives?: string }): string[] => (e.derives ? [e.derives] : []);

type Plan = { lots?: Record<string, unknown>[] };
const duLot = (p: Plan, lot: string) => (Array.isArray(p?.lots) ? p.lots.find((l) => l?.id === lot) : undefined);
/** Ceux de `lots` que `raf start` a démarrés, si le plan de l'arbre ne diffère de celui de HEAD que par leur statut (et `started`) ; sinon aucun. */
function startsSeuls(repo: string, plan: string, lots: string[]): string[] {
  const tete = essaiGit(repo, 'show', `HEAD:${plan}`);
  if (tete.status !== 0) return [];
  let avant: Plan, apres: Plan;
  try { avant = parse(tete.stdout); apres = parse(readFileSync(join(repo, plan), 'utf8')); } catch { return []; }
  const demarres = lots.filter((lot) => {
    const l0 = duLot(avant, lot), l1 = duLot(apres, lot);
    if (!l0 || !l1 || l0.status === l1.status) return false;
    l1.status = l0.status;
    if ('started' in l0) l1.started = l0.started; else delete l1.started;
    return true;
  });
  return JSON.stringify(avant) === JSON.stringify(apres) ? demarres : [];
}

/** Issue #70 : un `raf start` laissé non commité fait rendre son lot refus-integration. Un plan qui ne diffère de HEAD QUE par le statut
 * des lots du run (et `started`) est commité par le run, hooks compris, au modèle `plan.commit` du projet ; sinon rien, l'avertissement des fichiers non commités reste.
 * Les fichiers dérivés du plan que raf start vient de régénérer partent avec lui, comme au commit de raf done. */
export function commiterStart(repo: string, lots: string[], id: string, out: (l: string) => void, sansIntegration?: boolean): void {
  if (!lots.length || sansIntegration) return; // un run sans lot n'a pas de raf start à commiter (branche sortie d'executerRun, au plafond de complexité) ; L1123 : un run --sans-integration ne commite rien sur la cible
  const d = derivesDuPlan(repo), sales = fichiersNonCommites(repo) ?? [];
  const lot = sales.includes(d.plan) ? startsSeuls(repo, d.plan, lots).join(', ') : '';
  if (!lot) return;
  const derives = sales.filter((f) => estDerive(d, f) && suivi(repo, f));
  const titre = d.commit.replaceAll('{lot}', lot).replaceAll('{action}', 'démarré').replaceAll('{vague}', `run ${id}`);
  const r = essaiGit(repo, 'commit', '-q', '-m', titre, '-m', `raf start ${lot} laissé non commité au lancement de cadence run ${id} : commité par le run (L796).`, '--', d.plan, ...derives);
  const sha = essaiGit(repo, 'rev-parse', '--short', 'HEAD').stdout.trim(), cause = `${r.stderr}${r.stdout}`.trim().split('\n').at(-1) || `code ${r.status}`;
  out(r.status === 0 ? `raf start ${lot} laissé non commité : commité par le run (${titre}, ${sha})` : `raf start ${lot} laissé non commité : commit refusé (${cause}), le run part sans lui`);
}
