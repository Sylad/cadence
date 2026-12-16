import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { citeLeBanc, lotCiteLeBanc, shaDePreuve } from '../src/plan/banc-preuve.js';
import { RUN_SESSION_VAR } from '../src/proc.js';
import { git } from './session-harness.js';
import { gitRepo } from './helpers.js';

// L1136 : un lot qui cite le banc (« vérifié sur le banc ») ne se clôt pas sans preuve de banc au sha de son dernier commit de travail —
// la dernière note `banc <sha> : …` du lot. Compte pro, 10-12 : 4 corrections de revue sur 8 pour banc non joué ou test -banc manquant.

function cli(repo: string, argv: string[], env: NodeJS.ProcessEnv = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let code: number;
  try {
    code = run(argv, { cwd: repo, env: { RAF_TODAY: '2026-12-16', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-16T10:00:00') }) as number;
  } catch (e) {
    err.push((e as Error).message);
    code = 1;
  }
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un dépôt au plan commité, L1 (titre `titre`) démarré ; rend le dépôt. */
function depot(titre: string): string {
  const repo = gitRepo();
  cli(repo, ['init', '--project', 'demo']);
  cli(repo, ['add', titre]);
  cli(repo, ['start', 'L1']);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'chore: plan');
  return repo;
}

/** Un commit de travail du lot ; rend son sha. */
function travail(repo: string, fichier: string, lot = 'L1'): string {
  writeFileSync(join(repo, fichier), `${fichier}\n`);
  git(repo, 'add', fichier);
  git(repo, 'commit', '-q', '-m', `feat(${lot}): ${fichier}`);
  return git(repo, 'rev-parse', 'HEAD');
}

const note = (repo: string, texte: string, env: NodeJS.ProcessEnv = {}) => cli(repo, ['note', 'L1', texte], env);

describe('L1136 — qui cite le banc', () => {
  it('la phrase, ses accords et sans accent ; pas citée entre guillemets ; pas « mesuré au banc »', () => {
    expect(citeLeBanc('Export CSV, vérifié sur le banc')).toBe(true);
    expect(citeLeBanc('à verifier au banc avant livraison')).toBe(true);
    expect(citeLeBanc('règles vérifiées sur le banc du 12-12')).toBe(true);
    // le titre de L1136 cite la phrase sans être un lot de banc
    expect(citeLeBanc('Lot qui cite le banc (« vérifié sur le banc » dans le titre) : ...')).toBe(false);
    expect(citeLeBanc('le lot dit "vérifié sur le banc" et ne l\'est pas')).toBe(false);
    expect(citeLeBanc('mesuré au banc (D-25)')).toBe(false);
    expect(citeLeBanc('vérifié sur le bancal')).toBe(false);
    // un guillemet jamais fermé ne cache pas la suite
    expect(citeLeBanc('écran 27" vérifié sur le banc')).toBe(true);
    expect(citeLeBanc('« pas fermé, vérifié sur le banc')).toBe(true);
  });

  it('une note de preuve ne fait pas, à elle seule, un lot de banc ; une autre note, si', () => {
    const lot = { title: 'Export', notes: [{ date: '2026-12-16', text: 'banc abcdef1 : vérifié sur le banc, 12/12' }] };
    expect(lotCiteLeBanc(lot)).toBe(false);
    expect(lotCiteLeBanc({ ...lot, notes: [{ date: '2026-12-16', text: 'à livrer vérifié sur le banc' }] })).toBe(true);
    expect(lotCiteLeBanc({ title: 'Export', notes: [], goal: 'vérifié au banc' })).toBe(true);
  });

  it('la forme de la preuve : banc <7 à 40 hexa> : <texte non vide>', () => {
    expect(shaDePreuve('banc ABCDEF1 : 12/12 verts')).toBe('abcdef1');
    expect(shaDePreuve('banc abcdef : court')).toBeNull();
    expect(shaDePreuve('banc abcdef1 :')).toBeNull();
    expect(shaDePreuve('banc abcdef1 12/12')).toBeNull();
    expect(shaDePreuve('rejouer le banc abcdef1 : demain')).toBeNull();
  });
});

describe('L1136 — raf done d\'un lot qui cite le banc', () => {
  it('sans preuve : refusé, avec la commande au sha du dernier commit ; --force avertit', () => {
    const repo = depot('Export, vérifié sur le banc');
    const sha = travail(repo, 'a.ts');
    const r = cli(repo, ['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('L1 cite le banc');
    expect(r.err).toContain(`raf note L1 "banc ${sha.slice(0, 12)} : <ce que le banc a montré>"`);
    const f = cli(repo, ['done', 'L1', '--force']);
    expect(f.code).toBe(0);
    expect(f.err).toMatch(/^avertissement : L1 cite le banc/m);
  });

  it('la citation peut venir d\'une note : même refus', () => {
    const repo = depot('Export');
    travail(repo, 'a.ts');
    note(repo, 'à livrer vérifié sur le banc');
    expect(cli(repo, ['done', 'L1']).err).toContain('L1 cite le banc');
  });

  it('preuve au dernier commit : clos', () => {
    const repo = depot('Export, vérifié sur le banc');
    const sha = travail(repo, 'a.ts');
    expect(note(repo, `banc ${sha.slice(0, 9)} : 12/12 verts`).code).toBe(0);
    const r = cli(repo, ['done', 'L1']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
  });

  it('séquence : banc noté puis un commit de correction — la preuve est périmée', () => {
    const repo = depot('Export, vérifié sur le banc');
    const avant = travail(repo, 'a.ts');
    note(repo, `banc ${avant} : vert`);
    const apres = travail(repo, 'b.ts');
    const r = cli(repo, ['done', 'L1']);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(`la preuve de banc du 2026-12-16 est à ${avant.slice(0, 12)}, le dernier commit du lot est ${apres.slice(0, 12)}`);
  });

  it('une preuve en retard sur un commit plus ancien écrase la plus récente : la dernière note décide, refusé', () => {
    const repo = depot('Export, vérifié sur le banc');
    const ancien = travail(repo, 'a.ts');
    const tete = travail(repo, 'b.ts');
    note(repo, `banc ${tete} : vert`);
    note(repo, `banc ${ancien} : vert (réponse d'hier)`);
    expect(cli(repo, ['done', 'L1']).code).not.toBe(0);
    note(repo, `banc ${tete} : rejoué, vert`);
    expect(cli(repo, ['done', 'L1']).code).toBe(0);
  });

  it('deux shas différents : un préfixe qui n\'est pas celui de la tête, ou d\'aucun commit, ne vaut pas preuve', () => {
    const repo = depot('Export, vérifié sur le banc');
    const autre = travail(repo, 'autre.ts', 'L9');
    travail(repo, 'a.ts');
    note(repo, `banc ${autre.slice(0, 7)} : vert`);
    expect(cli(repo, ['done', 'L1']).err).toContain('la preuve de banc du 2026-12-16 est à');
    note(repo, 'banc 0000000 : vert');
    expect(cli(repo, ['done', 'L1']).err).toContain('nomme 0000000, commit inconnu ou ambigu ici');
  });

  it('un lot qui ne cite pas le banc, ou qui le cite entre guillemets, n\'est pas gardé', () => {
    const a = depot('Export');
    travail(a, 'a.ts');
    expect(cli(a, ['done', 'L1']).code).toBe(0);
    const b = depot('Lot qui cite le banc (« vérifié sur le banc » dans le titre)');
    travail(b, 'a.ts');
    expect(cli(b, ['done', 'L1']).code).toBe(0);
  });

  it('une session de run ne pose pas la preuve elle-même ; une autre note passe', () => {
    const repo = depot('Export, vérifié sur le banc');
    const sha = travail(repo, 'a.ts');
    const r = note(repo, `banc ${sha} : vert`, { [RUN_SESSION_VAR]: 'run-x' });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('preuve de banc refusée dans une session de run (run-x)');
    expect(note(repo, 'le banc reste à jouer', { [RUN_SESSION_VAR]: 'run-x' }).code).toBe(0);
  });
});
