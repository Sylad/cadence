// L1123 : cadence run --sans-integration. Le run fait tout comme d'habitude (worktree, session, porte complète, correction si rouge) mais n'intègre pas :
// la cible reste où elle était, les commits restent sur la branche du run, l'état final le dit ; --liste et --clore le traitent comme un run fini sans
// intégration (L745) ; une option qui le contredit est refusée avant tout.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cmdRun } from '../src/run/cli.js';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, etats, fauxClaude, git } from './run-outils.js';

const ioTest = (cwd: string) => { const out: string[] = [], err: string[] = []; return { cwd, env: {}, now: () => new Date(), out: (l: string) => out.push(l), err: (l: string) => err.push(l), sortie: out, erreurs: err }; };
const lancer = async (repo: string, a: string[], exec?: Parameters<typeof cmdRun>[2]) => { const io = ioTest(repo), code = await cmdRun(a, io, exec); return { code, texte: io.sortie.join('\n'), erreur: io.erreurs.join('\n') }; };
const branche = (repo: string, b: string) => git(repo, 'branch', '--list', b) !== '';
const relu = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;

/** Un run --sans-integration dont la session commite fait.txt (la porte le demande) ; rend le dépôt, main avant le run et l'état final. */
async function runSansIntegration(actions = [commite('fait.txt')]) {
  const repo = depot(), avant = git(repo, 'rev-parse', 'main');
  const r = await lancer(repo, ['Crée fait.txt', '--sans-integration'], fauxClaude(actions));
  const [e] = etats(repo);
  return { repo, avant, r, e };
}

