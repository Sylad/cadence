// L947 (D-47) : cadence run enchaîne la boucle seul quand `run.loop` est déclarée. Vécu du 29-11 : revue de code, revue UX si écran, correction,
// livraison et QA étaient lancées à la main par le lead après chaque run. Ici : la revue en sous-agent de la MÊME session (reprise --resume, pas de
// session neuve), au plus 2 passes, la porte rejouée seulement sur des commits de correction, les verdicts raf review|ux posés, puis push, deliver et QA.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { executerRun, repondreRun, type Etat } from '../src/run/run.js';
import { coupesSession } from '../src/socle.js';
import { lireBoucle, lireRegeneration } from '../../scripts/regeneration.mjs';
import { conforme, suiteBoucle, verdictPose } from '../../scripts/boucle-du-run.mjs';
import { depot, fauxClaude, git, horloge, io } from './run-outils.js';

const HEBDO = "You've hit your weekly limit · resets Thu 9am (Europe/Paris)";
import { dossierTemp } from './temp.js';

type Appel = { args: string[]; env: NodeJS.ProcessEnv };
const prompt = (a: Appel) => a.args[a.args.indexOf('-p') + 1];
const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;
const id = 't@t';

/** Un dépôt dont la porte compte ses passages (`portes.log`, à côté du dépôt), un plan avec le lot L1 et `run:` donné. */
function projet(run: string, lot = '', autres = ''): { repo: string; portes: () => number } {
  const repo = depot(), log = join(repo, '..', 'portes.log');
  writeFileSync(join(repo, 'cadence.yaml'), `porte:\n  test: echo x >> ${log} && test -f fait.txt\n${run}${autres}`);
  mkdirSync(join(repo, '.cadence'), { recursive: true });
  writeFileSync(join(repo, '.cadence', 'raf.yaml'), `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: Bouton\n    status: doing\n${lot}`);
  git(repo, 'add', '-A'); git(repo, '-c', `user.email=${id}`, '-c', 'user.name=t', 'commit', '-qm', 'plan');
  return { repo, portes: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0) };
}
/** Faux raf : `list` rend le lot sans revue, toute autre commande est notée (argv) dans un journal ; à côté, un faux `cadence.js` (le bin que la
 * boucle joue pour deliver, pris à côté de raf comme bin/cadence.js de bin/raf.js) note ses arguments. */
function fauxRaf(): { raf: string; appels: () => string[][]; livraisons: () => string[] } {
  const d = dossierTemp('raf-'), f = join(d, 'raf.mjs'), log = join(d, 'log'), livre = join(d, 'livre');
  writeFileSync(f, `import { appendFileSync } from 'node:fs';\nconst a = process.argv.slice(2);\nif (a[0] === 'list') console.log('[]');\nelse appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');\n`);
  writeFileSync(join(d, 'cadence.js'), `require('node:fs').appendFileSync(${JSON.stringify(livre)}, process.argv.slice(2).join(' ') + '\\n');\n`);
  const lignes = (x: string) => (existsSync(x) ? readFileSync(x, 'utf8').trim().split('\n') : []);
  return { raf: f, appels: () => lignes(log).map((l) => JSON.parse(l) as string[]), livraisons: () => lignes(livre) };
}
const commit = (cwd: string, fichier: string, msg: string) => {
  writeFileSync(join(cwd, fichier), msg); git(cwd, 'add', '-A'); git(cwd, '-c', `user.email=${id}`, '-c', 'user.name=t', 'commit', '-qm', msg);
};
const travail = (cwd: string) => commit(cwd, 'fait.txt', 'feat(L1): bouton');
/** La passe de revue : rend son verdict (fichier hors du dépôt) et, si demandé, commite une correction. */
const revue = (v: Record<string, unknown>, corrige = false) => (cwd: string) => {
  if (corrige) commit(cwd, `fix-${Date.now()}-${Math.random()}.txt`, 'fix(L1): écart de revue');
  writeFileSync(`${cwd}.revue.json`, JSON.stringify(v));
};
const lancer = (repo: string, actions: ((cwd: string) => void)[], raf: string) => {
  const appels: Appel[] = [], o = io();
  const e = executerRun({ repo, demande: 'Rends le bouton plus clair', lot: 'L1', raf, exec: fauxClaude(actions, appels), out: o.out, attendre: null });
  return { e, appels, journal: o.l.join('\n'), etat: relire(e) };
};

