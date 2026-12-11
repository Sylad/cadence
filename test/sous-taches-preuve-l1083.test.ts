import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { executerRun } from '../v2/src/run/run.js';
import { appliquerAttente, lectureSousTaches, sousTachesCitees, sousTachesDesCommits } from '../scripts/attente-fin-run.mjs';
import type { Executeur } from '../v2/src/session/claude.js';
import { gitRepo, tempDir, testPackage } from './helpers.js';

// L1083 : vécu 07-12 sur fonds-ecran L13 (deux runs) : le commit disait « L13/t1 non faite » (mesure sur mini-blue, seuil à valider par Sylvain) et
// la fin du run a clos t1 avec le lot. Une sous-tâche n'est close que si la demande la nomme ou qu'un titre de commit du run la cite comme faite ;
// les autres restent todo et la fin du run les nomme. Mesure : 0 sous-tâche marquée done sans un commit (ou la demande) qui la cite comme faite.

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

describe('L1083 : la fin d un run ne clôt que les sous-tâches que la demande nomme ou qu un commit du run cite comme faites', () => {
  it('le vécu : le commit dit « L1/t1 non faite » — t1 reste todo, le lot n est pas clos, la fin du run la nomme', () => {
    const dir = project();
    // Le titre cite t2 (faite) ; le corps dit t1 non faite et la cite : rien du corps ne clôt.
    const { e, lignes, texte } = lancer(dir, 'Fais le code du fond d écran', ['feat(L1): fond d écran (L1/t2)\n\nL1/t1 (mesure sur mini-blue) non faite : seuil à valider par Sylvain']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(statut(dir)).toBe('doing');
    expect(readPending(dir).map((w) => w.argv)).toEqual([['done', 'L1']]);
    expect(e.sous_taches).toEqual(['L1/t2']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
    const fin = lignes.findIndex((l) => l.startsWith(`cadence run ${e.id} : integre`));
    const nomme = lignes.findIndex((l) => l.startsWith('sous-tâche(s) laissée(s) ouverte(s)'));
    expect(nomme, texte).toBeGreaterThan(fin);
    expect(lignes[nomme]).toMatch(/\(L1083\) : L1\/t1 — /);
    expect(JSON.parse(readFileSync(e.fichier, 'utf8')).sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('un titre de commit qui nie la sous-tâche ne la clôt pas, même s il la cite', () => {
    const dir = project();
    const { e } = lancer(dir, 'Fais le code du fond d écran', ['feat(L1): fond d écran (L1/t2)', 'docs(L1): L1/t1 non faite, à mesurer sur mini-blue']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('le dernier titre a le dernier mot : faite puis revert reste ouverte ; niée puis faite est close', () => {
    const dir = project();
    lancer(dir, 'Fais tout', ['feat(L1): mesure faite (L1/t1)', 'Revert "feat(L1): mesure faite (L1/t1)"', 'docs(L1): L1/t2 non faite', 'feat(L1): fond d écran (L1/t2)']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
  });

  it('nommée par la demande puis niée par un commit du run : le commit, plus récent, l emporte', () => {
    const dir = project();
    const { e } = lancer(dir, 'Fais L1/t1 et L1/t2', ['feat(L1): fond d écran (L1/t2)', 'docs(L1): L1/t1 pas faite, mini-blue injoignable']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches).toEqual(['L1/t2']);
  });

  it('une demande qui exclut la sous-tâche ne la nomme pas', () => {
    const dir = project();
    const { e, lignes } = lancer(dir, 'Fais le code du fond (L1/t2), pas la mesure L1/t1 qui attend Sylvain', ['feat(L1): fond d écran']);
    // La phrase niée ne nomme rien, t2 comprise : elle reste ouverte, nommée à la fin, plutôt que close sur une lecture douteuse.
    expect(e.sous_taches).toBeUndefined();
    expect(lignes.join('\n')).not.toMatch(/citée\(s\) par la demande/);
    expect(taches(dir)).toEqual(['t1:todo', 't2:todo']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1', 'L1/t2']);
  });

  it('toutes citées comme faites : toutes closes, le done du lead passe, aucune ligne de sous-tâche laissée', () => {
    const dir = project();
    const { e, texte } = lancer(dir, 'Fais le lot', ['feat(L1): mesure du seuil (L1/t1)', 'feat(L1): fond d écran (L1/t2)']);
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(statut(dir)).toBe('done');
    expect(e.sous_taches_ouvertes).toBeUndefined();
    expect(texte).not.toMatch(/laissée\(s\) ouverte\(s\)/);
  });

  it('donnée périmée : une sous-tâche close par le lead pendant le run n est ni rejouée ni nommée ouverte', () => {
    const dir = project();
    const exec = execPour(dir, ['feat(L1): fond d écran (L1/t2)'], false);
    const lignes: string[] = [];
    const e = executerRun({ repo: dir, demande: 'Fais L1/t1 et L1/t2', lot: 'L1', raf: RAF_JS(), attendre: null, out: (l) => lignes.push(l), exec: (a, o) => {
      // Le lead clôt t1 sur main pendant que le run tourne (son commit de plan, disjoint, le run s'y rebase).
      expect(raf(dir, 'done', 'L1/t1').code).toBe(0);
      git(dir, 'commit', '-qam', 'plan: L1/t1 terminé');
      return exec(a, o);
    } });
    expect(e.etat, lignes.join('\n')).toBe('integre');
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(e.sous_taches_ouvertes).toBeUndefined();
    expect(lignes.join('\n')).not.toMatch(/laissée\(s\) ouverte\(s\)/);
  });

  it('le brief demande de citer la sous-tâche faite dans le TITRE du commit, et de ne pas citer celle qu on ne fait pas', () => {
    const dir = project();
    const briefs: string[] = [];
    const exec = execPour(dir, ['feat(L1): fond d écran'], false);
    executerRun({ repo: dir, demande: 'Fais le code', lot: 'L1', raf: RAF_JS(), attendre: null, out: () => {}, exec: (a, o) => { briefs.push(a.join('\n')); return exec(a, o); } });
    expect(briefs[0]).toContain('Sous-tâches ouvertes du lot : L1/t1, L1/t2. Cite l\'id de chacune que tu fais dans le titre (première ligne) du commit qui la fait');
    expect(briefs[0]).toContain('Ne cite dans aucun titre de commit une sous-tâche que tu ne fais pas');
  });
});

describe('L1083 : lire une citation', () => {
  const ouvertes = ['L13/t1', 'L13/t2'];
  it('deux textes qui citent la même sous-tâche, l un faite, l autre non, ne donnent pas le même résultat', () => {
    expect(sousTachesCitees(ouvertes, 'feat(L13): mesure faite (L13/t1)')).toEqual(['L13/t1']);
    for (const nie of ['feat(L13): L13/t1 non faite', 'L13/t1 pas faite', 'hors L13/t1', 'sauf L13/t1', 'sans L13/t1', 'L13/t1 reste à faire',
      'L13/t1 laissée à Sylvain', 'L13/t1 : seuil à valider', 'L13/t1 ouverte', 'L13/t1 todo', 'Revert "feat(L13): mesure (L13/t1)"', 'L13/t1 not done',
      'L13/t1 skipped', 'ni L13/t1 ni rien', 'L13/t1 plus tard', 'NON FAITE : L13/t1']) {
      expect(lectureSousTaches(ouvertes, nie), nie).toEqual({ faites: [], niees: ['L13/t1'] });
    }
  });
  it('la négation vaut pour la phrase, pas pour la suivante ; un mot qui la contient n en est pas une', () => {
    expect(lectureSousTaches(ouvertes, 'L13/t2 faite. L13/t1 non faite')).toEqual({ faites: ['L13/t2'], niees: ['L13/t1'] });
    expect(lectureSousTaches(ouvertes, 'L13/t2 faite\nL13/t1 non faite')).toEqual({ faites: ['L13/t2'], niees: ['L13/t1'] });
    expect(sousTachesCitees(ouvertes, 'feat(L13): passage du pastel au fond (L13/t1)')).toEqual(['L13/t1']); // pas dans « passage », non dans « nonce »…
    expect(sousTachesCitees(ouvertes, 'fix(L13): nonce et sanstitre gérés (L13/t1)')).toEqual(['L13/t1']);
  });
  it('dans une phrase niée, rien ne compte comme fait, même une autre sous-tâche citée avec elle', () => {
    expect(lectureSousTaches(ouvertes, 'L13/t2 faite, L13/t1 non faite')).toEqual({ faites: [], niees: ['L13/t1', 'L13/t2'] });
    expect(lectureSousTaches(ouvertes, 'L13/t1, L13/t2 non faites')).toEqual({ faites: [], niees: ['L13/t1', 'L13/t2'] });
  });
  it('citée faite ici et niée là dans le même texte : niée (le doute laisse ouvert)', () => {
    expect(lectureSousTaches(ouvertes, 'L13/t1 faite. Finalement L13/t1 non faite')).toEqual({ faites: [], niees: ['L13/t1'] });
  });
});

// Revue r1 de L1083 (7c183b31) : la négation lue comme un mot de la phrase laissait ouvertes des sous-tâches faites (47 titres de main sur 162),
// une demande de correction ne nommait plus la sous-tâche, un plan à ids pointés n'en fermait plus aucune ; second avis : « reportée » ne niait pas,
// un revert coupé au point de `v1.2` clôturait, `%s` lisait la deuxième ligne du message comme le titre, et un raf arrêté en route taisait une clôture perdue.
describe('L1083 revue r1 : la fin du run', () => {
  it('majeur 1 : « affichage sans scintillement (L1/t1) » clôt t1 ; « L1/t1 non faite » ne la clôt pas', () => {
    const dir = project();
    const { e } = lancer(dir, 'Fais le lot', ['fix(L1): affichage sans scintillement (L1/t1)', 'fix(L1): le fond ne suit jamais la souris (L1/t2)']);
    expect(taches(dir)).toEqual(['t1:done', 't2:done']);
    expect(statut(dir)).toBe('done');
    expect(e.sous_taches_ouvertes).toBeUndefined();
    const nie = project();
    lancer(nie, 'Fais le lot', ['docs(L1): L1/t1 non faite', 'fix(L1): le fond ne suit jamais la souris (L1/t2)']);
    expect(taches(nie)).toEqual(['t1:todo', 't2:done']);
  });

  it('majeur 2 : « Corrige L1/t1 : la légende ne suit pas le rendu » nomme t1, close sans que le commit la cite ; « Corrige L1/t2, pas L1/t1 » ne la nomme pas', () => {
    const dir = project();
    const { e, texte } = lancer(dir, 'Corrige L1/t1 : la légende ne suit pas le rendu', ['fix(L1): la légende suit le rendu']);
    expect(texte).toMatch(/citée\(s\) par la demande, closes quand le run s'intègre \(L982\) : L1\/t1/);
    expect(taches(dir)).toEqual(['t1:done', 't2:todo']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t2']);
    const exclue = project();
    lancer(exclue, 'Corrige L1/t2, pas L1/t1', ['fix(L1): la légende suit le rendu']);
    expect(taches(exclue)).toEqual(['t1:todo', 't2:todo']);
  });

  it('majeur 3 : lot à id pointé (plan.idPattern, X3.4) : la demande et un titre de commit clôt ses sous-tâches', () => {
    const dir = project('X3.4');
    const { e } = lancer(dir, 'Fais X3.4/t1.', ['feat(X3.4): fond v1.2 (X3.4/t2)'], true, 'X3.4');
    expect(e.sous_taches?.sort()).toEqual(['X3.4/t1', 'X3.4/t2']);
    expect(taches(dir, 'X3.4')).toEqual(['t1:done', 't2:done']);
    expect(statut(dir, 'X3.4')).toBe('done');
  });

  it('second avis : un revert dont le titre porte « v1.2 » annule ; le revert de ce revert rétablit', () => {
    const dir = project();
    lancer(dir, 'Fais le lot', ['fix(L1): fond v1.2 (L1/t1)', 'Revert "fix(L1): fond v1.2 (L1/t1)"', 'feat(L1): code v2.0 (L1/t2)', 'Revert "feat(L1): code v2.0 (L1/t2)"',
      'Revert "Revert "feat(L1): code v2.0 (L1/t2)""']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
  });

  it('second avis : le titre est la première ligne, une deuxième ligne collée au titre ne clôt rien', () => {
    const dir = project();
    lancer(dir, 'Fais le code', ['feat(L1): fond d écran (L1/t2)\nExemple de configuration pour L1/t1']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    const titre = project();
    lancer(titre, 'Fais le code', ['feat(L1): fond d écran (L1/t2) et mesure (L1/t1)\nExemple de configuration']);
    expect(taches(titre)).toEqual(['t1:done', 't2:done']);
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
    expect(texte).toMatch(/leur clôture jamais enregistrée : raf arrêté avant elle : L1\/t2 — chacune : raf done L1\/t2/);
    expect(texte).not.toMatch(/L1\/t1/);
    expect(texte).not.toMatch(/ni nommée\(s\) par la demande/);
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

  it('attente réussie : les sous-tâches closes par le run ne sont pas nommées, les autres le sont', () => {
    const dir = project();
    const e = { ...integre(dir), sous_taches: ['L1/t2'] };
    const texte = appliquerAttente(e, RAF_JS()).join('\n');
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(texte).toMatch(/laissée\(s\) ouverte\(s\).*\(L1083\) : L1\/t1 — /);
    expect(texte).not.toMatch(/: L1\/t1, L1\/t2|citée\(s\) comme faite\(s\) par le run, encore ouverte/);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('raf list en échec après l attente : la fin du run le dit au lieu de ne rien nommer ; lu, elle nomme', () => {
    const dir = project();
    const raf = fauxRaf({ list: "console.error('raf: .cadence/raf.yaml illisible'); process.exit(2);" });
    const e = { ...integre(dir), sous_taches: undefined };
    expect(appliquerAttente(e, raf)).toEqual(["⚠ sous-tâches de L1 non relues après l'attente (raf list : raf: .cadence/raf.yaml illisible) : celles laissées ouvertes ne sont pas nommées — raf list pour les voir"]);
    expect(e.sous_taches_ouvertes).toBeUndefined();
    const lu = { ...integre(dir), sous_taches: undefined };
    expect(appliquerAttente(lu, RAF_JS()).join('\n')).toMatch(/\(L1083\) : L1\/t1, L1\/t2 — /);
  });
});

describe('L1083 revue r1 : lire une citation — deux textes proches, deux résultats', () => {
  const lit = (ouvertes: string[], t: string) => lectureSousTaches(ouvertes, t);
  const fait = (id: string) => ({ faites: [id], niees: [] });
  const nie = (id: string) => ({ faites: [], niees: [id] });
  it('une négation qui décrit le travail ne nie pas la citation ; celle qui porte sur elle la nie', () => {
    const paires: [string, string, string][] = [
      ['L1/t1', 'fix(L1): affichage sans scintillement (L1/t1)', 'fix(L1): affichage, sans L1/t1'],
      ['L50/t1', 'fix(L50/t1): cleanPlaywrightOutput ne suit jamais un lien et ne parcourt pas un chemin suivi', 'L50/t1 jamais faite'],
      ['L906/t2', 'fix(L906): un npm ci en échec remet le node_modules d\'avant ; seuls les package-lock non ignorés sont lus (L906/t1, L906/t2)', 'L906/t1, L906/t2 non faites'],
      ['L1/t1', 'Corrige L1/t1 : la légende ne suit pas le rendu', 'Corrige L1/t2, pas L1/t1'],
      ['L1/t1', 'fix(L1): pas de scintillement (L1/t1)', 'Fais le fond, pas la mesure L1/t1'],
      ['L13/t1', 'fix(L13): erreur reportée au journal (L13/t1)', 'L13/t1 reportée au prochain run'],
      ['L13/t1', 'L13/t1 : seuil validé', 'L13/t1 : seuil à valider'],
      ['L13/t1', 'L13/t1 faite', 'L13/t1 sera faite plus tard'],
      ['L1/t1', 'fix(L1/t1): non-régression du rendu', 'L1/t1 non commencée'],
      ['L1/t1', 'fix(L1): la fenêtre reste ouverte au démarrage (L1/t1)', 'L1/t1 reste ouverte'],
      ['L12/t1', 'fix(L12): fond v1.2 (L12/t1)', 'Revert "fix(L12): fond v1.2 (L12/t1)"'],
      ['L1/t1', 'Revert "Revert "feat(L1): x (L1/t1)""', 'Revert "Revert "Revert "feat(L1): x (L1/t1)"""'],
      ['L1/t1', 'Reapply "feat(L1): x (L1/t1)"', 'revert: feat(L1): x (L1/t1)'],
    ];
    for (const [id, oui, non] of paires) {
      expect(lit([id, 'L906/t1'].filter((x, i, a) => a.indexOf(x) === i), oui).faites, oui).toContain(id);
      expect(lit([id, 'L906/t1'].filter((x, i, a) => a.indexOf(x) === i), non).niees, non).toContain(id);
    }
  });
  it('id de lot pointé ou à tiret (plan.idPattern) : cité, jamais lu dans un autre id', () => {
    expect(lit(['X3.4/t1'], 'feat(X3.4): mesure (X3.4/t1)')).toEqual(fait('X3.4/t1'));
    expect(lit(['X3.4/t1'], 'Fais X3.4/t1.')).toEqual(fait('X3.4/t1'));
    expect(lit(['AB-1.2/t1'], 'feat(AB-1.2): mesure (AB-1.2/t1). Suite ensuite')).toEqual(fait('AB-1.2/t1'));
    expect(lit(['X3.4/t1'], 'X3.4/t1 non faite')).toEqual(nie('X3.4/t1'));
    for (const autre of ['AX3.4/t1', 'B-X3.4/t1', '1.X3.4/t1', 'X3.4/t10', 'X3.4/t1.2', 'X3.4/t1-b', 'X3.4/t1/x', 'X3.45/t1']) {
      expect(lit(['X3.4/t1'], `feat: ${autre}`), autre).toEqual({ faites: [], niees: [] });
    }
  });
  it('le revert compte sur la ligne entière ; une autre ligne garde sa lecture', () => {
    expect(lit(['L1/t1', 'L1/t2'], 'Revert "fix: v1.2 (L1/t1)"\nfeat: fond (L1/t2)')).toEqual({ faites: ['L1/t2'], niees: ['L1/t1'] });
  });
});

// Revue r2 de L1083 (73c306b5). Majeurs : l'id entre parenthèses, crochets ou backticks (la forme que le brief suggère) échappait à l'exclusion et à
// l'état ouvert ; « L13/t1 : non réalisée », « attend mini-blue », « en cours », « bloquée », « partielle », « WIP », « pending » lus faits.
// Mineurs : « non faites » au pluriel loin d'une citation unique la niait ; un raf list en échec à l'intégration donnait une raison fausse.
// Second avis : « a été reportée », corps de plus de 1 Mio, 0x1e dans un corps, une note en attente qui contient « raf done L1/t1 », plan et file lus
// à deux instants, attente vide annoncée « à rejouer ».
describe('L1083 revue r2 : lire une citation entre parenthèses, crochets ou backticks', () => {
  const lit = (t: string, ouvertes = ['L13/t1', 'L13/t2']) => lectureSousTaches(ouvertes, t);
  it('majeur 1 : les titres mesurés par la revue sont lus niés ; les mêmes, où la négation décrit le travail, restent faits', () => {
    for (const nie of ['docs(L13): mesure (L13/t1) reportée', 'docs(L13): la mesure (L13/t1) reste ouverte', 'docs(L13): mesure (L13/t1) laissée à Sylvain',
      '`L13/t1` reportée', '[L13/t1] reportée', '**L13/t1** : reportée', '« L13/t1 » reportée', 'sans (L13/t1)', 'hors `L13/t1`', 'docs(L13): sans la mesure (L13/t1)',
      'Ne fais pas la mesure (L13/t1)', 'docs(L13): mesure reportée (L13/t1)', 'docs(L13): mesure non faite (L13/t1)', 'docs(L13/t1): reportée, mini-blue injoignable']) {
      expect(lit(nie), nie).toEqual({ faites: [], niees: ['L13/t1'] });
    }
    expect(lit('feat(L13): fond (L13/t2), sans la mesure (L13/t1)')).toEqual({ faites: [], niees: ['L13/t1', 'L13/t2'] });
    expect(lit('docs(L13): (L13/t1, L13/t2) reportées')).toEqual({ faites: [], niees: ['L13/t1', 'L13/t2'] });
    expect(lit('docs(L13): (L13/t1) et (L13/t2) reportées')).toEqual({ faites: [], niees: ['L13/t1', 'L13/t2'] });
    for (const fait of ['feat(L13): mesure (L13/t1) faite', 'fix(L13): pas de scintillement (L13/t1)', 'fix(L13): affichage sans scintillement (L13/t1)',
      'fix(L13): erreur reportée au journal (L13/t1)', 'fix(L13): la fenêtre reste ouverte au démarrage (L13/t1)', '`L13/t1` faite', 'fix(L13/t1): non-régression du rendu']) {
      expect(lit(fait), fait).toEqual({ faites: ['L13/t1'], niees: [] });
    }
  });

  it('majeur 1, le scénario : « Fais le code du fond (L1/t2), pas la mesure (L1/t1) » ne nomme pas t1, qui reste todo', () => {
    const dir = project();
    const { e } = lancer(dir, 'Fais le code du fond (L1/t2), pas la mesure (L1/t1)', ['feat(L1): fond d écran (L1/t2)']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
    // L'autre côté : nommée sans exclusion, entre parenthèses, elle est close.
    const nommee = project();
    lancer(nommee, 'Fais le code du fond (L1/t2) et la mesure (L1/t1)', ['feat(L1): fond d écran']);
    expect(taches(nommee)).toEqual(['t1:done', 't2:done']);
  });

  it('majeur 2 : « : non réalisée » et les états courants (attend, en cours, bloquée, partielle, WIP, pending) nient', () => {
    for (const nie of ['L13/t1 : non réalisée', 'L13/t1 non réalisée', 'L13/t1 attend mini-blue', 'L13/t1 en cours', 'L13/t1 : en cours', 'L13/t1 bloquée', 'L13/t1 partielle',
      'WIP L13/t1', 'wip: L13/t1', 'L13/t1 pending', 'L13/t1 : pas encore', 'L13/t1 n\'a pas été faite', 'L13/t1 ne sera pas faite', 'L13/t1 isn\'t done', 'TODO : L13/t1',
      'reste L13/t1', 'L13/t1 hors périmètre', 'L13/t1 in progress', 'L13/t1 presque faite', 'L13/t1 à moitié faite', 'L13/t1 commencée', 'L13/t1 wont fix',
      'Ne touche pas à L13/t1', 'laisse L13/t1 de côté', 'L13/t1 (mesure sur mini-blue) non faite']) {
      expect(lit(nie), nie).toEqual({ faites: [], niees: ['L13/t1'] });
    }
    for (const fait of ['L13/t1 : réalisée', 'L13/t1 attendue et faite', 'L13/t1 : encours affiché', 'L13/t1 : nonce géré', 'L13/t1 a été faite', 'Corrige L13/t1 : la légende ne suit pas le rendu']) {
      expect(lit(fait), fait).toEqual({ faites: ['L13/t1'], niees: [] });
    }
  });

  it('majeur 2, le scénario : « Fais le fond (L1/t2) ; L1/t1 attend mini-blue » clôt t2, laisse t1 ouverte', () => {
    const dir = project();
    const { e, texte } = lancer(dir, 'Fais le fond (L1/t2) ; L1/t1 attend mini-blue', ['feat(L1): fond d écran']);
    expect(texte).toMatch(/citée\(s\) par la demande, closes quand le run s'intègre \(L982\) : L1\/t2$/m);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches_ouvertes).toEqual(['L1/t1']);
  });

  it('mineur 1 : « les tâches non faites restent ouvertes (L13/t1) » décrit le travail, t1 est faite ; au singulier, collée ou après l id, la négation la nie', () => {
    expect(lit('fix(L13): les tâches non faites restent ouvertes (L13/t1)')).toEqual({ faites: ['L13/t1'], niees: [] });
    expect(lit('fix(L13): la tâche non faite reste à voir (L13/t1)').niees).toEqual(['L13/t1']); // singulier : peut porter sur elle
    expect(lit('fix(L13): mesures non faites (L13/t1)').niees).toEqual(['L13/t1']); // collée à la citation
    expect(lit('fix(L13): les mesures ne sont pas faites sur mini-blue (L13/t1)').niees).toEqual(['L13/t1']); // attribut, pas épithète : porte sur la mesure
    expect(lit('L13/t1 : mesures non faites').niees).toEqual(['L13/t1']); // après la citation
    expect(lit('fix(L13): les tâches non faites restent ouvertes (L13/t1, L13/t2)').niees).toEqual(['L13/t1', 'L13/t2']); // le pluriel s'accorde à deux citations
    expect(lit('fix(L13): les tâches non faites restent ouvertes (L13/t1, L13/t9)').niees).toEqual(['L13/t1']); // la seconde, déjà close, compte pour l'accord
  });

  it('second avis : « L1/t1 a été reportée » après « Fais L1/t1 » la laisse ouverte ; « a été faite » la clôt', () => {
    const dir = project();
    lancer(dir, 'Fais L1/t1', ['feat(L1): fond (L1/t2)', 'docs(L1): L1/t1 a été reportée']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    const faite = project();
    lancer(faite, 'Fais L1/t1', ['feat(L1): fond (L1/t2)', 'docs(L1): L1/t1 a été faite']);
    expect(taches(faite)).toEqual(['t1:done', 't2:done']);
  });
});

describe('L1083 revue r2 : les titres des commits, lus en entier ou pas du tout', () => {
  it('second avis : un corps de plus de 1 Mio ne fait pas perdre le titre suivant « L1/t1 non faite »', () => {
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
      commiter(o.cwd, 0, `feat(L1): fond (L1/t2)\n\n${'journal '.repeat(200_000)}\n`);
      commiter(o.cwd, 1, 'docs(L1): L1/t1 non faite\n');
      return { stdout: sortie('s1'), code: 0 };
    } });
    expect(e.etat, lignes.join('\n').slice(0, 2000)).toBe('integre');
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
    expect(e.sous_taches).toEqual(['L1/t2']);
    expect(e.sous_taches_non_lues).toBeUndefined();
  });

  it('second avis : un 0x1e dans le corps d un commit ne fait pas lire la suite comme un titre', () => {
    const dir = project();
    lancer(dir, 'Fais le code', ['feat(L1): fond (L1/t2)\n\nextrait copié :\n\x1efeat(L1): mesure (L1/t1)\n']);
    expect(taches(dir)).toEqual(['t1:todo', 't2:done']);
  });

  it('git log en échec : rien n est clos sur une lecture manquée, même nommé par la demande, et la fin du run dit la vraie raison', () => {
    const dir = project();
    const e = { ...integre(dir), worktree: dir, sous_taches_non_lues: undefined as string | undefined };
    sousTachesDesCommits(e, 'ref-absente', RAF_JS());
    expect(e.sous_taches).toBeUndefined();
    expect(e.sous_taches_non_lues).toMatch(/^git log : .*ref-absente/);
    const texte = appliquerAttente(e, RAF_JS()).join('\n');
    expect(taches(dir)).toEqual(['t1:todo', 't2:todo']);
    expect(texte).toMatch(/laissée\(s\) ouverte\(s\) : les titres des commits du run n'ont pas été lus \(git log : .*\) \(L1083\) : L1\/t1, L1\/t2 — /);
    expect(texte).not.toMatch(/ni nommée\(s\) par la demande/);
    // L'autre côté : lu, la raison n'est plus dite et les titres comptent.
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): mesure (L1/t1)');
    const lu = { ...integre(dir), worktree: dir, sous_taches: undefined, sous_taches_non_lues: 'git log : ancien échec' as string | undefined };
    sousTachesDesCommits(lu, 'HEAD~1', RAF_JS());
    expect(lu.sous_taches).toEqual(['L1/t1']);
    expect(lu.sous_taches_non_lues).toBeUndefined();
  });

  it('mineur 2 : raf list en échec à l intégration — la fin du run ne dit pas « ni nommées ni citées », elle dit que les titres n ont pas été lus', () => {
    const dir = project();
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat(L1): fond (L1/t2)');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'docs(L1): L1/t1 non faite');
    const marque = join(tempDir(), 'vu');
    // raf list échoue une fois (à l'intégration), puis répond (à la fin du run).
    const raf = fauxRaf({ list: `const fs = await import('node:fs'); if (!fs.existsSync(${JSON.stringify(marque)})) { fs.writeFileSync(${JSON.stringify(marque)}, ''); console.error('raf: plan verrouillé'); process.exit(2); }` });
    const e = { ...integre(dir), worktree: dir, sous_taches: ['L1/t1'] as string[] | undefined, sous_taches_non_lues: undefined as string | undefined };
    sousTachesDesCommits(e, 'HEAD~2', raf);
    // Le titre qui nie une sous-tâche nommée par la demande est lu quand même : elle n'est pas close.
    expect(e.sous_taches).toBeUndefined();
    expect(e.sous_taches_non_lues).toBe('raf list : raf: plan verrouillé');
    const texte = appliquerAttente(e, raf).join('\n');
    expect(texte).toMatch(/les titres des commits du run n'ont pas été lus \(raf list : raf: plan verrouillé\) \(L1083\) : L1\/t1, L1\/t2 — /);
    expect(texte).not.toMatch(/ni nommée\(s\) par la demande/);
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