describe('cadence run --sans-integration (L1123)', () => {
  it('porte verte : main inchangé, la branche du run porte le commit, l\'état final dit la branche à revoir, code 0', async () => {
    const { repo, avant, r, e } = await runSansIntegration();
    expect(r.code).toBe(0);
    expect(e.etat).toBe('fini-sans-integration');
    expect(e.sans_integration).toBe(true);
    expect(git(repo, 'rev-parse', 'main')).toBe(avant); // la cible n'a pas bougé
    expect(existsSync(join(repo, 'fait.txt'))).toBe(false); // ni dans l'arbre principal
    expect(branche(repo, e.branche)).toBe(true);
    expect(git(repo, 'log', '--format=%s', `main..${e.branche}`)).toBe('ajoute fait.txt'); // le travail est sur la branche du run, et seulement là
    expect(existsSync(e.worktree)).toBe(true);
    expect(e.detail.split('\n')[0]).toBe(`fini sans intégration, branche ${e.branche} à revoir : 1 commit absent de main, laissée inchangée `
      + `(--sans-integration, L1123) ; après la revue, intégrer la branche à la main puis : cadence run --clore ${e.id}`);
    expect(r.texte).toContain(`cadence run ${e.id} : fini-sans-integration · `);
    expect(r.texte).toContain(`worktree gardé : ${e.worktree}`);
  });

  it('porte rouge : la session corrige comme d\'habitude, puis le run finit sans intégration', async () => {
    const { repo, avant, r, e } = await runSansIntegration([commite('autre.txt'), commite('fait.txt')]);
    expect(r.code).toBe(0);
    expect(e.etat).toBe('fini-sans-integration');
    expect(e.corrections).toHaveLength(1);
    expect(e.corrections?.[0].verte).toBe(true);
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
    expect(git(repo, 'rev-list', '--count', `main..${e.branche}`)).toBe('2');
    expect(e.detail.split('\n')[0]).toContain('2 commits absents de main');
  });

  it('porte rouge deux fois : porte-rouge comme d\'habitude, rien n\'est intégré', async () => {
    const { repo, avant, r, e } = await runSansIntegration([commite('autre.txt'), commite('encore.txt')]);
    expect(r.code).toBe(1);
    expect(e.etat).toBe('porte-rouge');
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
  });

  it('raf start laissé non commité au lancement : pas commité sur main par le run (contrairement à L796), main inchangé', () => {
    const repo = depot(), plan = (st: string) => `lots:\n  - id: L1\n    status: ${st}\n`;
    mkdirSync(join(repo, '.cadence'), { recursive: true });
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), plan('todo')); git(repo, 'add', '-A'); git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'plan');
    const avant = git(repo, 'rev-parse', 'main');
    writeFileSync(join(repo, '.cadence', 'raf.yaml'), plan('doing')); // raf start L1, non commité
    const e = executerRun({ repo, demande: 'Crée fait.txt', lot: 'L1', sansIntegration: true, exec: fauxClaude([commite('fait.txt')]), out: () => {}, attendre: null });
    expect(e.etat).toBe('fini-sans-integration');
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
    expect(git(repo, 'diff', '--name-only')).toBe('.cadence/raf.yaml'); // le geste du lead reste le sien, non commité
    expect(git(repo, 'log', '--format=%s', `main..${e.branche}`)).toBe('ajoute fait.txt');
  });

  it('--liste le montre à revoir avec ses commits absents ; intégré à la main par le lead, « integre a la main » puis --clore', async () => {
    const { repo, e } = await runSansIntegration();
    const l1 = await lancer(repo, ['--liste']);
    expect(l1.texte).toContain(`${e.id}  fini-sans-integration (L1123) : branche ${e.branche} à revoir  Crée fait.txt`);
    expect(l1.texte).toContain(`commits absents de la cible : 1 — main ; clore en archivant son travail : cadence run --clore ${e.id}`);
    git(repo, 'merge', '-q', '--ff-only', e.branche); // la revue faite, le lead intègre
    const l2 = await lancer(repo, ['--liste']);
    expect(l2.texte).toContain(`${e.id}  integre a la main (était fini-sans-integration ; worktree et branche : cadence run --clore ${e.id})`);
    expect(l2.texte).not.toContain('commits absents');
    const c = await lancer(repo, ['--clore', e.id]);
    expect(c.code).toBe(0);
    expect(c.texte).toContain('clos — sa tête est sur main');
    expect(branche(repo, e.branche)).toBe(false);
    expect(existsSync(e.worktree)).toBe(false);
    expect(relu(e).clos?.integre).toBe(true);
  });

  it('--clore sans intégration archive la branche avant de la retirer', async () => {
    const { repo, e } = await runSansIntegration();
    const tete = git(repo, 'rev-parse', e.branche);
    const c = await lancer(repo, ['--clore', e.id]);
    expect(c.code).toBe(0);
    expect(c.texte).toContain('non intégré, commits absents de la cible : 1');
    expect(git(repo, 'rev-parse', `refs/cadence/archive/${e.id}`)).toBe(tete);
    expect(branche(repo, e.branche)).toBe(false);
  });

  it('--reponse reprend un run fini sans intégration et garde son choix : main toujours inchangé', async () => {
    const { repo, avant, e } = await runSansIntegration();
    const r = await lancer(repo, ['--reponse', e.id, 'ajoute aussi b.txt'], fauxClaude([commite('b.txt')]));
    expect(r.code).toBe(0);
    expect(relu(e).etat).toBe('fini-sans-integration');
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
    expect(git(repo, 'rev-list', '--count', `main..${e.branche}`)).toBe('2');
  });

  it.each([
    [['Crée fait.txt', '--sans-integration', '--sans-porte'], '--sans-porte sert à intégrer un run sans porte'],
    [['--relire', 'Crée fait.txt', '--sans-integration'], '--relire ne lance aucun run'],
    [['--reponse', '20261210070811-1', 'reprends', '--sans-integration'], 'un run repris garde le choix fait à son lancement'],
    [['--fond', '--reponse', '20261210070811-1', '--sans-integration', 'reprends'], 'un run repris garde le choix fait à son lancement'],
  ])('refus clair, code 2, rien de créé : %j', async (a, raison) => {
    const repo = depot(), avant = git(repo, 'rev-parse', 'main');
    let appels = 0;
    const r = await lancer(repo, a, () => { appels++; return { stdout: '', code: 1 }; });
    expect(r.code).toBe(2);
    expect(r.erreur).toContain(`--sans-integration et ${a.find((x) => ['--sans-porte', '--relire', '--reponse'].includes(x))} ne vont pas ensemble : ${raison}`);
    expect(appels).toBe(0);
    expect(etats(repo)).toEqual([]);
    expect(git(repo, 'worktree', 'list').split('\n')).toHaveLength(1);
    expect(git(repo, 'rev-parse', 'main')).toBe(avant);
  });

  it('l\'aide le dit, sans rien créer', async () => {
    const repo = depot();
    const r = await lancer(repo, ['--help']);
    expect(r.code).toBe(0);
    expect(r.texte).toContain('[--sans-integration]');
    expect(r.texte).toContain('--sans-integration (L1123)');
    writeFileSync(join(repo, 'x'), ''); // rien d'autre que ce fichier dans l'arbre
    expect(git(repo, 'status', '--porcelain')).toBe('?? x');
  });
});
