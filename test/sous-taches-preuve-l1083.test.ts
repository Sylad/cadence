import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { holdRepo, PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { executerRun } from '../v2/src/run/run.js';
import { appliquerAttente, ligneDeclaration, regleCloture, sousTachesCitees, sousTachesDeclarees, sousTachesDesCommits } from '../scripts/attente-fin-run.mjs';
import type { Executeur } from '../v2/src/session/claude.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L1083 : vécu 07-12 sur fonds-ecran L13 (deux runs) : le commit disait « L13/t1 non faite » (mesure sur mini-blue, seuil à valider par Sylvain) et
// la fin du run a clos t1 avec le lot. Trois revues non conformes sur une liste de mots de négation (un mot inconnu valait « fait ») : le principe est
// inversé. Une sous-tâche n'est close que si la demande la nomme ET qu'un commit du run la déclare par une ligne « Sous-taches-faites: <id> » ; une
// phrase qui la cite ne déclare rien, quels que soient ses mots. Les autres restent ouvertes et la fin du run les nomme.

const RAF_JS = () => join(testPackage(), 'bin/raf.js');

function raf(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-07' }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => new Date('2026-12-07T08:11:46Z'), stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
const taches = (dir: string, lot = 'L1') => Plan.load(join(dir, '.cadence/raf.yaml')).lot(lot).tasks.map((t) => `${t.id}:${t.status}`);
const statut = (dir: string, lot = 'L1') => Plan.load(join(dir, '.cadence/raf.yaml')).lot(lot).status;
const sortie = (s: string) => JSON.stringify({ session_id: s, total_cost_usd: 0, result: '=== FINI ===\nfait', subtype: 'success' });

/** `lot` (L1, ou un id libre de plan.idPattern comme X3.4) doing avec t1 (la mesure, hors de la demande) et t2 (le code) ouvertes ; tout commité, porte verte. */
function project(lot = 'L1'): string {
  const dir = gitRepo(tempDir());
  raf(dir, 'init', '--no-hook');
  writeFileSync(join(dir, 'cadence.yaml'), `porte:\n  test: "true"\n${lot === 'L1' ? '' : "plan:\n  idPattern: '[A-Z]+\\d+\\.\\d+'\n"}`);
  expect(raf(dir, 'add', 'Fonds d écran', ...(lot === 'L1' ? [] : ['--id', lot])).code).toBe(0);
  raf(dir, 'start', lot);
  expect(raf(dir, 'add', 'mesure sur mini-blue, seuil à valider par Sylvain', '--parent', lot).code).toBe(0);
  expect(raf(dir, 'add', 'le code du fond', '--parent', lot).code).toBe(0);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: plan');
  return dir;
}

/** La session commite chaque message de `messages`, dans l'ordre ; avec `lead`, le done du lot est mis en attente pendant le run. */
const execPour = (dir: string, messages: string[], lead: boolean, lot = 'L1'): Executeur => (_args, o) => {
  messages.forEach((m, i) => {
    writeFileSync(join(o.cwd, `fait-${i}.txt`), m);
    spawnSync('git', ['add', `fait-${i}.txt`], { cwd: o.cwd });
    spawnSync('git', ['commit', '-qm', m], { cwd: o.cwd });
  });
  if (lead) writeFileSync(join(dir, PENDING_PLAN), stringify([{ date: '2026-12-07T08:30:00.000Z', tenu: 'cadence run', argv: ['done', lot] }]));
  return { stdout: sortie('s1'), code: 0 };
};
function lancer(dir: string, demande: string, messages: string[], lead = true, lot = 'L1') {
  const lignes: string[] = [];
  const e = executerRun({ repo: dir, demande, lot, exec: execPour(dir, messages, lead, lot), out: (l) => lignes.push(l), raf: RAF_JS(), attendre: null });
  expect(e.etat, lignes.join('\n')).toBe('integre');
  return { e, lignes, texte: lignes.join('\n') };
}

/** La ligne de déclaration, en fin de message, comme le brief la demande. */
const declare = (titre: string, ...ids: string[]) => `${titre}\n\nSous-taches-faites: ${ids.join(', ')}`;

describe('L1083 : la fin d un run ne clôt qu une sous-tâche que la demande nomme ET qu un commit du run déclare faite', () => {
  it('le vécu : le commit dit « L1/t1 non faite » — t1 reste todo, le lot n est pas clos, la fin du run la nomme après sa ligne de fin', () => {
    const dir = project();
    const { e, lignes, texte } = lancer(dir, 'Fais le code du fond d écran (L1/t2)', [declare('feat(L1): fond d écran (L1/t2) ; L1/t1 non faite\n\nL1/t1 (mesure sur mini-blue) non faite : seuil à valider par Sylvain', 'L1/t2')]);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(statut(dir)).toBe('doing');
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L1']]);
    expect(e.sous_taches).toEqual(['L1/t2']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
    const fin = lignes.findIndex((l) => l.startsWith(`cadence run ${e.id} : integre`));
    const nomme = lignes.findIndex((l) => l.startsWith('sous-tâche(s) laissée(s) ouverte(s)'));
    expect(nomme, texte).toBeGreaterThan(fin);
    expect(lignes[nomme]).toBe('sous-tâche(s) laissée(s) ouverte(s) (L1083 : le run ne clôt que celles que la demande nomme et qu\'un de ses commits déclare par une ligne '
      + '« Sous-taches-faites: <id> ») : L1/t1 — chacune faite : raf done <lot>/<tâche> ; L1 ne se clôt qu\'ensuite');
    expect(JSON.parse(readFileSync(e.fichier, 'utf8')).sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('les deux conditions, une à une : nommée et déclarée, close ; nommée sans déclaration, ouverte ; déclarée sans être nommée, ouverte et dite', () => {
    const dir = project();
    // t1 : nommée par la demande, citée par un titre (« mesure faite (L1/t1) ») mais jamais déclarée. t2 : déclarée, pas nommée.
    const { e, texte } = lancer(dir, 'Fais la mesure L1/t1', ['feat(L1): mesure faite (L1/t1)', declare('feat(L1): fond d écran', 'L1/t2')]);
    expect(taches(dir)).toEqual(['t1:todo', 't2:todo']);
    expect(e.sous_taches).toBeUndefined();
    expect(e.sous_taches_hors_demande).toEqual(['L1/t2']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1', 'L1/t2']);
    expect(texte).toMatch(/« Sous-taches-faites: <id> »\) : L1\/t1, L1\/t2 ; déclarée\(s\) faite\(s\) par le run mais pas nommée\(s\) par la demande : L1\/t2 — chacune faite : raf done/);
    // L'autre côté : la même demande, la déclaration de t1 en plus — t1 est close, t2 (toujours hors de la demande) reste ouverte.
    const deux = project();
    const r = lancer(deux, 'Fais la mesure L1/t1', [declare('feat(L1): mesure', 'L1/t1'), declare('feat(L1): fond d écran', 'L1/t2')]);
    expect(taches(deux)).toEqual(['t1:done', 't2:todo']);
    expect(r.e.sous_taches).toEqual(['L1/t1']);
    expect(r.e.sous_taches_ouvertes).toEqual(['L1/t2']);
  });

  it('les formes mesurées par la revue, dans un titre de commit, laissent ouverte une sous-tâche que la demande nomme pourtant', () => {
    const dir = project();
    const { e } = lancer(dir, 'Fais L1/t1 et L1/t2', [declare('feat(L1): fond d écran', 'L1/t2'), 'docs(L1): seuil non validé par Sylvain (L1/t1)',
      'docs(L1): mesure en attente de mini-blue (L1/t1)', 'docs(L1): mesure bloquée par mini-blue (L1/t1)', 'docs(L1): mesure abandonnée (L1/t1)',
      'docs(L1): mesures non faites sur mini-blue (L1/t1)']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches).toEqual(['L1/t2']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  // L1301 (délai de 90 s atteint en CI Node 20) : un run entier par demande, plus un, jouait quatre fois le même chemin. Un seul le joue ; chaque demande
  // est jugée par `sousTachesDesCommits`, la fonction que le run appelle pour décider, sur le vrai plan et de vrais commits.
  it('les demandes mesurées par la revue (sans toucher à, pas encore, garde pour plus tard) : t1 reste ouverte, t2 déclarée est close', () => {
    const demandes = ['Fais L1/t2 sans toucher à L1/t1', 'Fais L1/t2 mais pas encore L1/t1', 'Fais L1/t2, garde L1/t1 pour plus tard'];
    // Le pire cas : le commit cite aussi t1, dans son titre et dans son corps, pour dire qu'elle n'est pas faite.
    const pire = declare('feat(L1): fond ; L1/t1 pas encore\n\nL1/t1 : en attente', 'L1/t2');
    const dir = project();
    const juge = (demande: string) => {
      const e = { repo: dir, worktree: dir, etat: 'integre', lot: 'L1', demande, sous_taches: undefined as string[] | undefined,
        sous_taches_hors_demande: undefined as string[] | undefined, sous_taches_non_lues: undefined as string | undefined };
      sousTachesDesCommits(e, 'HEAD~1', RAF_JS());
      return { closes: e.sous_taches, hors: e.sous_taches_hors_demande, nonLues: e.sous_taches_non_lues };
    };
    const rien = { closes: undefined, hors: undefined, nonLues: undefined };
    // Le scénario de la revue : aucun commit ne déclare rien, rien n'est clos.
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): fond');
    expect(demandes.map(juge)).toEqual(demandes.map(() => rien));
    git(dir, 'commit', '-q', '--allow-empty', '-m', pire);
    expect(demandes.map(juge)).toEqual(demandes.map(() => ({ ...rien, closes: ['L1/t2'] })));
    // Le run entier, une fois : ce que cette décision laisse au plan et à l'état.
    const { e } = lancer(dir, demandes[0]!, [pire]);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('toutes nommées et déclarées : toutes closes, le done du lead passe, aucune ligne de sous-tâche laissée', () => {
    const dir = project();
    const { e, texte } = lancer(dir, 'Fais L1/t1 et L1/t2', [declare('feat(L1): mesure du seuil et fond d écran', 'L1/t1', 'L1/t2')]);
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(statut(dir)).toBe('done');
    expect(e.sous_taches_ouvertes).toBeUndefined();
    expect(texte).not.toMatch(/laissée\(s\) ouverte\(s\)/);
    expect(texte).toMatch(/sous-tâche\(s\) nommée\(s\) par la demande : L1\/t1, L1\/t2 — close\(s\) quand le run s'intègre si un de ses commits la déclare faite \(ligne « Sous-taches-faites: L1\/t1 », L1083\)/);
  });

  it('lot à id pointé (plan.idPattern, X3.4) : nommée « X3.4/t1. » en fin de phrase et déclarée, close', () => {
    const dir = project('X3.4');
    const { e } = lancer(dir, 'Fais X3.4/t2 puis X3.4/t1.', [declare('feat(X3.4): fond v1.2', 'X3.4/t1', 'X3.4/t2')], true, 'X3.4');
    expect(e.sous_taches).toEqual(['X3.4/t1', 'X3.4/t2']);
    expect(taches(dir, 'X3.4')).toEqual(['t1:done', 't2:done']);
    expect(statut(dir, 'X3.4')).toBe('done');
  });

  it('un revert du run annule la déclaration du commit qu il vise : la sous-tâche reste ouverte, la fin du run dit pourquoi', () => {
    const dir = project();
    const { e, texte } = lancer(dir, 'Fais L1/t1 et L1/t2', [declare('feat(L1): mesure', 'L1/t1'), declare('feat(L1): fond v1.2', 'L1/t2'), 'Revert "feat(L1): fond v1.2"']);
    expect(taches(dir)).toEqual(['t1:done', 't2:todo']);
    expect(e.sous_taches_annulees).toEqual(['L1/t2']);
    expect(texte).toMatch(/: L1\/t2 ; déclaration annulée par un revert du run : L1\/t2 — chacune faite/);
  });

  it('donnée périmée : une sous-tâche close par le lead pendant le run n est ni rejouée ni nommée ouverte', () => {
    const dir = project();
    const exec = execPour(dir, [declare('feat(L1): fond d écran et mesure', 'L1/t1', 'L1/t2')], false);
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande: 'Fais L1/t1 et L1/t2', lot: 'L1', raf: RAF_JS(), attendre: null, out: (l) => lignes.push(l), exec: (a, o) => {
      // Le lead clôt t1 sur main pendant que le run tourne (son commit de plan, disjoint, le run s'y rebase).
      expect(raf(dir, 'done', 'L1/t1').code).toBe(0);
      git(dir, 'commit', '-qam', 'plan: L1/t1 terminé');
      return exec(a, o);
    } });
    expect(e.etat, lignes.join('\n')).toBe('integre');
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(e.sous_taches).toEqual(['L1/t2']); // t1, déjà close, n'est pas rejouée
    expect(e.sous_taches_ouvertes).toBeUndefined();
    expect(lignes.join('\n')).not.toMatch(/laissée\(s\) ouverte\(s\)/);
  });

  it('donnée périmée : une sous-tâche ajoutée au plan pendant le run, nommée par la demande et déclarée, est close (la demande est relue à l intégration)', () => {
    const dir = project();
    const exec = execPour(dir, [declare('feat(L1): la suite', 'L1/t3')], false);
    const e = executerRun({ repo: dir, demande: 'Fais L1/t3, que j ajoute au plan', lot: 'L1', raf: RAF_JS(), attendre: null, out: () => {}, exec: (a, o) => {
      expect(raf(dir, 'add', 'la suite', '--parent', 'L1').code).toBe(0);
      git(dir, 'commit', '-qam', 'plan: L1/t3 ajoutée');
      return exec(a, o);
    } });
    expect(e.etat).toBe('integre');
    expect(taches(dir)).toEqual(['t1:todo', 't2:todo', 't3:done']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1', 'L1/t2']);
  });

  it('donnée périmée : rien ne survit d un calcul précédent (état d une version d avant, reprise) — tout est recalculé à l intégration', () => {
    const dir = project();
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): fond (L1/t2)');
    const e = { repo: dir, worktree: dir, etat: 'integre', lot: 'L1', demande: 'Fais L1/t1 et L1/t2', sous_taches: ['L1/t1', 'L1/t2'] as string[] | undefined,
      sous_taches_hors_demande: ['L1/t1'] as string[] | undefined, sous_taches_annulees: ['L1/t2'] as string[] | undefined, sous_taches_non_lues: 'git log : ancien échec' as string | undefined };
    sousTachesDesCommits(e, 'HEAD~1', RAF_JS());
    expect([e.sous_taches, e.sous_taches_hors_demande, e.sous_taches_annulees, e.sous_taches_non_lues]).toEqual([undefined, undefined, undefined, undefined]);
    // Sans demande dans l'état, rien n'est nommé : une déclaration seule ne clôt pas.
    git(dir, 'commit', '-q', '--allow-empty', '-m', declare('feat(L1): fond', 'L1/t2'));
    const sans = { repo: dir, worktree: dir, etat: 'integre', lot: 'L1', sous_taches: undefined as string[] | undefined, sous_taches_hors_demande: undefined as string[] | undefined };
    sousTachesDesCommits(sans, 'HEAD~1', RAF_JS());
    expect([sans.sous_taches, sans.sous_taches_hors_demande]).toEqual([undefined, ['L1/t2']]);
  });

  it('le brief nomme les ouvertes, dit celles que la demande nomme, donne la ligne de déclaration et dit de ne pas l écrire pour une sous-tâche non faite', () => {
    const brief = (demande: string) => {
      const dir = project();
      const briefs: string[] = [];
      const exec = execPour(dir, ['feat(L1): fond d écran'], false);
      executerRun({ repo: dir, demande, lot: 'L1', raf: RAF_JS(), attendre: null, out: () => {}, exec: (a, o) => { briefs.push(a.join('\n')); return exec(a, o); } });
      return briefs[0]!;
    };
    const nommee = brief('Fais le code L1/t2');
    expect(nommee).toContain('Sous-tâches ouvertes du lot : L1/t1, L1/t2. La demande nomme : L1/t2. Quand tu as fait en entier une sous-tâche, écris dans le message du commit qui la finit '
      + 'une ligne à elle seule, sans rien d\'autre sur la ligne : « Sous-taches-faites: L1/t2 »');
    expect(nommee).toContain('la citer ailleurs (titre du commit, phrase) ne clôt rien. N\'écris pas cette ligne pour une sous-tâche non faite, partielle, en attente ou que la demande écarte');
    expect(brief('Fais le code')).toContain('Sous-tâches ouvertes du lot : L1/t1, L1/t2. La demande n\'en nomme aucune. Quand tu as fait');
  });
});

describe('L1083 : la demande nomme une sous-tâche quand elle cite son id', () => {
  it('citée, entre parenthèses ou en fin de phrase ; jamais lue dans un autre id', () => {
    expect(sousTachesCitees(['L13/t1', 'L13/t2'], 'Fais le fond (L13/t2).')).toEqual(['L13/t2']);
    expect(sousTachesCitees(['L13/t1', 'L13/t2'], 'Fais le fond')).toEqual([]);
    expect(sousTachesCitees(['X3.4/t1'], 'Fais X3.4/t1.')).toEqual(['X3.4/t1']);
    expect(sousTachesCitees(['AB-1.2/t1'], 'Fais (AB-1.2/t1). Suite ensuite')).toEqual(['AB-1.2/t1']);
    for (const autre of ['AX3.4/t1', 'B-X3.4/t1', '1.X3.4/t1', 'X3.4/t10', 'X3.4/t1.2', 'X3.4/t1-b', 'X3.4/t1/x', 'X3.45/t1']) {
      expect(sousTachesCitees(['X3.4/t1'], `Fais ${autre}`), autre).toEqual([]);
    }
  });
});

describe('L1083 : la ligne de déclaration d un commit', () => {
  const ouvertes = ['L13/t1', 'L13/t2'];
  const lit = (...messages: string[]) => sousTachesDeclarees(ouvertes, messages);
  const rien = { declarees: [], annulees: [] };

  it('une phrase qui cite la sous-tâche ne déclare rien, quels que soient ses mots : les formes mesurées par les trois revues, et les mêmes dites faites', () => {
    for (const phrase of ['docs(L13): seuil non validé (L13/t1)', 'mesure en attente de mini-blue (L13/t1)', 'mesure en cours (L13/t1)', 'mesure bloquée par mini-blue (L13/t1)',
      'mesure non effectuée (L13/t1)', 'mesure abandonnée (L13/t1)', 'measurement not run (L13/t1)', 'L13/t1 échouée', 'L13/t1 failed', 'docs(L13): mesures non faites sur mini-blue (L13/t1)',
      'les tâches non faites restent ouvertes dans src/plan.ts (L13/t1)', 'feat(L13): L13/t1 non faite', 'docs(L13): mesure (L13/t1) reportée', 'L13/t1 : pas encore',
      'feat(L13): mesure faite (L13/t1)', 'L13/t1 faite', 'fix(L13): affichage sans scintillement (L13/t1)']) {
      expect(lit(phrase), phrase).toEqual(rien);
      expect(lit(`feat(L13): fond\n\n${phrase}\n`), phrase).toEqual(rien); // dans le corps non plus
      // L'autre côté : la même phrase, suivie de la ligne de déclaration.
      expect(lit(declare(phrase, 'L13/t1')), phrase).toEqual({ declarees: ['L13/t1'], annulees: [] });
    }
  });

  it('la ligne : la clé, des ids séparés par des virgules, rien d autre — deux lignes proches, deux résultats', () => {
    for (const oui of ['Sous-taches-faites: L13/t1', 'Sous-taches-faites:L13/t1', 'Sous-taches-faites : L13/t1', 'Sous-tâches-faites: L13/t1', 'Sous-tâches-faites: L13/t1',
      'sous-taches-faites: L13/t1', 'SOUS-TACHES-FAITES: L13/t1', 'Sous-taches-faites: L13/t1  ', 'Sous-taches-faites: L13/t1\r', 'Sous-taches-faites: L13/t9, L13/t1']) {
      expect(lit(`feat(L13): mesure\n\n${oui}\n`).declarees, oui).toEqual(['L13/t1']);
    }
    expect(lit('Sous-taches-faites: L13/t1').declarees).toEqual(['L13/t1']); // en titre aussi : c'est une ligne du message
    expect(lit('feat(L13): tout\n\nSous-taches-faites: L13/t1,L13/t2').declarees).toEqual(ouvertes);
    expect(lit('feat(L13): tout\n\nSous-taches-faites: L13/t2\nSous-taches-faites: L13/t1').declarees).toEqual(ouvertes);
    for (const non of ['Sous-taches-faites: L13/t1 (sauf la mesure)', 'Sous-taches-faites: L13/t1, pas L13/t2', 'Sous-taches-faites: aucune, L13/t1 attend', 'Sous-taches-faites: L13/t1.',
      'Sous-taches-faites: L13/t1 L13/t2', 'Sous-taches-non-faites: L13/t1', 'Sous-taches-a-faire: L13/t1', 'Sous-taches-faites', 'Sous-taches-faites: ', 'Pas de Sous-taches-faites: L13/t1',
      '  Sous-taches-faites: L13/t1', '> Sous-taches-faites: L13/t1', '\x1eSous-taches-faites: L13/t1', 'Sous-taches faites: L13/t1', 'Sous-taches-faites: L13/t10', 'Sous-taches-faites: L19/t1',
      'Sous-taches-faites: AL13/t1', 'Sous-taches-faites: L13/t1/x', 'Sous-taches-faites: t1', 'Sous-taches-faites? L13/t1', 'Sous-taches-faites: non, L13/t1']) {
      expect(lit(`feat(L13): mesure\n\n${non}\n`), non).toEqual(rien);
    }
  });

  it('un revert annule la déclaration du commit dont il porte le titre, et lui seul ; le commit qui rétablit redéclare', () => {
    const t1 = declare('fix(L13): fond v1.2', 'L13/t1'), t2 = declare('feat(L13): code', 'L13/t2');
    expect(lit(t1, t2, 'Revert "fix(L13): fond v1.2"\n\nThis reverts commit 1234567.')).toEqual({ declarees: ['L13/t2'], annulees: ['L13/t1'] });
    expect(lit(t1, t2, 'revert(L13): fix(L13): fond v1.2')).toEqual({ declarees: ['L13/t2'], annulees: ['L13/t1'] });
    expect(lit(t1, t2, 'revert: feat(L13): code')).toEqual({ declarees: ['L13/t1'], annulees: ['L13/t2'] });
    // Le revert du revert ne rétablit rien (le doute laisse ouvert) ; avec sa ligne, il redéclare.
    expect(lit(t1, 'Revert "fix(L13): fond v1.2"', 'Revert "Revert "fix(L13): fond v1.2""')).toEqual({ declarees: [], annulees: ['L13/t1'] });
    expect(lit(t1, 'Revert "fix(L13): fond v1.2"', 'Reapply "fix(L13): fond v1.2"')).toEqual({ declarees: [], annulees: ['L13/t1'] });
    expect(lit(t1, 'Revert "fix(L13): fond v1.2"', declare('Reapply "fix(L13): fond v1.2"', 'L13/t1'))).toEqual({ declarees: ['L13/t1'], annulees: [] });
    // Un revert n'annule que ce qui le précède.
    expect(lit('Revert "fix(L13): fond v1.2"', t1)).toEqual({ declarees: ['L13/t1'], annulees: [] });
    // Un titre qui parle de revert sans en être un n'annule rien.
    expect(lit(t1, 'docs(L13): Revert "fix(L13): fond v1.2" expliqué', 'fix(L13): reverting nothing')).toEqual({ declarees: ['L13/t1'], annulees: [] });
  });

  it('deux commits de même titre : le revert annule les deux ; un revert qui ne vise aucun commit du run annule toutes les déclarations d avant lui', () => {
    const a = declare('fix(L13): retouche', 'L13/t1'), b = declare('fix(L13): retouche', 'L13/t2');
    expect(lit(a, b, 'Revert "fix(L13): retouche"')).toEqual({ declarees: [], annulees: ouvertes });
    expect(lit(a, declare('feat(L13): code', 'L13/t2'), 'revert(L13): retire le fond')).toEqual({ declarees: [], annulees: ouvertes });
    expect(lit(a, 'Revert "feat(L0): commit de main"', declare('feat(L13): code', 'L13/t2'))).toEqual({ declarees: ['L13/t2'], annulees: ['L13/t1'] });
  });
});

/** Un raf qui joue le vrai pour tout, sauf `attente appliquer` (ou `list`) dont `remplace` donne le corps. */
function fauxRaf(remplace: { appliquer?: string; list?: string }): string {
  const f = join(tempDir(), 'raf-faux.mjs');
  writeFileSync(f, `import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const vrai = (...a) => spawnSync(process.execPath, [${JSON.stringify(RAF_JS())}, ...a], { cwd: process.cwd(), encoding: 'utf8' });
const argv = process.argv.slice(2);
if (argv[0] === 'attente' && argv[1] === 'appliquer') { ${remplace.appliquer ?? ''} }
if (argv[0] === 'list') { ${remplace.list ?? ''} }
const r = vrai(...argv);
process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status ?? 1);
`);
  return f;
}
const integre = (dir: string) => ({ repo: dir, etat: 'integre', lot: 'L1', sous_taches: ['L1/t1', 'L1/t2'] as string[] | undefined, sous_taches_ouvertes: undefined as string[] | undefined });

describe('L1083 revue r1 : ce que la fin du run dit quand raf tombe', () => {
  it('raf arrêté après avoir clos t1, avant t2 : t2 est nommée, clôture jamais enregistrée, avec son raf done — pas « rejoue l attente » seul', () => {
    const dir = project();
    const raf = fauxRaf({ appliquer: "vrai('done', 'L1/t1'); process.kill(process.pid, 'SIGKILL');" });
    const e = integre(dir);
    const lignes = appliquerAttente(e, raf);
    const texte = lignes.join('\n');
    expect(taches(dir)).toEqual(['t1:done', 't2:todo']);
    expect(texte).toMatch(/déclarée\(s\) faite\(s\) par le run, encore ouverte\(s\), leur clôture jamais enregistrée : raf arrêté avant elle : L1\/t2 — chacune : raf done L1\/t2/);
    expect(texte).not.toMatch(/L1\/t1/);
    expect(texte).not.toMatch(/laissée\(s\) ouverte\(s\)/);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t2']);
  });

  it('raf en échec qui garde t2 dans l attente : t2 est dite retenue (rejouer l attente la clôt), pas perdue', () => {
    const dir = project();
    const ligne = "- date: '2026-12-07T08:30:00.000Z'\\n  tenu: cadence run\\n  argv:\\n    - done\\n    - L1/t2\\n";
    const raf = fauxRaf({ appliquer: `vrai('done', 'L1/t1'); writeFileSync(${JSON.stringify(join(dir, PENDING_PLAN))}, "${ligne}"); console.error('raf: 1 restée(s) en attente'); process.exit(1);` });
    const e = integre(dir);
    const texte = appliquerAttente(e, raf).join('\n');
    expect(texte).toMatch(/leur clôture retenue dans l'attente : L1\/t2 — raf attente appliquer/);
    expect(texte).not.toMatch(/jamais enregistrée/);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t2']);
  });

  it('attente réussie : les sous-tâches closes par le run ne sont pas nommées, les autres le sont ; une note sur une sous-tâche close entre-temps n est pas dite', () => {
    const dir = project();
    // t2 notée « hors demande » et « annulée » par un calcul que le plan a dépassé (elle est close ici) : seule t1, ouverte, est nommée, sans note.
    const e = { ...integre(dir), sous_taches: ['L1/t2'], sous_taches_hors_demande: ['L1/t2'], sous_taches_annulees: ['L1/t2'] };
    const texte = appliquerAttente(e, RAF_JS()).join('\n');
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(texte).toMatch(/laissée\(s\) ouverte\(s\) \(L1083 : .*\) : L1\/t1 — /);
    expect(texte).not.toMatch(/pas nommée|annulée|encore ouverte|L1\/t1, L1\/t2/);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('raf list en échec après l attente : la fin du run le dit au lieu de ne rien nommer ; lu, elle nomme', () => {
    const dir = project();
    const raf = fauxRaf({ list: "console.error('raf: .cadence/raf.yaml illisible'); process.exit(2);" });
    const e = { ...integre(dir), sous_taches: undefined };
    expect(appliquerAttente(e, raf)).toEqual(["⚠ sous-tâches de L1 non relues après l'attente (raf list : raf: .cadence/raf.yaml illisible) : celles laissées ouvertes ne sont pas nommées — raf list pour les voir"]);
    expect(e.sous_taches_ouvertes).toBeUndefined();
    const lu = { ...integre(dir), sous_taches: undefined };
    expect(appliquerAttente(lu, RAF_JS()).join('\n')).toMatch(/« Sous-taches-faites: <id> »\) : L1\/t1, L1\/t2 — /);
  });
});

describe('L1083 revue r2 : les messages des commits, lus en entier ou pas du tout', () => {
  it('un corps de plus de 1 Mio ne fait perdre ni sa déclaration, placée après lui, ni celle du commit suivant', () => {
    const dir = project();
    // Le corps passe par un fichier : un argument de 1,6 Mo dépasse ce qu'une ligne de commande porte.
    const messages = tempDir();
    const commiter = (cwd: string, n: number, message: string) => {
      writeFileSync(join(cwd, `fait-${n}.txt`), 'x');
      writeFileSync(join(messages, `message-${n}.txt`), message);
      spawnSync('git', ['add', `fait-${n}.txt`], { cwd });
      expect(spawnSync('git', ['commit', '-qF', join(messages, `message-${n}.txt`)], { cwd }).status).toBe(0);
    };
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande: 'Fais L1/t1 et L1/t2', lot: 'L1', raf: RAF_JS(), attendre: null, out: (l) => lignes.push(l), exec: (_a, o) => {
      commiter(o.cwd, 0, `feat(L1): fond\n\n${'journal '.repeat(200_000)}\n\nSous-taches-faites: L1/t2\n`);
      commiter(o.cwd, 1, 'docs(L1): mesure\n\nSous-taches-faites: L1/t1\n');
      return { stdout: sortie('s1'), code: 0 };
    } });
    expect(e.etat, lignes.join('\n').slice(0, 2000)).toBe('integre');
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(e.sous_taches_non_lues).toBeUndefined();
  });

  it('un 0x1e dans le corps d un commit ne fait pas lire la suite comme un autre message', () => {
    const dir = project();
    lancer(dir, 'Fais L1/t1 et L1/t2', ['feat(L1): fond\n\nSous-taches-faites: L1/t2\nextrait copié :\n\x1eSous-taches-faites: L1/t1\n']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
  });

  it('git log en échec : rien n est clos sur une lecture manquée, même nommé par la demande, et la fin du run dit la vraie raison', () => {
    const dir = project();
    const e = { ...integre(dir), worktree: dir, demande: 'Fais L1/t1 et L1/t2', sous_taches_non_lues: undefined as string | undefined };
    sousTachesDesCommits(e, 'ref-absente', RAF_JS());
    expect(e.sous_taches).toBeUndefined();
    expect(e.sous_taches_non_lues).toMatch(/^git log : .*ref-absente/);
    const texte = appliquerAttente(e, RAF_JS()).join('\n');
    expect(taches(dir)).toEqual(['t1:todo', 't2:todo']);
    expect(texte).toMatch(/laissée\(s\) ouverte\(s\) \(L1083 : les messages des commits du run n'ont pas été lus \(git log : .*\)\) : L1\/t1, L1\/t2 — /);
    expect(texte).not.toMatch(/que la demande nomme/);
    // L'autre côté : lu, la raison n'est plus dite et la déclaration compte.
    git(dir, 'commit', '-q', '--allow-empty', '-m', declare('feat(L1): mesure', 'L1/t1'));
    const lu = { ...integre(dir), worktree: dir, demande: 'Fais L1/t1 et L1/t2', sous_taches: undefined, sous_taches_non_lues: 'git log : ancien échec' as string | undefined };
    sousTachesDesCommits(lu, 'HEAD~1', RAF_JS());
    expect(lu.sous_taches).toEqual(['L1/t1']);
    expect(lu.sous_taches_non_lues).toBeUndefined();
  });

  it('raf list en échec à l intégration : rien n est clos, même nommé et déclaré, et la fin du run dit que les messages n ont pas été lus', () => {
    const dir = project();
    git(dir, 'commit', '-q', '--allow-empty', '-m', declare('feat(L1): fond', 'L1/t1', 'L1/t2'));
    const marque = join(tempDir(), 'vu');
    // raf list échoue une fois (à l'intégration), puis répond (à la fin du run).
    const raf = fauxRaf({ list: `const fs = await import('node:fs'); if (!fs.existsSync(${JSON.stringify(marque)})) { fs.writeFileSync(${JSON.stringify(marque)}, ''); console.error('raf: plan verrouillé'); process.exit(2); }` });
    const e = { ...integre(dir), worktree: dir, demande: 'Fais L1/t1 et L1/t2', sous_taches: ['L1/t1'] as string[] | undefined, sous_taches_non_lues: undefined as string | undefined };
    sousTachesDesCommits(e, 'HEAD~1', raf);
    expect(e.sous_taches).toBeUndefined();
    expect(e.sous_taches_non_lues).toBe('raf list : raf: plan verrouillé');
    const texte = appliquerAttente(e, raf).join('\n');
    expect(taches(dir)).toEqual(['t1:todo', 't2:todo']);
    expect(texte).toMatch(/\(L1083 : les messages des commits du run n'ont pas été lus \(raf list : raf: plan verrouillé\)\) : L1\/t1, L1\/t2 — /);
    // L'autre côté : le même dépôt, raf list qui répond — les deux sont closes.
    const lu = { ...integre(dir), worktree: dir, demande: 'Fais L1/t1 et L1/t2', sous_taches: undefined };
    sousTachesDesCommits(lu, 'HEAD~1', RAF_JS());
    expect(lu.sous_taches).toEqual(['L1/t1', 'L1/t2']);
  });
});

describe('L1083 revue r2 : ce que la fin du run dit de l attente', () => {
  const attente = (dir: string, ...ecritures: string[][]) => writeFileSync(join(dir, PENDING_PLAN), stringify(ecritures.map((argv) => ({ date: '2026-12-07T08:30:00.000Z', tenu: 'cadence run', argv }))));

  it('second avis : une note en attente qui contient « raf done L1/t2 » n est pas une clôture en file ; le vrai done en file l est', () => {
    const dir = project();
    const raf = (...ecritures: string[][]) => fauxRaf({ appliquer: `vrai('done', 'L1/t1'); writeFileSync(${JSON.stringify(join(dir, PENDING_PLAN))}, ${JSON.stringify(stringify(ecritures.map((argv) => ({ date: '2026-12-07T08:30:00.000Z', tenu: 'cadence run', argv }))))}); console.error('raf: 1 restée(s) en attente'); process.exit(1);` });
    const e = integre(dir);
    const texte = appliquerAttente(e, raf(['note', 'L1', 'prévoir raf done L1/t2 demain'], ['note', 'L1', 'x\n2026-12-07 08:30  raf done L1/t2  (tenu par cadence run)'])).join('\n');
    expect(texte).toMatch(/leur clôture jamais enregistrée : raf arrêté avant elle : L1\/t2 — chacune : raf done L1\/t2/);
    expect(texte).not.toMatch(/retenue dans l'attente/);
    const vraie = integre(dir);
    expect(appliquerAttente(vraie, raf(['note', 'L1', 'rien'], ['done', 'L1/t2'])).join('\n')).toMatch(/leur clôture retenue dans l'attente : L1\/t2 — raf attente appliquer/);
  });

  it('second avis : le lead rejoue la file juste après la lecture du plan — t2, close à l instant, n est dite ni ouverte ni « jamais enregistrée »', () => {
    const dir = project();
    const marque = join(tempDir(), 'vu');
    const raf = fauxRaf({
      appliquer: `vrai('done', 'L1/t1'); writeFileSync(${JSON.stringify(join(dir, PENDING_PLAN))}, ${JSON.stringify(stringify([{ date: '2026-12-07T08:30:00.000Z', tenu: 'cadence run', argv: ['done', 'L1/t2'] }]))}); console.error('raf: 1 restée(s) en attente'); process.exit(1);`,
      // Le plan est lu (t2 encore ouverte), puis le lead rejoue la file avant que la lecture soit rendue.
      list: `const fs = await import('node:fs'); if (!fs.existsSync(${JSON.stringify(marque)})) { fs.writeFileSync(${JSON.stringify(marque)}, ''); const r = vrai(...argv); spawnSync(process.execPath, [${JSON.stringify(RAF_JS())}, 'attente', 'appliquer'], { cwd: process.cwd() }); process.stdout.write(r.stdout); process.exit(0); }`,
    });
    const e = integre(dir);
    const texte = appliquerAttente(e, raf).join('\n');
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(texte).not.toMatch(/L1\/t2/);
    expect(e.sous_taches_ouvertes).toBeUndefined();
  });

  it('second avis (mineur) : raf interrompu après son dernier commit, file vide — la fin du run ne dit pas « des écritures restent en attente », ni de rejouer', () => {
    const dir = project();
    const raf = fauxRaf({ appliquer: "vrai('attente', 'appliquer', '--sous-taches', 'L1/t1,L1/t2'); process.kill(process.pid, 'SIGKILL');" });
    const e = { ...integre(dir), attente_restee: undefined as string | undefined };
    const texte = appliquerAttente(e, raf).join('\n');
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(texte).toBe('⚠ raf attente appliquer ne s\'est pas terminé (SIGKILL), mais plus rien n\'est en attente : rien à rejouer — raf list pour voir le plan');
    expect(e.attente_restee).toBeUndefined();
    // L'autre côté : une écriture restée dans la file, l'alerte et la commande qui la rejoue sont dites.
    const reste = project();
    attente(reste, ['done', 'L1']);
    const r = { ...integre(reste), sous_taches: ['L1/t2'] as string[] | undefined, attente_restee: undefined as string | undefined };
    const t = appliquerAttente(r, fauxRaf({ appliquer: "vrai('done', 'L1/t2'); process.kill(process.pid, 'SIGKILL');" })).join('\n');
    expect(t).toMatch(/⚠ plan en attente : des écritures restent en attente à la fin du run/);
    expect(t).toMatch(/puis : raf attente appliquer/);
    expect(r.attente_restee).toBe('raf attente appliquer : code SIGKILL');
  });

  it('donnée périmée : une attente restée à une fin précédente n est plus rappelée quand la suivante passe', () => {
    const dir = project();
    const e = { ...integre(dir), attente_restee: 'raf done L1 refusé' as string | undefined };
    appliquerAttente(e, RAF_JS());
    expect(e.attente_restee).toBeUndefined();
  });
});

// Revue L1083 r4 : « raf done L1 » pendant un run de L1 disait encore l'ancienne règle (« close s'il s'intègre en la citant … titre d'un commit »). Le
// lead qui s'y fiait faisait citer la sous-tâche dans un titre : elle restait ouverte. Le message est comparé ici à la règle que le run applique : la
// ligne qu'il donne est jouée par un vrai run, et ce qu'il dit ne rien clore aussi.
describe('L1083 revue r4 : ce que raf done <lot> annonce pendant un run du lot est la règle que le run applique', () => {
  /** La note de `raf done <lot>` mis en attente pendant qu'un run de ce lot tient le dépôt, et la ligne de déclaration qu'elle donne entre « ». */
  function annonce(dir: string, lot = 'L1') {
    const unhold = holdRepo(dir, 'run', 'cadence run R1');
    try {
      const tenu = join(dir, '.git/cadence/tenu');
      const f = join(tenu, readdirSync(tenu).find((x) => x.startsWith('run-'))!);
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), lot }));
      const r = raf(dir, 'done', lot);
      expect(r.code, r.err).toBe(0);
      const note = r.out.split('\n').find((l) => l.includes(`cadence run R1 porte ${lot} :`))!;
      expect(note, r.out).toBeDefined();
      return { note, ligne: /« ([^»]+) »/.exec(note)![1]! };
    } finally {
      unhold();
    }
  }

  it('deux sous-tâches ouvertes : la note est la phrase du module qui applique la règle, et sa ligne, écrite dans un commit, clôt ce que la demande nomme', () => {
    const dir = project();
    const { note, ligne } = annonce(dir);
    expect(note).toContain(`cadence run R1 porte L1 : ${regleCloture(['L1/t1', 'L1/t2'])} ; sinon raf done L1 restera en attente`);
    expect(note).toContain('ne sont closes à son intégration que si la demande du run les nomme ET qu\'un de ses commits les déclare faites');
    expect(note).not.toMatch(/en la citant|titre d'un commit du run, sans négation/);
    expect(ligne).toBe(ligneDeclaration(['L1/t1', 'L1/t2']));
    // La ligne du message, lue par le lecteur du run : elle déclare ; la même derrière un autre mot, non.
    expect(sousTachesDeclarees(['L1/t1', 'L1/t2'], [`feat(L1): fond\n\n${ligne}`]).declarees).toEqual(['L1/t1', 'L1/t2']);
    expect(sousTachesDeclarees(['L1/t1', 'L1/t2'], [`feat(L1): fond\n\nvoir ${ligne}`]).declarees).toEqual([]);
    // Jouée par un vrai run dont la demande nomme les deux : closes, le done du lead (déjà en attente) passe.
    const { texte } = lancer(dir, 'Fais L1/t1 et L1/t2', [`feat(L1): fond\n\n${ligne}`], false);
    expect(taches(dir), texte).toEqual(['t1:done', 't2:done']);
    expect(statut(dir)).toBe('done');
    expect(readPending(dir)).toEqual([]);
  });

  it('les deux « ET » de la note, un à un : sa ligne sans que la demande nomme, ou la demande sans sa ligne (citée dans un titre, l ancienne règle), ne clôt rien', () => {
    const horsDemande = project();
    const a = annonce(horsDemande);
    lancer(horsDemande, 'Fais le code du fond', [`feat(L1): fond\n\n${a.ligne}`], false);
    expect(taches(horsDemande)).toEqual(['t1:todo', 't2:todo']);
    expect(readPending(horsDemande).map((w) => w.argv)).toEqual([['done', 'L1']]);

    const titre = project();
    annonce(titre);
    lancer(titre, 'Fais L1/t1 et L1/t2', ['feat(L1): L1/t1 et L1/t2 faites'], false);
    expect(taches(titre)).toEqual(['t1:todo', 't2:todo']);
    expect(statut(titre)).toBe('doing');
  });

  it('une seule sous-tâche ouverte : la note est au singulier et sa ligne clôt la sous-tâche nommée', () => {
    const dir = project();
    expect(raf(dir, 'done', 'L1/t1').code).toBe(0);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'plan: t1 close');
    const { note, ligne } = annonce(dir);
    expect(note).toContain(`cadence run R1 porte L1 : ${regleCloture(['L1/t2'])} ;`);
    expect(note).toContain('L1/t2 n\'est close à son intégration que si la demande du run la nomme ET qu\'un de ses commits la déclare faite');
    expect(ligne).toBe('Sous-taches-faites: L1/t2');
    lancer(dir, 'Fais le code L1/t2', [`feat(L1): fond\n\n${ligne}`], false);
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(statut(dir)).toBe('done');
  });

  it('la clé lue par le run est la clé dite : la ligne de ligneDeclaration déclare, avec ou sans accent ; une autre clé, non', () => {
    expect(sousTachesDeclarees(['L1/t1'], [`x\n\n${ligneDeclaration(['L1/t1'])}`]).declarees).toEqual(['L1/t1']);
    expect(sousTachesDeclarees(['L1/t1'], ['x\n\nSous-tâches-faites: L1/t1']).declarees).toEqual(['L1/t1']);
    expect(sousTachesDeclarees(['L1/t1'], ['x\n\nSous-taches-fâites: L1/t1']).declarees).toEqual([]);
    expect(sousTachesDeclarees(['L1/t1'], ['x\n\nSous-taches-non-faites: L1/t1']).declarees).toEqual([]);
  });
});
