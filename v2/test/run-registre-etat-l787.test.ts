import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  writeFileSync(D(repo, 'D-4'), JSON.stringify({ id: 'D-4', texte: 'demande 4', date: '2026-10-01', etat: 'livrée', preuve: 'L5 : commit 1a2b, en ligne', precisions: [] }, null, 1));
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
    const livre = session((cwd) => ecrire(cwd, 'D-5', { etat: 'livrée', preuve: 'test L9 vert' }));
    const e = executerRun({ repo, demande: 'il faudra un bouton', lot: 'L9', registre: 'humaine', exec: fauxClaude([livre]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(entree(repo, 'D-5')).toMatchObject({ texte: 'il faudra un bouton', etat: 'ouverte', preuve: '' });
    expect((entree(repo, 'D-5').precisions as { texte: string }[])[0].texte).toMatch(/: test L9 vert$/);
    expect(e.detail).toMatch(/D-5 livrée → ouverte/);
  });

  it('sans changement d\'état (D-n complétée par le run seulement), rien n\'est remis', () => {
    const repo = depotAvecRegistre();
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([commite('fait.txt')]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(e.detail).not.toMatch(/état remis/);
  });

  // Revue L787 (M1) : une demande déjà livrée revient avec son état ET sa preuve d'avant.
  it('entrée livrée sur la base : repassée « ouverte », preuve vidée ou réécrite sans changer l\'état, elle revient livrée avec sa preuve d\'avant', () => {
    const cas: [string, Record<string, unknown>, RegExp][] = [
      ['ouverte, preuve gardée', { etat: 'ouverte' }, /D-4 ouverte → livrée/],
      ['ouverte, preuve vidée', { etat: 'ouverte', preuve: '' }, /D-4 ouverte → livrée/],
      ['preuve vidée', { preuve: '' }, /D-4 preuve remise/],
      ['preuve réécrite', { preuve: 'L9 : autre preuve' }, /D-4 preuve remise/],
    ];
    for (const [, champs, dit] of cas) {
      const repo = depotAvecRegistre();
      const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([session((cwd) => ecrire(cwd, 'D-4', champs))]), out: () => {} });
      expect(e.etat).toBe('integre');
      expect(entree(repo, 'D-4')).toMatchObject({ etat: 'livrée', preuve: 'L5 : commit 1a2b, en ligne', texte: 'demande 4' });
      expect(e.detail).toMatch(dit);
    }
    const repo = depotAvecRegistre();
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([session((cwd) => ecrire(cwd, 'D-4', { preuve: 'L9 : autre preuve' }))]), out: () => {} });
    expect(entree(repo, 'D-4').precisions).toEqual([{ date: expect.any(String), texte: `preuve écrite par la session (cadence run ${e.id}), état non changé (L787) : L9 : autre preuve` }]);
    expect(sujets(repo)[0]).toMatch(/^chore: remet l'état de D-4 au registre/);
  });

  // Revue L787 (m1) : le texte d'origine ne se réécrit jamais ; une précision s'ajoute, datée.
  it('texte d\'origine réécrit par la session : remis, le texte écrit gardé en précision datée, et le rapport le dit', () => {
    const repo = depotAvecRegistre();
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([session((cwd) => ecrire(cwd, 'D-2', { texte: 'demande 2, reformulée' }))]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(entree(repo, 'D-2')).toMatchObject({ texte: 'demande 2', etat: 'ouverte', lots: [], runs: [e.id] });
    expect(entree(repo, 'D-2').precisions).toEqual([{ date: expect.any(String), texte: `texte réécrit par la session (cadence run ${e.id}), texte d'origine remis (L787) : demande 2, reformulée` }]);
    expect(e.detail).toMatch(/état remis au registre des demandes : D-2 texte d'origine remis — /);
    const h = depotAvecRegistre();
    const eh = executerRun({ repo: h, demande: 'il faudra un bouton', registre: 'humaine', exec: fauxClaude([session((cwd) => ecrire(cwd, 'D-5', { texte: 'un bouton', etat: 'livrée' }))]), out: () => {} });
    expect(entree(h, 'D-5')).toMatchObject({ texte: 'il faudra un bouton', etat: 'ouverte', preuve: '' });
    expect(eh.detail).toMatch(/D-5 livrée → ouverte et texte d'origine remis/);
  });

  // Revue L787 (m2) : un D-n.json rendu illisible revient à sa version de base.
  it('entrée rendue illisible par la session : remise à sa version de base, et le rapport le dit', () => {
    const repo = depotAvecRegistre(), base = readFileSync(D(repo, 'D-4'), 'utf8');
    const e = executerRun({ repo, demande: 'x', registre: 'D-2', exec: fauxClaude([session((cwd) => writeFileSync(D(cwd, 'D-4'), '{ "id": "D-4", etat: livrée'))]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(readFileSync(D(repo, 'D-4'), 'utf8')).toBe(base);
    expect(e.detail).toMatch(/D-4 illisible → version de base remise/);
  });

  // Revue L787 (m3) : une entrée supprimée par la session est restaurée (--diff-filter qui voit D, renommage compris).
  it('entrée supprimée ou renommée par la session : restaurée, et le rapport le dit', () => {
    const repo = depotAvecRegistre(), base = readFileSync(D(repo, 'D-4'), 'utf8');
    const e = executerRun({ repo, demande: 'x', lot: 'L9', registre: 'D-2', exec: fauxClaude([session((cwd) => rmSync(D(cwd, 'D-4')))]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(readFileSync(D(repo, 'D-4'), 'utf8')).toBe(base);
    expect(e.detail).toMatch(/état remis au registre des demandes : D-4 supprimée → restaurée/);
    expect(sujets(repo)[0]).toBe(`chore(L9): remet l'état de D-4 au registre des demandes (cadence run ${e.id})`);
    const h = depotAvecRegistre();
    const renomme = session((cwd) => { writeFileSync(D(cwd, 'D-9'), readFileSync(D(cwd, 'D-1'), 'utf8')); rmSync(D(cwd, 'D-1')); });
    const eh = executerRun({ repo: h, demande: 'il faudra un bouton', registre: 'humaine', exec: fauxClaude([renomme]), out: () => {} });
    expect(eh.etat).toBe('integre');
    expect(existsSync(D(h, 'D-1'))).toBe(true);
    expect(eh.detail).toMatch(/D-1 supprimée → restaurée/);
  });

  // Revue L787-r2 (n1) : D-1 copiée en D-9 puis supprimée : D-1 restaurée, la copie à id en double retirée, et le rapport nomme D-9, pas D-1.
  it('--demande-humaine : une entrée copiée sous un autre nom puis supprimée est restaurée, la copie à id en double retirée et nommée au rapport', () => {
    const h = depotAvecRegistre(), base = readFileSync(D(h, 'D-1'), 'utf8');
    const renomme = session((cwd) => { writeFileSync(D(cwd, 'D-9'), readFileSync(D(cwd, 'D-1'), 'utf8')); rmSync(D(cwd, 'D-1')); });
    const e = executerRun({ repo: h, demande: 'il faudra un bouton', lot: 'L9', registre: 'humaine', exec: fauxClaude([renomme]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(readFileSync(D(h, 'D-1'), 'utf8')).toBe(base);
    expect(existsSync(D(h, 'D-9'))).toBe(false);
    expect(git(h, 'ls-files', '.cadence/demandes').split('\n').sort()).toEqual(['D-1', 'D-2', 'D-4', 'D-5'].map((i) => `.cadence/demandes/${i}.json`));
    expect(e.detail).toMatch(/D-1 supprimée → restaurée, D-9 copie de D-1 \(id en double\) → retirée — /);
    expect(e.detail).not.toMatch(/D-1 preuve remise/);
    expect(sujets(h)[0]).toBe(`chore(L9): remet l'état de D-1, D-9 au registre des demandes (cadence run ${e.id})`);
  });

  // Revue L787-r2 (n2) : l'entrée inscrite par le run n'a pas de version de base ; illisible, elle est réécrite depuis la demande gardée dans l'état du run.
  it('--demande-humaine : l\'entrée du run rendue illisible par la session est réécrite depuis la demande, et le rapport le dit', () => {
    const repo = depotAvecRegistre();
    const casse = session((cwd) => writeFileSync(D(cwd, 'D-5'), '{ "id": "D-5", etat: livrée'));
    const e = executerRun({ repo, demande: 'il faudra un bouton', lot: 'L9', registre: 'humaine', exec: fauxClaude([casse]), out: () => {} });
    expect(e.etat).toBe('integre');
    expect(entree(repo, 'D-5')).toEqual({ id: 'D-5', texte: 'il faudra un bouton', date: e.debut.slice(0, 10), etat: 'ouverte', preuve: '', lots: ['L9'], runs: [e.id] });
    expect(e.detail).toMatch(/état remis au registre des demandes : D-5 illisible → réécrite depuis la demande du run — /);
    expect(sujets(repo)[0]).toBe(`chore(L9): remet l'état de D-5 au registre des demandes (cadence run ${e.id})`);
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
