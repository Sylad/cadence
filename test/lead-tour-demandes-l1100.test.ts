import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { tourDemandeLines } from '../src/lead/demandes-tour.js';
import { holdRepo } from '../src/repo/repo-held.js';
import { gitRepo, tempDir } from './helpers.js';

// L1100 : lead tour signale chaque demande ouverte du registre (.cadence/demandes du dossier et des projets) qu'aucun lot vivant du plan ne porte,
// avec la commande qui lui en donne un. Vécu 07-12 : 14 demandes ouvertes sans lot, invisibles au moteur qui ne lit que les plans.

const ENV = { RAF_TODAY: '2026-12-16' };
const NOW = () => new Date('2026-12-16T09:00:00Z');

function cli(dir: string, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = run(argv, { cwd: dir, env: { ...ENV, CADENCE_HOME: tempDir(), PATH: '/usr/bin:/bin' }, out: (l) => out.push(l), err: (l) => err.push(l), now: NOW, stdin: () => '' });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un lot natif écrit à la main. */
const lot = (id: string, status: string) => `  - id: ${id}\n    title: "Lot ${id}"\n    status: ${status}\n    estimate: 1\n`;

/** Un projet (dépôt git) avec ces lots au plan. */
function project(lots: string): string {
  const dir = gitRepo();
  mkdirSync(join(dir, '.cadence'), { recursive: true });
  writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${lots}`);
  return dir;
}

/** Une entrée du registre de `dir`, forme de raf demande new (lots seulement s'ils sont donnés). */
function demande(dir: string, id: string, texte: string, etat = 'ouverte', lots?: string[]): void {
  mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
  const e = { id, texte, date: '2026-12-07', etat, preuve: null, ...(lots ? { lots } : {}), precisions: [] };
  writeFileSync(join(dir, '.cadence/demandes', `${id}.json`), `${JSON.stringify(e, null, 1)}\n`);
}

const solo = (dir: string) => tourDemandeLines(dir, [{ root: dir, name: 'demo' }], true);

describe('L1100 — demandes ouvertes sans lot au plan, registre d’un projet', () => {
  it('une demande ouverte sans lot a sa ligne : id, texte, raison et la commande qui lui donne un lot ; le titre les compte', () => {
    const dir = project(lot('L1', 'todo'));
    demande(dir, 'D-1', 'ajoute un compteur de lots livrés\ndeuxième ligne');
    const lines = solo(dir);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('⚠ registre des demandes (.cadence/demandes) : 1 demande ouverte sans lot au plan — le moteur et cadence suivant ne lisent que les plans');
    expect(lines[1]).toBe('  demo · D-1 « ajoute un compteur de lots livrés » : aucun lot — lui donner un lot : raf add "<titre>" (s\'il n\'existe pas), puis raf demande D-1 lot <id> ; réglée ou à laisser : raf demande D-1 etat livrée "<preuve>" | abandonnée "<raison>"');
  });

  it('une demande qu’un lot vivant porte (à faire, en cours, fini, archivé) n’a pas de ligne ; une demande livrée, vérifiée ou abandonnée non plus', () => {
    const dir = project(lot('L1', 'todo') + lot('L2', 'doing') + lot('L3', 'done'));
    mkdirSync(join(dir, '.cadence/archive'), { recursive: true });
    writeFileSync(join(dir, '.cadence/archive/2026.yaml'), `lots:\n${lot('L0', 'done')}`);
    demande(dir, 'D-1', 'a', 'ouverte', ['L1']);
    demande(dir, 'D-2', 'b', 'ouverte', ['L2']);
    demande(dir, 'D-3', 'c', 'ouverte', ['L3']);
    demande(dir, 'D-4', 'd', 'ouverte', ['L0']);
    demande(dir, 'D-5', 'e', 'livrée');
    demande(dir, 'D-6', 'f', 'vérifiée');
    demande(dir, 'D-7', 'g', 'abandonnée');
    expect(solo(dir)).toEqual([]);
  });

  it('un lot absent du plan ou abandonné ne compte pas ; un seul lot vivant parmi eux suffit', () => {
    const dir = project(lot('L1', 'dropped') + lot('L2', 'todo'));
    demande(dir, 'D-1', 'absent', 'ouverte', ['L9']);
    demande(dir, 'D-2', 'abandonné', 'ouverte', ['L1']);
    demande(dir, 'D-3', 'les deux', 'ouverte', ['L1', 'L9']);
    demande(dir, 'D-4', 'un vivant', 'ouverte', ['L1', 'L9', 'L2']);
    const lines = solo(dir).join('\n');
    expect(lines).toMatch(/D-1 « absent » : L9 : absent du plan —/);
    expect(lines).toMatch(/D-2 « abandonné » : L1 : abandonné —/);
    expect(lines).toMatch(/D-3 « les deux » : L1 : abandonné, L9 : absent du plan —/);
    expect(lines).not.toMatch(/D-4/);
    expect(lines).toMatch(/: 3 demandes ouvertes sans lot au plan/);
  });

  it('identifiants voisins : L10 cité, seul L1 au plan → signalée (aucune comparaison par préfixe) ; « l1 » n’est pas L1', () => {
    const dir = project(lot('L1', 'todo'));
    demande(dir, 'D-1', 'dix', 'ouverte', ['L10']);
    demande(dir, 'D-2', 'casse', 'ouverte', ['l1']);
    const lines = solo(dir).join('\n');
    expect(lines).toMatch(/D-1 « dix » : L10 : absent du plan/);
    expect(lines).toMatch(/D-2 « casse » : l1 : absent du plan/);
  });

  it('l’état se lit sans accent ni casse (« livree », « Ouverte ») comme raf demande', () => {
    const dir = project(lot('L1', 'todo'));
    demande(dir, 'D-1', 'sans accent', 'livree');
    demande(dir, 'D-2', 'majuscule', 'Ouverte');
    const lines = solo(dir).join('\n');
    expect(lines).not.toMatch(/D-1/);
    expect(lines).toMatch(/D-2 « majuscule » : aucun lot/);
  });

  it('une entrée illisible a sa ligne (son état n’est pas connu), comptée à part des demandes sans lot', () => {
    const dir = project(lot('L1', 'todo'));
    demande(dir, 'D-1', 'sans lot');
    writeFileSync(join(dir, '.cadence/demandes/D-2.json'), '{ pas du json');
    const lines = solo(dir);
    expect(lines[0]).toMatch(/: 1 demande ouverte sans lot au plan, 1 entrée illisible —/);
    expect(lines.join('\n')).toMatch(/demo · D-2 illisible \(.+\) : son état n'est pas connu — raf demande D-2$/m);
  });

  it('un plan illisible ne fait pas dire « absent du plan » : la ligne dit le plan illisible', () => {
    const dir = project(lot('L1', 'todo'));
    writeFileSync(join(dir, '.cadence/raf.yaml'), 'lots: [ : :\n');
    demande(dir, 'D-1', 'x', 'ouverte', ['L1']);
    expect(solo(dir).join('\n')).toMatch(/D-1 « x » : L1 : plan illisible \(.+\) —/);
  });

  it('aucun registre, ou toutes les demandes portées : rien', () => {
    const dir = project(lot('L1', 'todo'));
    expect(solo(dir)).toEqual([]);
  });
});

/** Un dossier de lead (pas un projet) avec deux projets, `alpha` et `outils/beta`, chacun un dépôt git. */
function dossier(): { parent: string; alpha: string; beta: string } {
  const parent = tempDir();
  const alpha = gitRepo(parent); // parent/depot
  const beta = join(parent, 'outils', 'beta');
  mkdirSync(beta, { recursive: true });
  for (const [d, l] of [[alpha, lot('L1', 'todo')], [beta, lot('L1', 'dropped') + lot('L2', 'todo')]] as const) {
    mkdirSync(join(d, '.cadence'), { recursive: true });
    writeFileSync(join(d, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${l}`);
  }
  return { parent, alpha, beta };
}
const tourOf = (d: ReturnType<typeof dossier>) =>
  tourDemandeLines(d.parent, [{ root: d.alpha, name: 'depot' }, { root: d.beta, name: 'outils/beta' }], false);