describe('L947 : run.loop, la forme de la clé', () => {
  it('absente ou false : aucune boucle ; true : 2 passes et la livraison ; objet : ses valeurs', () => {
    expect(lireBoucle(undefined, 'c')).toBeNull();
    expect(lireBoucle({ loop: false }, 'c')).toBeNull();
    expect(lireBoucle({ loop: true }, 'c')).toEqual({ passes: 2, deliver: true });
    expect(lireBoucle({ loop: { passes: 1, deliver: false } }, 'c')).toEqual({ passes: 1, deliver: false });
  });
  it('mal formée : refusée par la validation de cadence.yaml, avec la clé fautive', () => {
    expect(() => lireRegeneration({ loop: { passes: 3 } }, 'cadence.yaml')).toThrow('cadence.yaml : run.loop.passes : 1 ou 2 attendu (reçu « 3 »)');
    expect(() => lireRegeneration({ loop: { qa: true } }, 'cadence.yaml')).toThrow('run.loop.qa inconnu (attendu : passes, deliver)');
    expect(() => lireRegeneration({ loop: 'oui' }, 'cadence.yaml')).toThrow('run.loop : true, false ou { passes');
  });
  it('mal formée : cadence run refuse avant de créer le worktree', () => {
    const { repo } = projet('run:\n  loop: { passes: 5 }\n');
    expect(() => executerRun({ repo, demande: 'x', lot: 'L1', exec: fauxClaude([]), out: () => {}, attendre: null })).toThrow('run.loop.passes');
    expect(git(repo, 'branch', '--list', 'cadence/run-*')).toBe('');
  });
});

describe('L947 : les règles de la boucle', () => {
  it('conforme ne prend jamais un « non conforme » ; le verdict posé garde « non conforme » en tête et dit d où il vient', () => {
    expect([conforme('conforme'), conforme('Conforme — rien'), conforme('non conforme'), conforme('non-conforme : x'), conforme(undefined)]).toEqual([true, true, false, false, false]);
    expect(verdictPose('écarts : 2', { id: 'r1', n: 2, max: 2, arret: 'à relire' })).toBe('non conforme — écarts : 2 (revue auto en session, cadence run r1, passe 2/2, L947 ; à relire)');
    expect(verdictPose('conforme', { id: 'r1', n: 1, max: 2, arret: 'x' })).toBe('conforme (revue auto en session, cadence run r1, passe 1/2, L947)');
  });
  it('après une passe : conforme, fin ; non conforme corrigé avec une passe de reste, une autre ; sinon fin sur un écart persistant', () => {
    const p = (x: object) => ({ n: 1, debut: '', sha_avant: '', rendu: true, ...x });
    expect(suiteBoucle(p({ revue: 'conforme' }), 2, false)).toEqual({ fini: true });
    expect(suiteBoucle(p({ revue: 'conforme' }), 2, true).fini).toBe(true);
    expect(suiteBoucle(p({ revue: 'conforme', ux: 'conforme' }), 2, true)).toEqual({ fini: true });
    expect(suiteBoucle(p({ revue: 'non conforme', commits: 1 }), 2, false)).toEqual({ fini: false });
    expect(suiteBoucle(p({ n: 2, revue: 'non conforme', commits: 1 }), 2, false).arret).toContain('écarts corrigés à la passe 2/2, sans nouvelle revue');
    expect(suiteBoucle(p({ revue: 'non conforme', commits: 0 }), 2, false).arret).toContain('écarts non corrigés après 1 passe');
    expect(suiteBoucle(p({ rendu: false }), 2, false).arret).toContain('n\'a pas rendu le verdict');
  });
});

