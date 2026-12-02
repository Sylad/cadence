import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun } from '../src/run/run.js';
import { briefEnvoye } from '../src/run/run.js';
import { commite, depot, fauxClaude, git } from './run-outils.js';

// L787 : une session ne change jamais l'état d'une demande du registre (livrée, vérifiée, abandonnée) : c'est le geste du lead après la livraison.
// Vécu 3 fois le 19-11 (maritime D-7 et D-3, codex D-2 passées « livrée » avant revue et sans rien en ligne). À l'intégration, l'état changé est remis
// (sa preuve gardée en précision datée) et dit au rapport ; si le commit de remise est refusé, la session le remet elle-même comme sur une porte rouge.
type Appel = { args: string[]; env: NodeJS.ProcessEnv };
const D = (cwd: string, id: string) => join(cwd, '.cadence', 'demandes', `${id}.json`);
const entree = (cwd: string, id: string) => JSON.parse(readFileSync(D(cwd, id), 'utf8')) as Record<string, unknown>;
const prompt = (a: Appel) => a.args[a.args.indexOf('-p') + 1];
const commiter = (cwd: string, m = 'travail') => { git(cwd, 'add', '-A'); git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', m); };
function depotAvecRegistre(): string {
  const repo = depot();
  mkdirSync(join(repo, '.cadence', 'demandes'), { recursive: true });
  writeFileSync(D(repo, 'D-1'), JSON.stringify({ id: 'D-1', texte: 'demande 1', date: '2026-11-01', etat: 'ouverte', preuve: 'L1 : test vert', precisions: [] }, null, 1));
  writeFileSync(D(repo, 'D-2'), JSON.stringify({ id: 'D-2', texte: 'demande 2', date: '2026-11-01', etat: 'ouverte', preuve: null }, null, 1));
  commiter(repo, 'registre');
  return repo;
}
/** La session fait le travail et écrit au registre ce que `change` y met. */
const session = (change: (cwd: string) => void) => (cwd: string) => { writeFileSync(join(cwd, 'fait.txt'), 'ok'); change(cwd); commiter(cwd); };
const ecrire = (cwd: string, id: string, champs: Record<string, unknown>) => writeFileSync(D(cwd, id), JSON.stringify({ ...entree(cwd, id), ...champs }, null, 1));
const sujets = (repo: string) => git(repo, 'log', '--format=%s').split('\n');

describe('cadence run : une session ne change pas l\'état d\'une demande du registre (L787)', () => {
  it('--registre D-n : D-n et une autre entrée passées « livrée » sont remises « ouverte », la preuve gardée en précision, et le rapport le dit', () => {
    const repo = depotAvecRegistre(), lignes: string[] = [];
    const livre = session((cwd) => {
      ecrire(cwd, 'D-1', { etat: 'livrée', preuve: 'L1 : test vert · commit abc : vitest 12 pass' });
      ecrire(cwd, 'D-2', { etat: 'vérifiée', preuve: 'capture d2.png' });
    });
    const e = executerRun({ repo, demande: 'x', lot: 'L9', registre: 'D-2', exec: fauxClaude([livre]), out: (l) => lignes.push(l) });
    expect(e.etat).toBe('integre');
    expect(entree(repo, 'D-1')).toMatchObject({ etat: 'ouverte', preuve: 'L1 : test vert' });
    expect(entree(repo, 'D-2')).toMatchObject({ etat: 'ouverte', preuve: null, texte: 'demande 2', lots: ['L9'], runs: [e.id] });
    expect(entree(repo, 'D-1').precisions).toEqual([{ date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), texte: `preuve écrite par la session (cadence run ${e.id}), état non changé (L787) : commit abc : vitest 12 pass` }]);
    expect((entree(repo, 'D-2').precisions as { texte: string }[])[0].texte).toMatch(/: capture d2\.png$/);
    expect(sujets(repo)[0]).toBe(`chore(L9): remet l'état de D-1, D-2 au registre des demandes (cadence run ${e.id})`);
    expect(e.detail).toMatch(/état remis au registre des demandes : D-1 livrée → ouverte, D-2 vérifiée → ouverte — la session l'avait changé ; c'est le geste du lead/);
    expect(lignes.join('\n')).toMatch(/état remis au registre des demandes : D-1 livrée → ouverte/);
  });

  it('--registre D-n : une précision ou un lot ajoutés sans changer l\'état passent tels quels, sans commit de remise ni ligne au rapport', () => {
    const repo = depotAvecRegistre();
    const precise = session((cwd) => ecrire(cwd, 'D-1', { precisions: [{ date: '2026-12-02', texte: 'servie aussi par L9' }], lots: ['L9'] }));
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([precise]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(entree(repo, 'D-1')).toMatchObject({ etat: 'ouverte', preuve: 'L1 : test vert', lots: ['L9'], precisions: [{ date: '2026-12-02', texte: 'servie aussi par L9' }] });
    expect(sujets(repo).some((s) => s.includes('remet l\'état'))).toBe(false);
    expect(e.detail).not.toMatch(/état remis/);
    expect(e.etats_remis).toBeUndefined();
  });

  it('abandonnée : l\'état, la raison et la date d\'abandon écrits par la session sont retirés', () => {
    const repo = depotAvecRegistre();
    const abandonne = session((cwd) => ecrire(cwd, 'D-1', { etat: 'abandonnée', raison: 'plus utile', abandon: '2026-12-02', etat_avant_abandon: 'ouverte' }));
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([abandonne]), out: () => {} });
    expect(e.etat).toBe('integre');
    const d1 = entree(repo, 'D-1');
    expect(d1.etat).toBe('ouverte');
    for (const k of ['raison', 'abandon', 'etat_avant_abandon']) expect(d1).not.toHaveProperty(k);
    expect(e.detail).toMatch(/D-1 abandonnée → ouverte/);
  });

  it('--demande-humaine : l\'entrée inscrite par le run et passée « livrée » par la session reste « ouverte », preuve vide', () => {
    const repo = depotAvecRegistre();
    const livre = session((cwd) => ecrire(cwd, 'D-3', { etat: 'livrée', preuve: 'test L9 vert' }));
    const e = executerRun({ repo, demande: 'il faudra un bouton', lot: 'L9', registre: 'humaine', exec: fauxClaude([livre]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(entree(repo, 'D-3')).toMatchObject({ texte: 'il faudra un bouton', etat: 'ouverte', preuve: '' });
    expect((entree(repo, 'D-3').precisions as { texte: string }[])[0].texte).toMatch(/: test L9 vert$/);
    expect(e.detail).toMatch(/D-3 livrée → ouverte/);
  });

  it('sans changement d\'état (D-n complétée par le run seulement), rien n\'est remis', () => {
    const repo = depotAvecRegistre();
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(e.detail).not.toMatch(/état remis/);
  });

  it('commit de remise refusé (hook du dépôt) : la session est reprise pour remettre l\'état elle-même ; sans quoi rien n\'est intégré', () => {
    const avecHook = () => {
      const repo = depotAvecRegistre(), hook = join(repo, '.git', 'hooks', 'commit-msg');
      writeFileSync(hook, '#!/bin/sh\ngrep -q "remet l.état" "$1" && { echo "refusé par le hook"; exit 1; }\nexit 0\n'); chmodSync(hook, 0o755);
      return repo;
    };
    const livre = session((cwd) => ecrire(cwd, 'D-1', { etat: 'livrée' })), remet = (cwd: string) => { ecrire(cwd, 'D-1', { etat: 'ouverte' }); commiter(cwd, 'D-1 ouverte'); };
    const repo = avecHook(), appels: Appel[] = [];
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([livre, remet], appels), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(entree(repo, 'D-1').etat).toBe('ouverte');
    expect(prompt(appels[1])).toMatch(/état changé au registre des demandes : D-1 livrée → ouverte ; .*cadence run n'a pas pu le remettre \(git commit : refusé par le hook\)/);
    const r = avecHook(), b = git(r, 'rev-parse', 'HEAD');
    const e2 = executerRun({ repo: r, demande: 'x', registre: 'D-2', exec: fauxClaude([livre, () => {}]), out: () => {} });
    expect(e2.etat).toBe('porte-rouge');
    expect(git(r, 'rev-parse', 'HEAD')).toBe(b);
  });

  it('le brief envoyé ne fait plus passer une demande à « livrée » ; le brief du banc reste tel quel', () => {
    const brut = readFileSync(join(import.meta.dirname, '..', 'briefs', 'bras-sequence-v2d.md'), 'utf8');
    expect(brut).toMatch(/passe-la à « livrée » avec sa preuve/);
    for (const choix of ['humaine', 'D-3']) {
      const b = briefEnvoye(brut, choix);
      expect(b).not.toMatch(/passe-la à « livrée »/);
      expect(b).toMatch(/^- Avant de commiter, relis le registre : .*ajoute à son entrée une précision datée .*un seul commit, sans retouche après\)\. Ne change jamais l'état d'une entrée \(ni « livrée », ni « vérifiée », ni « abandonnée »\) : c'est le geste du lead après la livraison/m);
    }
    const repo = depotAvecRegistre(), appels: Appel[] = [];
    executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([commite('fait.txt')], appels), out: () => {} });
    expect(prompt(appels[0])).toMatch(/ce run sert l'entrée D-2 du registre .*ne change pas son état : elle reste « ouverte », le lead la passe à « livrée » après la livraison/);
    expect(prompt(appels[0])).not.toMatch(/passe-la à « livrée »/);
  });
});
