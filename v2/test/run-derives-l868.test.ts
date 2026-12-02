// L868 : vécu 25-11 sur ol-companion L121 (refus-integration « modifications non commitées … que le run modifie aussi » pour
// frontend/public/plan-data/plan.json, régénéré par raf start dans l'arbre principal ; une relance à la main). Le fichier dérivé peut être déclaré
// par plan.generated (un fichier, ou un dossier : les Nouveautés), avec plan.regenerate, la commande qui le régénère : comme ceux de plan.onWrite (L923),
// il est remis, l'avance rapide jouée, puis régénéré depuis le plan de l'arbre. Mesure : aucun refus d'intégration dû à un fichier dérivé du plan.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { depot, git } from './run-outils.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const COPIE = 'public/plan-data/plan.json';
const NOUVEAUTES = 'public/nouveautes-data/news.json';
/** Le générateur du projet : la copie publiée et les Nouveautés recopient le plan. */
const REGEN = `mkdir -p public/plan-data public/nouveautes-data && cp .cadence/raf.yaml ${COPIE} && cp .cadence/raf.yaml ${NOUVEAUTES}`;
const plan = (l1: string, l2: string) => `lots:\n  - id: L1\n    status: ${l1}\n  - id: L2\n    status: ${l2}\n`;
/** `raf start` dans l'arbre principal, puis le générateur (ce que fait le projet après une écriture du plan). */
function ecrirePlan(repo: string, texte: string): void {
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, '.cadence', 'raf.yaml'), texte);
  execFileSync('sh', ['-c', REGEN], { cwd: repo });
}
function depotAvecDerives(cle = `  generated: [${COPIE}, public/nouveautes-data]\n  regenerate: "${REGEN}"\n`): string {
  const repo = depot();
  writeFileSync(join(repo, 'cadence.yaml'), `orchestrate:\n  test: test -f fait.txt\nplan:\n${cle}`);
  ecrirePlan(repo, plan('todo', 'todo'));
  git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'plan');
  return repo;
}
/** La session du run : fait.txt, et les dérivés republiés par son build (contenus du run). */
const session = (avant?: (cwd: string) => void) => (args: string[], o: { cwd: string }) => {
  avant?.(o.cwd);
  writeFileSync(join(o.cwd, 'fait.txt'), 'ok');
  writeFileSync(join(o.cwd, COPIE), 'build du run\n');
  writeFileSync(join(o.cwd, NOUVEAUTES), 'build du run\n');
  git(o.cwd, 'add', '-A'); git(o.cwd, ...ID, 'commit', '-qm', 'ajoute fait.txt');
  return { stdout: JSON.stringify({ session_id: 's1', total_cost_usd: 0, result: 'fini', subtype: 'success' }), code: 0 };
};
const lire = (repo: string, f: string) => readFileSync(join(repo, f), 'utf8');

describe('cadence run : fichier dérivé de plan.generated, régénéré par plan.regenerate (L868)', () => {
  it('raf start pendant le run, copie publiée et Nouveautés régénérées dans l\'arbre : intégré, les dérivés suivent le plan de l\'arbre', () => {
    const repo = depotAvecDerives();
    const e = executerRun({ repo, demande: 'x', exec: session(() => ecrirePlan(repo, plan('todo', 'doing'))), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(git(repo, 'log', '--format=%s', '-1')).toBe('ajoute fait.txt');
    expect(lire(repo, COPIE)).toBe(plan('todo', 'doing'));
    expect(lire(repo, NOUVEAUTES)).toBe(plan('todo', 'doing'));
    expect(e.detail).toContain(`fichier dérivé du plan modifié dans l'arbre principal et par le run (${NOUVEAUTES}, ${COPIE}) : régénéré par plan.regenerate après l'avance rapide`);
  });

  it('plan.onWrite et plan.regenerate déclarés : les deux sont rejoués, dans cet ordre', () => {
    const onWrite = `  onWrite: { command: "mkdir -p public/plan-data && echo onWrite > ${COPIE}", files: [${COPIE}] }\n`;
    const repo = depotAvecDerives(`${onWrite}  generated: [public/nouveautes-data]\n  regenerate: "${REGEN}"\n`);
    const e = executerRun({ repo, demande: 'x', exec: session(() => ecrirePlan(repo, plan('todo', 'doing'))), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(lire(repo, COPIE)).toBe(plan('todo', 'doing')); // plan.regenerate passe après plan.onWrite
    expect(e.detail).toContain('régénéré par plan.onWrite puis plan.regenerate après l\'avance rapide');
  });

  it('raf start laissé non commité au lancement : un dérivé de plan.generated part dans le commit du plan, arbre propre', () => {
    const repo = depotAvecDerives();
    ecrirePlan(repo, plan('doing', 'todo'));
    const e = executerRun({ repo, demande: 'x', lot: 'L1', exec: session(), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(git(repo, 'show', '--name-only', '--format=%s', 'HEAD~1').split('\n').filter(Boolean)).toEqual(['plan: L1 démarré', '.cadence/raf.yaml', NOUVEAUTES, COPIE]);
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('revue L868 (1) : un journal de plan.files modifié par le lead et par le run, plan.regenerate déclaré : refus de L723, la ligne du lead reste', () => {
    const repo = depotAvecDerives(`  files: [docs/journal.ndjson]\n  generated: [public/nouveautes-data]\n  regenerate: "${REGEN}"\n`);
    mkdirSync(join(repo, 'docs'), { recursive: true });
    writeFileSync(join(repo, 'docs/journal.ndjson'), 'l0\n');
    git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'journal');
    const e = executerRun({ repo, demande: 'x', out: () => {}, exec: session((cwd) => {
      writeFileSync(join(repo, 'docs/journal.ndjson'), 'l0\nligne du lead\n'); // le lead écrit au journal, sans commiter
      writeFileSync(join(cwd, 'docs/journal.ndjson'), 'l0\nligne du run\n');
    }) });
    expect(e.etat).toBe('refus-integration');
    expect(e.detail).toContain('docs/journal.ndjson');
    expect(lire(repo, 'docs/journal.ndjson')).toBe('l0\nligne du lead\n');
  });

  it('plan.files sans commande qui le régénère : refus de L723 inchangé', () => {
    const repo = depotAvecDerives(`  files: [${COPIE}]\n  generated: [public/nouveautes-data]\n`);
    const e = executerRun({ repo, demande: 'x', exec: session(() => ecrirePlan(repo, plan('todo', 'doing'))), out: () => {} });
    expect(e.etat).toBe('refus-integration');
    expect(e.detail).toMatch(/que le run modifie aussi : /);
  });

  it('un fichier hors des chemins déclarés (dossier voisin plan-data-v2) : refus de L723 inchangé', () => {
    const repo = depotAvecDerives(`  generated: [public/plan-data-v]\n  regenerate: "${REGEN}"\n`);
    const e = executerRun({ repo, demande: 'x', exec: session(() => ecrirePlan(repo, plan('todo', 'doing'))), out: () => {} });
    expect(e.etat).toBe('refus-integration');
  });
});