describe('L947 : cadence run enchaîne la revue dans la même session', () => {
  it('sans run.loop : une seule session, ni boucle ni verdict (le run de toujours)', () => {
    const { repo } = projet(''), r = fauxRaf();
    const x = lancer(repo, [travail], r.raf);
    expect(x.e.etat).toBe('integre');
    expect(x.appels).toHaveLength(1);
    expect(x.etat.boucle).toBeUndefined();
    expect(r.appels().filter((a) => a[0] === 'review')).toEqual([]);
  });

  it('revue conforme sans correction : même session reprise, la porte n est pas rejouée, raf review posé, temps et coût comptés', () => {
    const { repo, portes } = projet('run:\n  loop: true\n'), r = fauxRaf();
    const x = lancer(repo, [travail, revue({ revue: 'conforme — rien à redire', ecarts: 0, corriges: 0 })], r.raf);
    expect(x.e.etat).toBe('integre');
    expect(x.appels).toHaveLength(2);
    expect(x.appels[1].args).toContain('--resume'); // la même session, pas une neuve (cause C2)
    expect(x.appels[1].args[x.appels[1].args.indexOf('--resume') + 1]).toBe('s1');
    const p = prompt(x.appels[1]);
    expect(p).toContain('`cadence:code-reviewer`');
    expect(p).toContain(`git diff ${x.etat.base}..HEAD`);
    expect(p).not.toContain('ux-reviewer');
    expect(portes()).toBe(1); // aucune porte de plus (C3)
    expect(x.etat.boucle).toMatchObject({ passes: [{ n: 1, rendu: true, revue: 'conforme — rien à redire', ecarts: 0, commits: 0 }] });
    expect(x.etat.boucle?.duree_s).toBeGreaterThanOrEqual(0);
    expect(x.etat.boucle?.cout_usd).toBeCloseTo(0.1);
    expect(x.etat.passes?.map((q) => q.quoi)).toEqual(['travail', 'revue de la boucle']);
    expect(r.appels().filter((a) => a[0] === 'review')).toEqual([['review', 'L1', expect.stringMatching(/^conforme — rien à redire \(revue auto en session, cadence run .+, passe 1\/2, L947\)$/)]]);
    expect(x.journal).toContain('boucle du run (run.loop, L947) : passe 1 : conforme, 0 écart(s)');
    expect(x.e.detail).not.toContain('revue conseillée'); // le lead n'a plus de revue à lancer
  });

  it('non conforme puis corrigé : la porte est rejouée sur la correction, la 2e passe relit, verdict conforme', () => {
    const { repo, portes } = projet('run:\n  loop: true\n'), r = fauxRaf();
    const x = lancer(repo, [travail, revue({ revue: 'non conforme : test manquant', ecarts: 1, corriges: 1 }, true), revue({ revue: 'conforme', ecarts: 0 })], r.raf);
    expect(x.e.etat).toBe('integre');
    expect(x.appels).toHaveLength(3);
    expect(portes()).toBe(2); // rejouée une fois, sur le commit de correction
    expect(x.etat.boucle?.passes.map((q) => [q.n, q.commits])).toEqual([[1, 1], [2, 0]]);
    expect(prompt(x.appels[2])).toContain('Passe de revue 2/2');
    expect(r.appels().find((a) => a[0] === 'review')?.[2]).toMatch(/^conforme \(revue auto en session, cadence run .+, passe 2\/2, L947\)$/);
    expect(git(repo, 'log', '--format=%s', '-1', 'main')).toBe('fix(L1): écart de revue'); // la correction est intégrée
  });

  it('écart persistant après 2 passes : intégré (porte verte), verdict non conforme posé, le lot revient au lead', () => {
    const { repo } = projet('run:\n  loop: true\n'), r = fauxRaf();
    const x = lancer(repo, [travail, revue({ revue: 'non conforme : a' }, true), revue({ revue: 'non conforme : b' }, true)], r.raf);
    expect(x.e.etat).toBe('integre');
    expect(x.appels).toHaveLength(3); // jamais de 3e passe
    expect(x.etat.boucle?.arret).toBe('écarts corrigés à la passe 2/2, sans nouvelle revue : à relire par le lead');
    expect(r.appels().find((a) => a[0] === 'review')?.[2]).toMatch(/^non conforme : b \(revue auto .+ ; écarts corrigés à la passe 2\/2/);
    expect(x.e.detail).toContain('boucle du run (run.loop, L947) : passe 1 : non conforme, 1 commit(s) de correction ; passe 2 : non conforme, 1 commit(s) de correction');
  });

  it('run.loop.passes 1 : une seule passe, même non conforme', () => {
    const { repo } = projet('run:\n  loop: { passes: 1 }\n'), r = fauxRaf();
    const x = lancer(repo, [travail, revue({ revue: 'non conforme : a' }, true)], r.raf);
    expect(x.appels).toHaveLength(2);
    expect(x.etat.boucle?.arret).toContain('passe 1/1');
  });

  it('lot visible : la revue UX est demandée et son verdict posé par raf ux ; UX non rendue = non conforme', () => {
    const { repo } = projet('run:\n  loop: { passes: 1 }\n', '    visible: true\n'), r = fauxRaf();
    const x = lancer(repo, [travail, revue({ revue: 'conforme' })], r.raf);
    expect(prompt(x.appels[1])).toContain('`cadence:ux-reviewer`');
    expect(r.appels().filter((a) => a[0] === 'ux')).toEqual([['ux', 'L1', expect.stringMatching(/^non conforme — revue UX non rendue/)]]);
    const { repo: repo2 } = projet('run:\n  loop: true\n', '    visible: true\n'), r2 = fauxRaf();
    lancer(repo2, [travail, revue({ revue: 'conforme', ux: 'conforme — contraste ok' })], r2.raf);
    expect(r2.appels().filter((a) => a[0] !== 'commits').map((a) => [a[0], a[2].split(' (')[0]])).toEqual([['review', 'conforme'], ['ux', 'conforme — contraste ok']]);
  });

  it('verdict non rendu : rien posé, la ligne le dit et la revue reste au lead', () => {
    const { repo } = projet('run:\n  loop: true\n'), r = fauxRaf();
    const x = lancer(repo, [travail, () => {}], r.raf);
    expect(x.e.etat).toBe('integre');
    expect(r.appels().filter((a) => a[0] === 'review' || a[0] === 'ux')).toEqual([]);
    expect(x.e.detail).toContain('n\'a pas rendu le verdict de sa revue');
  });

  it('question pendant la revue : le run attend ; la réponse reprend la passe dans la même session, puis s intègre', () => {
    const { repo } = projet('run:\n  loop: true\n'), r = fauxRaf(), appels: Appel[] = [];
    const exec = fauxClaude([travail, (cwd) => writeFileSync(`${cwd}.question.md`, 'Faut-il garder l ancien libellé ?'), revue({ revue: 'conforme' })], appels);
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf: r.raf, exec, out: () => {}, attendre: null });
    expect(e.etat).toBe('attente');
    const o = io();
    const fini = repondreRun(e.id, repo, 'oui', { exec, out: o.out, raf: r.raf, attendre: null });
    expect(fini.etat).toBe('integre');
    expect(fini.passes?.map((q) => q.quoi)).toEqual(['travail', 'revue de la boucle', 'revue de la boucle']);
    expect(fini.boucle?.passes).toHaveLength(1);
    expect(r.appels().filter((a) => a[0] === 'review')).toHaveLength(1);
  });

  // Revue du lot (M1) : une reprise pendant la passe de revue (réponse, quota) ne rejoue la porte que si la passe a commité une correction.
  const questionEnRevue = (corrige: boolean) => (cwd: string) => {
    if (corrige) commit(cwd, 'fix-q.txt', 'fix(L1): écart de revue');
    writeFileSync(`${cwd}.question.md`, 'Faut-il garder l ancien libellé ?');
  };
  it('question pendant la revue, sans correction : la réponse ne rejoue pas la porte (C3)', () => {
    const { repo, portes } = projet('run:\n  loop: true\n'), r = fauxRaf();
    const exec = fauxClaude([travail, questionEnRevue(false), revue({ revue: 'conforme' })]);
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf: r.raf, exec, out: () => {}, attendre: null });
    expect([e.etat, portes()]).toEqual(['attente', 1]);
    const fini = repondreRun(e.id, repo, 'oui', { exec, out: () => {}, raf: r.raf, attendre: null });
    expect(fini.etat).toBe('integre');
    expect(portes()).toBe(1);
  });
  it('question pendant la revue, après un commit de correction : la réponse rejoue la porte une fois, sur la correction', () => {
    const { repo, portes } = projet('run:\n  loop: { passes: 1 }\n'), r = fauxRaf();
    const exec = fauxClaude([travail, questionEnRevue(true), revue({ revue: 'non conforme : a' })]);
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf: r.raf, exec, out: () => {}, attendre: null });
    const fini = repondreRun(e.id, repo, 'oui', { exec, out: () => {}, raf: r.raf, attendre: null });
    expect(fini.etat).toBe('integre');
    expect(portes()).toBe(2);
    expect(git(repo, 'log', '--format=%s', '-1', 'main')).toBe('fix(L1): écart de revue');
  });
  it('quota pendant la revue, sans correction : la reprise après la remise à zéro ne rejoue pas la porte (C3)', () => {
    const { repo, portes } = projet('run:\n  loop: true\n'), r = fauxRaf(), h = horloge(), appels: Appel[] = [];
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf: r.raf, exec: fauxClaude([travail, () => HEBDO, revue({ revue: 'conforme' })], appels), out: () => {}, ...h });
    expect(e.etat).toBe('integre');
    expect(appels).toHaveLength(3);
    expect(portes()).toBe(1);
    expect(r.appels().filter((a) => a[0] === 'review')).toHaveLength(1);
  });
  it('quota pendant la revue, après un commit de correction : la reprise rejoue la porte une fois', () => {
    const { repo, portes } = projet('run:\n  loop: { passes: 1 }\n'), r = fauxRaf(), h = horloge();
    const quotaApresCorrection = (cwd: string) => { commit(cwd, 'fix-q.txt', 'fix(L1): écart de revue'); return HEBDO; };
    const e = executerRun({ repo, demande: 'x', lot: 'L1', raf: r.raf, exec: fauxClaude([travail, quotaApresCorrection, revue({ revue: 'non conforme : a' })]), out: () => {}, ...h });
    expect(e.etat).toBe('integre');
    expect(portes()).toBe(2);
  });

  // Revue du lot (m1) : une passe sans correction remet la tête jugée par la porte (les commits de run.regenerate retirés à la reprise) ;
  // si git refuse de la remettre, la porte est rejouée et la ligne dit pourquoi, au lieu d'une porte en plus muette.
  const REGEN = '  regenerate:\n    - { command: "echo g > gen.txt" }\n';
  it('run.regenerate, passe sans correction : la tête jugée est remise, la porte n est pas rejouée', () => {
    const { repo, portes } = projet(`run:\n  loop: true\n${REGEN}`), r = fauxRaf();
    const x = lancer(repo, [travail, revue({ revue: 'conforme' })], r.raf);
    expect(x.e.etat).toBe('integre');
    expect(portes()).toBe(1);
    expect(git(repo, 'show', 'main:gen.txt')).toBe('g'); // la régénération jugée par la porte est intégrée
    expect(x.etat.boucle?.passes[0].tete_refusee).toBeUndefined();
  });
  // Seconde revue de L1236 : ce test attendait « porte rejouée, dit et noté » (git reset --keep refusé par le fichier laissé, la régénération rejouée
  // le refusait, une 3e session le retirait). Une passe de revue qui laisse un fichier non commité rend désormais le run « sans-commit » avant toute
  // porte, comme le travail et la correction ; le fichier retiré à la reprise, la tête jugée est remise et la porte n'est pas rejouée.
  it('run.regenerate, passe sans correction qui laisse un fichier non commité en travers : sans-commit qui le nomme, aucune porte de plus ; retiré à la reprise : tête remise, intégré', () => {
    const { repo, portes } = projet(`run:\n  loop: true\n${REGEN}`), r = fauxRaf();
    const travers = (cwd: string) => { writeFileSync(join(cwd, 'gen.txt'), 'à la main'); revue({ revue: 'conforme' })(cwd); };
    const x = lancer(repo, [travail, travers], r.raf);
    expect(x.e.etat).toBe('sans-commit');
    expect(x.e.detail).toContain('la passe de revue laisse 1 fichier(s) non commité(s) : gen.txt —');
    expect(x.appels).toHaveLength(2);
    expect(portes()).toBe(1); // la porte du travail seule : rien n'est rejoué sur l'arbre sale
    expect(x.etat.boucle?.passes[0]).toMatchObject({ en_cours: true });
    const retire = (cwd: string) => rmSync(join(cwd, 'gen.txt'));
    const e2 = repondreRun(x.e.id, repo, 'Retire gen.txt', { raf: r.raf, exec: fauxClaude([retire]), out: () => {}, attendre: null });
    expect(e2.etat, e2.detail).toBe('integre');
    expect(portes()).toBe(1); // la tête jugée par la porte a pu être remise : pas de porte de plus
    expect(relire(e2).boucle?.passes[0]).toMatchObject({ commits: 0 });
    expect(relire(e2).boucle?.passes[0].tete_refusee).toBeUndefined();
    expect(git(repo, 'show', 'main:gen.txt')).toBe('g');
  });
});