describe('L1100 — registre du dossier parent et lots d’autres projets (projet:Lnn)', () => {
  it('le registre du dossier : projet:Lnn se cherche dans le projet nommé (nom de ligne, ou nom de dossier s’il est unique)', () => {
    const d = dossier();
    demande(d.parent, 'D-1', 'porté par depot', 'ouverte', ['depot:L1']);
    demande(d.parent, 'D-2', 'porté par beta', 'ouverte', ['outils/beta:L2']);
    demande(d.parent, 'D-3', 'beta par son nom de dossier', 'ouverte', ['beta:L2']);
    demande(d.parent, 'D-4', 'lot abandonné de beta', 'ouverte', ['beta:L1']);
    demande(d.parent, 'D-5', 'projet inconnu', 'ouverte', ['gamma:L1']);
    const lines = tourOf(d).join('\n');
    expect(lines).not.toMatch(/D-[123] /);
    expect(lines).toMatch(/\(dossier\) · D-4 « lot abandonné de beta » : beta:L1 : abandonné/);
    expect(lines).toMatch(/\(dossier\) · D-5 « projet inconnu » : gamma:L1 : projet inconnu du tour/);
  });

  it('un Lnn sans projet dans le registre d’un dossier qui n’est pas un projet ne se devine pas : la ligne dit d’écrire projet:Lnn', () => {
    const d = dossier();
    demande(d.parent, 'D-1', 'quel projet ?', 'ouverte', ['L1']);
    const lines = tourOf(d);
    expect(lines.join('\n')).toMatch(/\(dossier\) · D-1 « quel projet \? » : L1 : sans projet \(écrire <projet>:L1\) — lui donner un lot : cd <projet> && raf add "<titre>" \(s'il n'existe pas\), puis depuis le dossier du tour : raf demande D-1 lot <projet>:<id> ;/);
  });

  it('deux projets imbriqués de même nom de dossier : le nom seul ne désigne aucun des deux', () => {
    const parent = tempDir();
    const p1 = join(parent, 'g1', 'p'), p2 = join(parent, 'g2', 'p');
    for (const p of [p1, p2]) {
      mkdirSync(join(p, '.cadence'), { recursive: true });
      writeFileSync(join(p, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${lot('L1', 'todo')}`);
    }
    demande(parent, 'D-1', 'ambigu', 'ouverte', ['p:L1']);
    demande(parent, 'D-2', 'nommé', 'ouverte', ['g2/p:L1']);
    const lines = tourDemandeLines(parent, [{ root: p1, name: 'g1/p' }, { root: p2, name: 'g2/p' }], false).join('\n');
    expect(lines).toMatch(/D-1 « ambigu » : p:L1 : projet inconnu du tour/);
    expect(lines).not.toMatch(/D-2/);
  });

  it('le registre de chaque projet est lu, nommé comme sa ligne ; la commande va dans le projet (cd)', () => {
    const d = dossier();
    demande(d.beta, 'D-1', 'demande de beta');
    demande(d.alpha, 'D-1', 'portée', 'ouverte', ['L1']);
    const lines = tourOf(d);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^ {2}outils\/beta · D-1 « demande de beta » : aucun lot — lui donner un lot : cd outils\/beta && raf add "<titre>" \(s'il n'existe pas\), puis raf demande D-1 lot <id> ;/);
  });

  it('un lot d’un autre projet cité depuis le registre d’un projet (depot:L1) compte', () => {
    const d = dossier();
    demande(d.beta, 'D-1', 'portée ailleurs', 'ouverte', ['depot:L1']);
    expect(tourOf(d)).toEqual([]);
  });
});

/** raf dans `dir`, pendant qu'une porte tient la branche : les écritures du plan et du registre vont dans l'attente. */
function held<T>(dir: string, f: () => T): T {
  const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
  try {
    return f();
  } finally {
    unhold();
  }
}

/** Un projet git commité, plan créé par raf, une demande D-1 ouverte sans lot. */
function projetTenu(): string {
  const dir = gitRepo(tempDir());
  expect(cli(dir, 'init', '--no-hook').code).toBe(0);
  expect(cli(dir, 'add', 'Un lot').code).toBe(0);
  demande(dir, 'D-1', 'à porter');
  for (const a of [['add', '-A'], ['commit', '-qm', 'init']]) execFileSync('git', a, { cwd: dir });
  return dir;
}

describe('L1100 — écritures en attente (branche tenue) : la donnée périmée ne fait pas créer un second lot', () => {
  it('raf add puis raf demande D-1 lot <id prévu>, en attente : D-1 n’est plus signalée', () => {
    const dir = projetTenu();
    expect(solo(dir).join('\n')).toMatch(/D-1 « à porter » : aucun lot/);
    held(dir, () => {
      expect(cli(dir, 'add', 'Porter D-1').out).toMatch(/en attente/);
      expect(cli(dir, 'demande', 'D-1', 'lot', 'L2').out).toMatch(/en attente/);
    });
    expect(readFileSync(join(dir, '.cadence/demandes/D-1.json'), 'utf8')).not.toMatch(/L2/); // le registre n'a pas encore bougé
    expect(solo(dir)).toEqual([]);
  });

  it('raf demande D-1 lot L9 en attente, L9 nulle part : toujours signalée, avec L9 absent', () => {
    const dir = projetTenu();
    held(dir, () => expect(cli(dir, 'demande', 'D-1', 'lot', 'L9').out).toMatch(/en attente/));
    expect(solo(dir).join('\n')).toMatch(/D-1 « à porter » : L9 : absent du plan/);
  });

  it('raf demande D-1 etat livrée en attente : plus ouverte, plus signalée', () => {
    const dir = projetTenu();
    held(dir, () => expect(cli(dir, 'demande', 'D-1', 'etat', 'livrée', 'commit abc').out).toMatch(/en attente/));
    expect(solo(dir)).toEqual([]);
  });

  it('raf drop du seul lot d’une demande, en attente : la demande est signalée (lot abandonné)', () => {
    const dir = projetTenu();
    cli(dir, 'demande', 'D-1', 'lot', 'L1');
    execFileSync('git', ['commit', '-qam', 'lot'], { cwd: dir });
    expect(solo(dir)).toEqual([]);
    held(dir, () => expect(cli(dir, 'drop', 'L1').out).toMatch(/en attente/));
    expect(solo(dir).join('\n')).toMatch(/D-1 « à porter » : L1 : abandonné/);
  });

  it('raf demande new en attente : la demande réservée est vue, ouverte, avec ses --lot', () => {
    const dir = projetTenu();
    held(dir, () => {
      expect(cli(dir, 'demande', 'new', 'neuve sans lot').out).toMatch(/^Noté D-2 : neuve sans lot — mis en attente/);
      expect(cli(dir, 'demande', 'new', 'neuve portée', '--lot', 'L1').out).toMatch(/^Noté D-3 /);
    });
    const lines = solo(dir).join('\n');
    expect(lines).toMatch(/demo · D-2 \(réservée, en attente\) « neuve sans lot » : aucun lot/);
    expect(lines).not.toMatch(/D-3/);
  });

  it('un D-n réservé puis pris dans le registre (renuméroté à l’application) : le lot mis en attente après lui va à la demande réservée, pas à l’autre', () => {
    const dir = projetTenu();
    held(dir, () => {
      expect(cli(dir, 'demande', 'new', 'réservée').out).toMatch(/^Noté D-2 /);
      expect(cli(dir, 'demande', 'D-2', 'lot', 'L1').out).toMatch(/en attente/);
    });
    demande(dir, 'D-2', 'intégrée par un run entre-temps'); // le D-2 réservé est pris : raf le renumérotera et y portera le lot
    const lines = solo(dir).join('\n');
    expect(lines).toMatch(/demo · D-2 « intégrée par un run entre-temps » : aucun lot/);
    expect(lines).not.toMatch(/réservée/);
  });

  it('la demande réservée renumérotée et sans lot : sa ligne ne donne pas une commande qui viserait l’autre D-n', () => {
    const dir = projetTenu();
    held(dir, () => expect(cli(dir, 'demande', 'new', 'réservée sans lot').out).toMatch(/^Noté D-2 /));
    demande(dir, 'D-2', 'prise entre-temps', 'ouverte', ['L1']);
    const lines = solo(dir).join('\n');
    expect(lines).toMatch(/demo · D-2 \(réservée en attente, renumérotée à l'application\) « réservée sans lot » : aucun lot — D-2 est déjà pris au registre, elle aura le numéro suivant : raf attente appliquer, puis raf demande <son D-n> lot <id>$/m);
    expect(lines).not.toMatch(/prise entre-temps/);
  });
});

describe('L1100 — cadence lead tour imprime les lignes', () => {
  it('après les issues : le titre et la ligne de la demande ; rien quand toutes ont un lot', () => {
    const dir = gitRepo();
    expect(cli(dir, 'init', '--no-hook').code).toBe(0);
    demande(dir, 'D-1', 'sans lot');
    const r = cli(dir, 'lead', 'tour');
    expect(r.code, r.err).toBe(0);
    const name = dir.split('/').pop()!;
    expect(r.out).toMatch(/^⚠ registre des demandes \(\.cadence\/demandes\) : 1 demande ouverte sans lot au plan/m);
    expect(r.out).toContain(`  ${name} · D-1 « sans lot » : aucun lot — lui donner un lot : raf add "<titre>"`);
    expect(r.out.indexOf('registre des demandes')).toBeLessThan(r.out.indexOf('prochain dans l'));
    cli(dir, 'add', 'Le lot');
    cli(dir, 'demande', 'D-1', 'lot', 'L1');
    expect(cli(dir, 'lead', 'tour').out).not.toMatch(/registre des demandes/);
  });

  it('lead tour --json ne change pas de forme (un tableau de lignes de projet)', () => {
    const dir = gitRepo();
    cli(dir, 'init', '--no-hook');
    demande(dir, 'D-1', 'sans lot');
    const rows = JSON.parse(cli(dir, 'lead', 'tour', '--json').out) as unknown[];
    expect(Array.isArray(rows)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/registre des demandes/);
  });
});
