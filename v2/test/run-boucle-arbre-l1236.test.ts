// Seconde revue de L1236 (défaut mineur 1) : les sessions que la boucle du run (run.loop, L947) et la reprise d'un contrat incomplet (L1254) lancent
// passaient hors du contrôle de l'arbre. Une passe de revue qui commite une correction et laisse un fichier faisait rejouer la porte sur l'arbre sale
// (fichier non suivi : il entrait dans la référence, le commit partiel était intégré) ou refuser le rebase (« conflit » au lieu de « sans-commit »).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import type { Executeur } from '../src/session/claude.js';
import { depot, fauxClaude, git, io } from './run-outils.js';
import { dossierTemp } from './temp.js';

const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
/** Un dépôt dont la porte compte ses passages (`portes.log`, à côté du dépôt), un plan avec le lot L1 et run.loop. */
function projet(): { repo: string; portes: () => number } {
  const repo = depot(), log = join(repo, '..', 'portes.log');
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: echo x >> ${log} && test -f fait.txt\nrun:\n  loop: true\n`);
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, '.cadence', 'raf.yaml'), 'version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Bouton\n    status: doing\n');
  git(repo, 'add', '-A'); git(repo, ...ID, 'commit', '-qm', 'plan');
  return { repo, portes: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0) };
}
/** Faux raf : `list` rend le lot sans revue, le reste est ignoré. */
const fauxRaf = () => { const f = join(dossierTemp('raf-'), 'raf.mjs'); writeFileSync(f, 'if (process.argv[2] === \'list\') console.log(\'[]\');\n'); return f; };
const commit = (cwd: string, fichier: string, msg: string) => { writeFileSync(join(cwd, fichier), msg); git(cwd, 'add', fichier); git(cwd, ...ID, 'commit', '-qm', msg); };
const travail = (cwd: string) => commit(cwd, 'fait.txt', 'feat(L1): bouton');
const verdict = (cwd: string, v: Record<string, unknown>) => writeFileSync(`${cwd}.revue.json`, JSON.stringify(v));
const CONFORME = { revue: 'conforme — rien à redire', ecarts: 0, corriges: 0 }, CORRIGE = { revue: 'non conforme : un écart', ecarts: 1, corriges: 1 };
const lancer = (repo: string, actions: ((cwd: string) => void)[]) => {
  const appels: { args: string[]; env: NodeJS.ProcessEnv }[] = [], o = io();
  const e = executerRun({ repo, demande: 'Rends le bouton plus clair', lot: 'L1', raf: fauxRaf(), exec: fauxClaude(actions, appels), out: o.out, attendre: null });
  return { e, appels, journal: o.l.join('\n') };
};

describe('seconde revue L1236 : une passe de revue de la boucle (run.loop) qui laisse un fichier rend le run sans-commit', () => {
  it('la passe commite une correction et laisse un fichier non suivi : sans-commit qui le nomme, la porte pas rejouée, rien d\'intégré', () => {
    const { repo, portes } = projet(), cible = git(repo, 'rev-parse', 'main');
    const x = lancer(repo, [travail, (cwd) => { commit(cwd, 'fix.txt', 'fix(L1): écart de revue'); writeFileSync(join(cwd, 'reste.txt'), 'à moitié'); verdict(cwd, CORRIGE); }]);
    expect(x.e.etat, x.journal).toBe('sans-commit');
    expect(x.e.detail).toMatch(/^la passe de revue laisse 1 fichier\(s\) non commité\(s\) : reste\.txt — /);
    expect(x.appels).toHaveLength(2);
    expect(portes()).toBe(1); // la porte du travail, pas une de plus sur l'arbre sale
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
    expect(relire(x.e).laisses).toEqual(['reste.txt']);
  });

  it('la passe commite et laisse un fichier suivi modifié, la cible a avancé : sans-commit, jamais « conflit » (aucun rebase tenté)', () => {
    const { repo } = projet();
    const x = lancer(repo, [travail, (cwd) => {
      commit(cwd, 'fix.txt', 'fix(L1): écart de revue'); writeFileSync(join(cwd, 'fait.txt'), 'retouché, pas commité'); verdict(cwd, CORRIGE);
      commit(repo, 'autre.txt', 'la cible avance');
    }]);
    expect(x.e.etat, x.journal).toBe('sans-commit');
    expect(x.e.detail).toContain('la passe de revue laisse 1 fichier(s) non commité(s) : fait.txt —');
    expect(x.e.conflits).toBeUndefined();
    expect(x.journal).not.toContain('refusé par git');
    expect(git(repo, 'log', '--format=%s', '-1', 'main')).toBe('la cible avance');
  });

  it('la passe conforme, sans commit, qui laisse un fichier : sans-commit aussi (l\'arbre intégré serait son commit, pas ce qu\'elle a vu)', () => {
    const { repo } = projet(), cible = git(repo, 'rev-parse', 'main');
    const x = lancer(repo, [travail, (cwd) => { writeFileSync(join(cwd, 'note.txt'), 'x'); verdict(cwd, CONFORME); }]);
    expect(x.e.etat, x.journal).toBe('sans-commit');
    expect(x.e.detail).toContain('la passe de revue laisse 1 fichier(s) non commité(s) : note.txt —');
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('l\'autre sens : la passe qui commite sa correction et ne laisse rien — porte rejouée, intégré', () => {
    const { repo, portes } = projet();
    const x = lancer(repo, [travail, (cwd) => { commit(cwd, 'fix.txt', 'fix(L1): écart de revue'); verdict(cwd, CORRIGE); }, (cwd) => verdict(cwd, CONFORME)]);
    expect(x.e.etat, x.journal).toBe('integre');
    expect(portes()).toBe(2);
    expect(git(repo, 'ls-files')).toContain('fix.txt');
  });

  it('la passe pose une question ET laisse un fichier : attente d\'abord ; la réponse qui le commite reprend la boucle jusqu\'à l\'intégration', () => {
    const { repo } = projet(), raf = fauxRaf();
    const e1 = executerRun({ repo, demande: 'Rends le bouton plus clair', lot: 'L1', raf, out: () => {}, attendre: null,
      exec: fauxClaude([travail, (cwd) => { writeFileSync(join(cwd, 'reste.txt'), 'x'); writeFileSync(`${cwd}.question.md`, 'Je le garde ?'); }]) });
    expect(e1.etat).toBe('attente');
    const e2 = repondreRun(e1.id, repo, 'Non', { raf, out: () => {}, attendre: null, exec: fauxClaude([(cwd) => verdict(cwd, CONFORME)]) });
    expect(e2.etat).toBe('sans-commit');
    expect(e2.detail).toContain('laisse 1 fichier(s) non commité(s) : reste.txt —');
    const e3 = repondreRun(e2.id, repo, 'Commite-le', { raf, out: () => {}, attendre: null, exec: fauxClaude([(cwd) => { commit(cwd, 'reste.txt', 'fix(L1): reste'); verdict(cwd, CONFORME); }, (cwd) => verdict(cwd, CONFORME)]) });
    expect(e3.etat, e3.detail).toBe('integre');
    expect(git(repo, 'ls-files')).toContain('reste.txt');
  });
});

describe('seconde revue L1236 : la reprise d\'un contrat incomplet (L1254) qui laisse un fichier rend le run sans-commit', () => {
  type Pt = { texte: string; source: string; ou?: string; citation: string };
  const CONTRAT = '.cadence/contrats/L1.json', phrases = ['Exigence numéro 1 du lot.', 'Exigence numéro 2 du lot.'];
  const lecteur: Executeur = () => ({ stdout: JSON.stringify({ session_id: 'l', total_cost_usd: 0.25, subtype: 'success',
    result: `Voici le découpage :\n${JSON.stringify({ points: phrases.map((c): Pt => ({ texte: c, source: 'demande', ou: '', citation: c })) })}` }), code: 0 });
  /** Rend les points `faits` du contrat (prouvés par `fichier`, écrit) et commite le contrat et ce fichier seuls. */
  const rend = (faits: number[], fichier: string) => (cwd: string) => {
    writeFileSync(join(cwd, fichier), 'ok\n');
    const f = join(cwd, CONTRAT), c = JSON.parse(readFileSync(f, 'utf8')) as { points: { n: number; rendu?: unknown }[] };
    for (const p of c.points) if (faits.includes(p.n)) p.rendu = { fait: true, preuve: `${fichier}:1` };
    writeFileSync(f, JSON.stringify(c, null, 2));
    git(cwd, 'add', CONTRAT, fichier); git(cwd, ...ID, 'commit', '-qm', `rendu (L1) ${fichier}`);
  };
  const lancerContrat = (repo: string, sessions: ((cwd: string) => void)[]) =>
    executerRun({ repo, demande: phrases.join(' '), lot: 'L1', exec: fauxClaude(sessions), lecteur, out: () => {}, attendre: null });

  it('la reprise rend le point oublié, commite, mais laisse un fichier : sans-commit qui le nomme, ni porte ni intégration', () => {
    const repo = depot(), cible = git(repo, 'rev-parse', 'main');
    const e = lancerContrat(repo, [rend([1], 'fait.txt'), (cwd) => { rend([2], 'suite.txt')(cwd); writeFileSync(join(cwd, 'reste.txt'), 'x'); }]);
    expect(e.etat, e.detail).toBe('sans-commit');
    expect(e.detail).toMatch(/^la reprise du contrat laisse 1 fichier\(s\) non commité\(s\) : reste\.txt — /);
    expect(git(repo, 'rev-parse', 'main')).toBe(cible);
  });

  it('l\'autre sens : la même reprise sans fichier laissé — intégré', () => {
    const repo = depot();
    const e = lancerContrat(repo, [rend([1], 'fait.txt'), rend([2], 'suite.txt')]);
    expect(e.etat, e.detail).toBe('integre');
  });
});