describe('L947 : livraison et QA après la boucle', () => {
  /** Un dépôt avec un remote nu (origin) et `deliver:` déclaré. */
  function livrable(verify = '[{ url: "http://127.0.0.1:9/" }]', loop = 'true') {
    const p = projet(`run:\n  loop: ${loop}\n`, '', `deliver:\n  ci: none\n  deploy: [echo ok]\n  verify: ${verify}\n`);
    const nu = join(dossierTemp('nu-'), 'o.git');
    git(p.repo, 'init', '-q', '--bare', nu); git(p.repo, 'remote', 'add', 'origin', nu); git(p.repo, 'push', '-q', 'origin', 'main');
    return { ...p, nu };
  }

  it('conforme : push de main, cadence deliver, QA par la même session (qa-reviewer), puis le worktree est retiré', () => {
    const l = livrable(), r = fauxRaf();
    const qa = (cwd: string) => writeFileSync(`${cwd}.qa.json`, JSON.stringify({ verdict: 'conforme', defauts: 0 }));
    const x = lancer(l.repo, [travail, revue({ revue: 'conforme' }), qa], r.raf);
    expect(x.e.etat).toBe('integre');
    expect(r.livraisons()).toEqual(['deliver']);
    expect(git(l.repo, '--git-dir', l.nu, 'rev-parse', 'main')).toBe(git(l.repo, 'rev-parse', 'main')); // poussé
    expect(prompt(x.appels[2])).toContain('`cadence:qa-reviewer`');
    expect(prompt(x.appels[2])).toContain('http://127.0.0.1:9/');
    expect(x.appels[2].args).toContain('--resume');
    expect(x.etat.boucle).toMatchObject({ livraison: { ok: true, detail: 'cadence deliver vert' }, qa: { verdict: 'conforme', defauts: 0 } });
    expect(existsSync(x.e.worktree)).toBe(false);
    expect(x.journal).toContain('QA (L947) : conforme (0 défaut(s))');
    // Revue du lot (m2) : la livraison et la QA, venues après fin(), sont dites en dernière ligne et au détail de l'état
    const fin = `cadence run ${x.e.id} : integre · livraison : cadence deliver vert · QA : conforme (0 défaut(s))`;
    expect(x.journal.split('\n').at(-1)).toBe(fin);
    expect(x.etat.detail.split('\n').at(-1)).toBe('livraison : cadence deliver vert · QA : conforme (0 défaut(s))');
  });

  it('non conforme : ni push ni deliver, la ligne le dit', () => {
    const l = livrable(), r = fauxRaf();
    const x = lancer(l.repo, [travail, revue({ revue: 'non conforme : x' })], r.raf);
    expect(r.livraisons()).toEqual([]);
    expect(x.e.detail).toContain('livraison non faite : la boucle n\'a pas rendu le lot conforme');
    expect(x.journal).not.toMatch(/· livraison :/); // rien de livré, aucune ligne de livraison après la fin
    expect(existsSync(x.e.worktree)).toBe(false);
  });

  it('run.loop.deliver false : pas de livraison ; sans URL dans deliver.verify : livré, QA non jouée', () => {
    const a = livrable('[{ url: "http://127.0.0.1:9/" }]', '{ deliver: false }'), r = fauxRaf();
    lancer(a.repo, [travail, revue({ revue: 'conforme' })], r.raf);
    expect(r.livraisons()).toEqual([]);
    const b = livrable('[{ command: "true" }]'), r2 = fauxRaf();
    const x = lancer(b.repo, [travail, revue({ revue: 'conforme' })], r2.raf);
    expect(r2.livraisons()).toEqual(['deliver']);
    expect(x.appels).toHaveLength(2);
    expect(x.etat.boucle?.qa).toEqual({ non_jouee: 'aucune URL dans deliver.verify' });
    expect(x.journal.split('\n').at(-1)).toBe(`cadence run ${x.e.id} : integre · livraison : cadence deliver vert · QA non jouée : aucune URL dans deliver.verify`);
  });
});

describe('L947 : le socle garde les relecteurs de la boucle', () => {
  it('avec run.loop, les agents code-reviewer, ux-reviewer et qa-reviewer de l utilisateur ne sont plus refusés ; sans, ils le sont', () => {
    const conf = dossierTemp('conf-');
    mkdirSync(join(conf, 'agents'), { recursive: true });
    for (const n of ['code-reviewer', 'ux-reviewer', 'autre']) writeFileSync(join(conf, 'agents', `${n}.md`), `---\nname: ${n}\n---\n`);
    const env = { CLAUDE_CONFIG_DIR: conf, HOME: conf };
    const refuses = (wt: string) => ((coupesSession(wt, env, []) as { permissions?: { deny: string[] } }).permissions?.deny ?? []);
    const avec = dossierTemp('wt-'), sans = dossierTemp('wt-');
    writeFileSync(join(avec, 'cadence.yaml'), 'run:\n  loop: true\n');
    expect(refuses(avec)).toEqual(['Agent(autre)']);
    expect(refuses(sans).sort()).toEqual(['Agent(autre)', 'Agent(code-reviewer)', 'Agent(ux-reviewer)']);
  });
});

