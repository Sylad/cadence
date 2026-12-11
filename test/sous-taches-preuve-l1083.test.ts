import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { PENDING_PLAN, readPending } from '../src/repo/repo-held.js';
import { executerRun } from '../v2/src/run/run.js';
import { appliquerAttente, lectureSousTaches, sousTachesCitees } from '../scripts/attente-fin-run.mjs';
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
