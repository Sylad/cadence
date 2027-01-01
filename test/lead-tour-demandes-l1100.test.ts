import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { tourDemandeLines } from '../src/lead/demandes-tour.js';
import { applyPending, holdRepo, readPending } from '../src/repo/repo-held.js';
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
    held(dir, () => expect(cli(dir, 'drop', 'L1', '--reason', 'plus utile').out).toMatch(/en attente/));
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
    expect(lines).not.toMatch(/\(réservée/); // la réservée a son lot ; la ligne de l'autre D-2 dit seulement que son numéro est convoité (revue L1100)
  });

  it('la demande réservée renumérotée et sans lot : sa ligne ne donne pas une commande qui viserait l’autre D-n', () => {
    const dir = projetTenu();
    held(dir, () => expect(cli(dir, 'demande', 'new', 'réservée sans lot').out).toMatch(/^Noté D-2 /));
    demande(dir, 'D-2', 'prise entre-temps', 'ouverte', ['L1']);
    const lines = solo(dir).join('\n');
    expect(lines).toMatch(/demo · D-2 \(réservée en attente, renumérotée à l'application\) « réservée sans lot » : aucun lot — D-2 est déjà pris au registre, elle aura le numéro suivant : raf attente appliquer, puis raf demande <son D-n> lot <id>$/m);
    expect(lines).not.toMatch(/prise entre-temps/);
    // revue L1100 : branche encore tenue, raf attente appliquer serait refusé — la ligne dit d'attendre que le programme la rende
    const tenue = held(dir, () => solo(dir).join('\n'));
    expect(tenue).toMatch(/renumérotée à l'application\) « réservée sans lot » : aucun lot — D-2 est déjà pris au registre, elle aura le numéro suivant : quand cadence verify --gate abc1234 aura rendu la branche et l'attente appliquée \(raf attente appliquer est refusé d'ici là\), raf demande <son D-n> lot <id>$/m);
    expect(tenue).not.toMatch(/: raf attente appliquer, puis/);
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

// Revue L1100 (16-12) : les écritures en attente qui rouvrent un lot, l'option avant la commande, le D-n convoité, la course avec l'application,
// le registre illisible, la lecture commune du registre.

const commitAll = (dir: string, m: string) => { for (const a of [['add', '-A'], ['commit', '-qm', m]]) execFileSync('git', a, { cwd: dir }); };

/** Un projet dont D-1 est portée par L1 ; L1 abandonné et commité si `dropped`. */
function porteParL1(dropped: boolean): string {
  const dir = projetTenu();
  expect(cli(dir, 'demande', 'D-1', 'lot', 'L1').code).toBe(0);
  if (dropped) expect(cli(dir, 'drop', 'L1', '--reason', 'plus utile').code).toBe(0);
  commitAll(dir, 'lot');
  return dir;
}

describe('revue L1100 — raf todo et raf status en attente rouvrent ou abandonnent le lot', () => {
  it('raf todo L1 en attente sur L1 abandonné : la demande n’est plus signalée (pas de second lot)', () => {
    const dir = porteParL1(true);
    expect(solo(dir).join('\n')).toMatch(/D-1 « à porter » : L1 : abandonné/);
    held(dir, () => expect(cli(dir, 'todo', 'L1').out).toMatch(/en attente/));
    expect(solo(dir)).toEqual([]);
  });

  it('l’ordre compte : drop puis todo en attente → porté ; drop, todo, drop → abandonné', () => {
    const a = porteParL1(false);
    held(a, () => {
      expect(cli(a, 'drop', 'L1', '--reason', 'plus utile').out).toMatch(/en attente/);
      expect(solo(a).join('\n')).toMatch(/L1 : abandonné/);
      expect(cli(a, 'todo', 'L1').out).toMatch(/en attente/);
    });
    expect(solo(a)).toEqual([]);
    held(a, () => expect(cli(a, 'drop', 'L1', '--reason', 'plus utile').out).toMatch(/en attente/));
    expect(solo(a).join('\n')).toMatch(/D-1 « à porter » : L1 : abandonné/);
  });

  it('raf todo d’un lot inconnu en attente ne fait pas exister ce lot', () => {
    const dir = projetTenu();
    cli(dir, 'demande', 'D-1', 'lot', 'L7');
    commitAll(dir, 'lot');
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      // écrit à la main : raf le refuserait à la mise en attente, mais une attente ancienne peut le porter
      writeFileSync(join(dir, '.cadence/plan-en-attente.yaml'), `- { date: "2026-12-16T09:00:00.000Z", tenu: porte, argv: [todo, L7] }\n`);
      expect(solo(dir).join('\n')).toMatch(/D-1 « à porter » : L7 : absent du plan/);
    } finally {
      unhold();
    }
  });

  /** Un projet aux états détaillés : L1 porte D-1, dans l'état `etat`. */
  function projetEtats(etat: string, status: string): string {
    const dir = gitRepo(tempDir());
    writeFileSync(join(dir, 'cadence.yaml'), 'plan:\n  states: { a_faire: todo, en_cours: doing, bloque: doing, termine: done, abandonne: dropped }\n  blockedState: bloque\n');
    mkdirSync(join(dir, '.cadence'), { recursive: true });
    writeFileSync(join(dir, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n  - id: L1\n    title: "Lot L1"\n    status: ${status}\n    state: ${etat}\n    estimate: 1\n`);
    demande(dir, 'D-1', 'à porter', 'ouverte', ['L1']);
    commitAll(dir, 'init');
    return dir;
  }

  it('raf status ne franchit pas dropped, même en attente (refusé avant : rien à rejouer pour le tour) ; la demande reste signalée ou portée', () => {
    const vivant = projetEtats('a_faire', 'todo');
    held(vivant, () => {
      const r = cli(vivant, 'status', 'L1', 'abandonne');
      expect(r.code).not.toBe(0);
      expect(r.err).toMatch(/refusé avant la mise en attente.*passer par raf drop L1 --reason "pourquoi"$/m);
    });
    expect(solo(vivant)).toEqual([]);
    const mort = projetEtats('abandonne', 'dropped');
    held(mort, () => expect(cli(mort, 'status', 'L1', 'a_faire').err).toMatch(/refusé avant la mise en attente.*passer par raf todo L1$/m));
    expect(solo(mort).join('\n')).toMatch(/D-1 « à porter » : L1 : abandonné/);
    held(mort, () => expect(cli(mort, 'todo', 'L1').out).toMatch(/en attente/)); // le geste que raf indique, lui, rouvre
    expect(solo(mort)).toEqual([]);
  });
});

describe('revue L1100 — une option avant la commande ne cache pas l’écriture en attente', () => {
  it('raf --json demande D-1 etat ouverte en attente : la demande rouverte sans lot est signalée', () => {
    const dir = projetTenu();
    cli(dir, 'demande', 'D-1', 'etat', 'abandonnée', 'plus utile');
    commitAll(dir, 'abandon');
    expect(solo(dir)).toEqual([]);
    held(dir, () => expect(cli(dir, '--json', 'demande', 'D-1', 'etat', 'ouverte').code).toBe(0));
    expect(readPending(dir).map((w) => w.argv[0])).toEqual(['--json']);
    expect(solo(dir).join('\n')).toMatch(/demo · D-1 « à porter » : aucun lot/);
  });

  it('raf --json drop L1 en attente : le lot est abandonné pour le tour', () => {
    const dir = porteParL1(false);
    held(dir, () => expect(cli(dir, '--json', 'drop', 'L1', '--reason', 'plus utile').code).toBe(0));
    expect(readPending(dir).map((w) => w.argv[0])).toEqual(['--json']);
    expect(solo(dir).join('\n')).toMatch(/L1 : abandonné/);
  });
});

describe('revue L1100 — un D-n réservé en attente et pris au registre : la commande ne vise pas la mauvaise demande', () => {
  it('la ligne de l’autre D-2 ne donne pas « raf demande D-2 lot » à jouer tout de suite : branche tenue, elle attend que le programme la rende', () => {
    const dir = projetTenu();
    held(dir, () => {
      expect(cli(dir, 'demande', 'new', 'réservée').out).toMatch(/^Noté D-2 /);
      demande(dir, 'D-2', 'du run'); // un run intègre sa D-2 pendant que la branche est tenue
      const lines = solo(dir).join('\n');
      expect(lines).toMatch(/demo · D-2 « du run » : aucun lot — D-2 est aussi réservé par un raf demande new en attente, qui sera renuméroté : une écriture sur D-2 mise en attente irait à la réservée ; quand cadence verify --gate abc1234 aura rendu la branche et l'attente appliquée \(raf attente appliquer est refusé d'ici là\), raf demande D-2 lot <id>/);
      expect(lines).not.toMatch(/« du run » .*puis raf demande D-2 lot <id> ;/);
      expect(lines).toMatch(/D-2 \(réservée en attente, renumérotée à l'application\) « réservée »/);
    });
  });

  it('la prémisse : raf demande D-2 lot L1 mis en attente derrière le new va à la réservée renumérotée, pas à la D-2 du run ; joué après, il va à la bonne', () => {
    const dir = projetTenu();
    const unhold = holdRepo(dir, 'porte', 'cadence verify --gate abc1234');
    try {
      expect(cli(dir, 'demande', 'new', 'réservée').out).toMatch(/^Noté D-2 /);
      demande(dir, 'D-2', 'du run');
      commitAll(dir, 'intégration du run');
      expect(cli(dir, 'demande', 'D-2', 'lot', 'L1').out).toMatch(/en attente/); // le geste direct, joué trop tôt
    } finally {
      unhold();
    }
    const r = cli(dir, 'attente', 'appliquer');
    expect(r.code, r.err).toBe(0);
    const lotsOf = (id: string) => (JSON.parse(readFileSync(join(dir, `.cadence/demandes/${id}.json`), 'utf8')) as { lots?: string[] }).lots ?? [];
    expect(lotsOf('D-2')).toEqual([]); // la D-2 du run n'a pas reçu son lot
    expect(lotsOf('D-3')).toEqual(['L1']);
    expect(solo(dir).join('\n')).toMatch(/D-2 « du run » : aucun lot — lui donner un lot : raf add/); // attente appliquée : le geste direct revient
    expect(cli(dir, 'demande', 'D-2', 'lot', 'L1').code).toBe(0);
    expect(lotsOf('D-2')).toEqual(['L1']);
  });

  it('le geste sûr : sans réservation concurrente, la ligne garde le geste direct', () => {
    const dir = projetTenu();
    demande(dir, 'D-2', 'du run');
    expect(solo(dir).join('\n')).toMatch(/D-2 « du run » : aucun lot — lui donner un lot : raf add "<titre>" \(s'il n'existe pas\), puis raf demande D-2 lot <id> ;/);
  });
});

describe('revue L1100 — l’attente lue pendant que raf attente appliquer joue un new', () => {
  it('l’attente change entre deux lectures : relue, la demande créée compte une fois, sans « renumérotée »', () => {
    const dir = projetTenu();
    held(dir, () => expect(cli(dir, 'demande', 'new', 'neuve').out).toMatch(/^Noté D-2 /));
    const avant = readPending(dir);
    let n = 0;
    // la 1re lecture voit le new ; l'application crée alors D-2 et vide l'attente
    const read = (d: string) => {
      if (d !== dir) return [];
      if (n++ === 0) {
        demande(dir, 'D-2', 'neuve');
        return avant;
      }
      return [];
    };
    const lines = tourDemandeLines(dir, [{ root: dir, name: 'demo' }], true, { read, pauseMs: 0 });
    expect(lines[0]).toMatch(/: 2 demandes ouvertes sans lot au plan —/);
    expect(lines.filter((l) => / · D-2 /.test(l))).toHaveLength(1);
    expect(lines.join('\n')).not.toMatch(/renumérotée|réservée|non lu/);
  });

  it('l’attente change à chaque lecture : la ligne dit que l’instantané n’est pas sûr', () => {
    const dir = projetTenu();
    let n = 0;
    const read = (d: string) => (d === dir ? [{ date: `2026-12-16T09:00:0${n++ % 10}.000Z`, tenu: 'porte', argv: ['note', 'L1', 'x'] }] : []);
    const lines = tourDemandeLines(dir, [{ root: dir, name: 'demo' }], true, { read, pauseMs: 0 });
    // revue r2 : un registre sans instantané sûr n'est plus jugé (ses lignes pouvaient compter deux fois une demande déjà créée)
    expect(lines).toEqual([
      '⚠ registre des demandes (.cadence/demandes) : 1 registre non lu — le moteur et cadence suivant ne lisent que les plans',
      '  demo · l\'attente a changé pendant la lecture (raf attente appliquer en cours ?) : ses demandes ne sont pas jugées, une demande déjà créée compterait deux fois — relancer cadence lead tour',
    ]);
  });
});

describe('revue L1100 — un registre qui ne se lit pas est dit, pas pris pour vide', () => {
  it('.cadence/demandes illisible (un fichier à sa place) : sa ligne et son compte', () => {
    const dir = project(lot('L1', 'todo'));
    mkdirSync(join(dir, '.cadence'), { recursive: true });
    writeFileSync(join(dir, '.cadence/demandes'), 'pas un dossier');
    const lines = solo(dir);
    expect(lines[0]).toBe('⚠ registre des demandes (.cadence/demandes) : 1 registre non lu — le moteur et cadence suivant ne lisent que les plans');
    expect(lines[1]).toMatch(/^ {2}demo · registre \.cadence\/demandes illisible \(ENOTDIR.*\) : ses demandes ne sont pas lues$/);
    const r = cli(dir, 'demande');
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(/\.cadence\/demandes illisible : ENOTDIR/);
  });
});

describe('revue L1100 — une seule lecture du registre : raf demande, le compactage et le tour disent la même chose', () => {
  it('« Ouverte » est ouverte et « livree » ne l’est pas, pour la liste de raf demande comme pour le tour', () => {
    const dir = project(lot('L1', 'todo'));
    demande(dir, 'D-1', 'majuscule', 'Ouverte');
    demande(dir, 'D-2', 'sans accent', 'livree');
    const list = cli(dir, 'demande').out;
    expect(list).toMatch(/^D-1 {2}ouverte {2}majuscule$/m);
    expect(list).not.toMatch(/D-2/);
    const tour = solo(dir).join('\n');
    expect(tour).toMatch(/D-1 « majuscule »/);
    expect(tour).not.toMatch(/D-2/);
  });

  it('le compactage compte aussi « Ouverte » (lecture commune)', async () => {
    const dir = gitRepo();
    writeFileSync(join(dir, 'cadence.yaml'), 'gardes:\n  compactage: on\n');
    demande(dir, 'D-1', 'majuscule', 'Ouverte');
    demande(dir, 'D-2', 'sans accent', 'livree');
    const out: string[] = [];
    await run(['claude-hook', 'compactage'], { cwd: dir, env: { CADENCE_HOME: tempDir() }, out: (l) => out.push(l), err: () => {}, now: NOW,
      stdin: () => JSON.stringify({ cwd: dir, hook_event_name: 'PreCompact' }) });
    expect(out.join('\n')).toMatch(/- demande \S+ D-1 : majuscule/);
    expect(out.join('\n')).not.toMatch(/D-2/);
  });

  it('docs/lead.md montre la ligne telle que le tour l’écrit (« L9 : absent du plan »)', () => {
    const doc = readFileSync(join(__dirname, '..', 'docs/lead.md'), 'utf8');
    expect(doc).toContain('alpha · D-3 « text » : L9 : absent du plan — lui donner un lot : cd alpha && raf add "<titre>"');
    const dir = project(lot('L1', 'todo'));
    demande(dir, 'D-3', 'text', 'ouverte', ['L9']);
    expect(solo(dir).join('\n')).toContain('demo · D-3 « text » : L9 : absent du plan — lui donner un lot : raf add "<titre>"');
  });
});

// Revue L1100 r2 (16-12) : le new déjà joué par une application en cours, `raf --json add`, le cd des gestes d'un sous-projet, `lots: "L1"`,
// le registre lu avant le plan, le lien vers un projet.

const sansPause = (dir: string, io: Parameters<typeof tourDemandeLines>[3] = {}) =>
  tourDemandeLines(dir, [{ root: dir, name: 'demo' }], true, { pauseMs: 0, ...io });
const attente = (dir: string, ...argvs: string[][]) =>
  writeFileSync(join(dir, '.cadence/plan-en-attente.yaml'), argvs.map((a) => `- { date: "2026-12-16T09:00:00.000Z", tenu: porte, argv: ${JSON.stringify(a)} }\n`).join(''));

describe('revue L1100 r2 — raf attente appliquer en cours : le new déjà joué ne compte pas deux fois', () => {
  /** Une attente de deux écritures ; `pendant` est appelé au milieu de l'application réelle (le new joué, D-2 créée, l'attente pas encore réécrite). */
  function pendantLApplication(pendant: (dir: string) => void): string {
    const dir = projetTenu();
    held(dir, () => {
      expect(cli(dir, 'demande', 'new', 'neuve').out).toMatch(/^Noté D-2 /);
      expect(cli(dir, 'note', 'L1', 'vu').out).toMatch(/en attente/);
    });
    let n = 0;
    // l'application réelle tient le verrou de l'attente ; le new est joué comme raf le joue (D-2.json écrit), la note ne change rien au registre
    applyPending(dir, (argv) => {
      if (n++ === 0) demande(dir, 'D-2', argv.at(-1)!);
      else pendant(dir);
      return 0;
    }, () => {});
    expect(n).toBe(2);
    return dir;
  }

  it('le scénario de la revue : D-2.json créé, l’attente identique aux deux lectures → aucune D-2, la ligne dit l’écriture en cours', () => {
    let lines: string[] = [];
    const dir = pendantLApplication((d) => {
      expect(readFileSync(join(d, '.cadence/demandes/D-2.json'), 'utf8')).toContain('neuve');
      expect(readPending(d)).toHaveLength(2); // le new joué est encore dans l'attente
      lines = sansPause(d);
    });
    expect(lines).toEqual([
      '⚠ registre des demandes (.cadence/demandes) : 1 registre non lu — le moteur et cadence suivant ne lisent que les plans',
      '  demo · une écriture de l\'attente est en cours (raf attente appliquer, ici ou dans un autre arbre du dépôt : verrou de l\'attente posé) : ses demandes ne sont pas jugées, une demande déjà créée compterait deux fois — relancer cadence lead tour',
    ]);
    // l'application finie, le verrou est rendu : chaque demande une fois
    const apres = sansPause(dir);
    expect(apres[0]).toMatch(/: 2 demandes ouvertes sans lot au plan —/);
    expect(apres.filter((l) => / · D-2 /.test(l))).toEqual([expect.stringMatching(/demo · D-2 « neuve » : aucun lot — lui donner un lot/)]);
  });

  it('sans le verrou, le même état donnerait D-2 deux fois (la prémisse : c’est le verrou qui tranche)', () => {
    let lines: string[] = [];
    pendantLApplication((d) => { lines = sansPause(d, { busy: () => false }); });
    expect(lines.filter((l) => / · D-2 /.test(l))).toHaveLength(2);
  });

  it('verrou posé au premier essai, rendu ensuite : le tour relit et juge', () => {
    const dir = projetTenu();
    attente(dir, ['note', 'L1', 'x']);
    let n = 0;
    const lines = sansPause(dir, { busy: () => n++ === 0 });
    expect(n).toBe(2);
    expect(lines).toEqual([expect.stringMatching(/: 1 demande ouverte sans lot au plan —/), expect.stringMatching(/demo · D-1 « à porter » : aucun lot/)]);
  });

  it('verrou posé mais aucune écriture en attente dans cet arbre (un autre arbre du dépôt applique la sienne) : jugé, le verrou n’est pas même lu', () => {
    const dir = projetTenu();
    let n = 0;
    expect(sansPause(dir, { busy: () => { n++; return true; } }).join('\n')).toMatch(/demo · D-1 « à porter » : aucun lot/);
    expect(n).toBe(0);
    attente(dir, ['note', 'L1', 'x']);
    expect(sansPause(dir, { busy: () => true }).join('\n')).not.toMatch(/D-1/);
  });

  it('un verrou abandonné (processus mort) n’empêche pas de juger ; un verrou d’un processus vivant, si', () => {
    const dir = projetTenu();
    const lock = join(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir, encoding: 'utf8' }).trim(), 'cadence/plan-en-attente.lock');
    mkdirSync(join(lock, '..'), { recursive: true });
    attente(dir, ['note', 'L1', 'x']);
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 22 + 12345, started: '2026-12-16T09:00:00.000Z' }));
    expect(sansPause(dir).join('\n')).toMatch(/demo · D-1 « à porter » : aucun lot/);
    writeFileSync(lock, JSON.stringify({ pid: process.pid, started: '2026-12-16T09:00:00.000Z' }));
    expect(sansPause(dir).join('\n')).toMatch(/verrou de l'attente posé/);
    expect(sansPause(dir).join('\n')).not.toMatch(/D-1/);
  });

  it('dossier de plusieurs projets : seul le registre dont l’attente s’applique n’est pas jugé', () => {
    const d = dossier();
    demande(d.alpha, 'D-1', 'alpha');
    demande(d.beta, 'D-1', 'beta');
    for (const p of [d.alpha, d.beta]) attente(p, ['note', 'L1', 'x']);
    const lines = tourDemandeLines(d.parent, [{ root: d.alpha, name: 'depot' }, { root: d.beta, name: 'outils/beta' }], false, { pauseMs: 0, busy: (dir) => dir === d.beta });
    expect(lines[0]).toMatch(/: 1 demande ouverte sans lot au plan, 1 registre non lu —/);
    expect(lines.join('\n')).toMatch(/depot · D-1 « alpha »/);
    expect(lines.join('\n')).toMatch(/outils\/beta · une écriture de l'attente est en cours/);
    expect(lines.join('\n')).not.toMatch(/« beta »/);
  });
});

describe('revue L1100 r2 — raf --json add en attente reçoit son id prévu', () => {
  it('D-1 rattachée au lot prévu d’un raf --json add en attente n’est pas signalée', () => {
    const dir = projetTenu();
    held(dir, () => {
      expect(cli(dir, '--json', 'add', 'Second').code).toBe(0);
      expect(cli(dir, 'demande', 'D-1', 'lot', 'L2').out).toMatch(/en attente/);
    });
    expect(readPending(dir)[0]).toMatchObject({ argv: ['--json', 'add', 'Second'], prevu: 'L2' });
    expect(solo(dir)).toEqual([]);
  });

  it('seul un add reçoit un id prévu : raf note L1 add est une note', () => {
    const dir = projetTenu();
    held(dir, () => expect(cli(dir, 'note', 'L1', 'add').out).toMatch(/en attente/));
    expect(readPending(dir)).toMatchObject([{ argv: ['note', 'L1', 'add'] }]);
    expect(readPending(dir)[0]!.prevu).toBeUndefined();
  });

  it('l’add joué sous un autre id que le prévu le dit aussi derrière --json', () => {
    const dir = projetTenu();
    // l'id annoncé à la mise en attente (L1) a été pris depuis par un autre lot
    writeFileSync(join(dir, '.cadence/plan-en-attente.yaml'), '- { date: "2026-12-16T09:00:00.000Z", tenu: porte, argv: ["--json", add, Second], prevu: L9 }\n');
    const r = cli(dir, 'attente', 'appliquer');
    expect(r.out + r.err).toMatch(/⚠ raf add : L2 créé, et non L9 annoncé à la mise en attente/);
  });
});

describe('revue L1100 r2 — D-n réservé et pris dans un sous-projet : chaque commande porte son cd', () => {
  it('branche rendue : un seul cd pour les deux commandes à jouer à la suite ; la clôture, autre geste, a le sien', () => {
    const d = dossier();
    demande(d.parent, 'D-1', 'du dossier', 'ouverte', ['depot:L1']); // la D-1 qu'une commande sans cd écrirait
    demande(d.beta, 'D-1', 'du run');
    attente(d.beta, ['demande', 'new', '--id', 'D-1', '--', 'réservée']);
    const lines = tourOf(d);
    expect(lines.find((l) => /« du run »/.test(l))).toMatch(/ ; cd outils\/beta && raf attente appliquer, puis au même endroit raf demande D-1 lot <id> \(ou etat livrée \| abandonnée\)$/);
    expect(lines.find((l) => /« réservée »/.test(l))).toMatch(/elle aura le numéro suivant : cd outils\/beta && raf attente appliquer, puis au même endroit raf demande <son D-n> lot <id>$/);
    // jamais deux cd relatifs enchaînés : le second partirait de outils/beta
    for (const l of lines) expect(l).not.toMatch(/cd outils\/beta &&[^;]*cd outils\/beta/);
  });

  it('branche tenue : la commande d’après porte le cd', () => {
    const d = dossier();
    writeFileSync(join(d.alpha, 'f'), 'x');
    commitAll(d.alpha, 'init');
    demande(d.alpha, 'D-1', 'du run');
    attente(d.alpha, ['demande', 'new', '--id', 'D-1', '--', 'réservée']);
    held(d.alpha, () => {
      expect(tourOf(d).find((l) => /« du run »/.test(l))).toMatch(/\(raf attente appliquer est refusé d'ici là\), cd depot && raf demande D-1 lot <id>/);
    });
  });

  it('sous-projet sans collision : la clôture et la commande d’une entrée illisible portent leur cd ; au dossier du tour, aucune', () => {
    const d = dossier();
    demande(d.parent, 'D-1', 'du dossier');
    demande(d.beta, 'D-1', 'de beta');
    writeFileSync(join(d.beta, '.cadence/demandes/D-2.json'), '{ cassé');
    const lines = tourOf(d);
    expect(lines.find((l) => /« de beta »/.test(l))).toMatch(/lui donner un lot : cd outils\/beta && raf add "<titre>" \(s'il n'existe pas\), puis raf demande D-1 lot <id> ; réglée ou à laisser : cd outils\/beta && raf demande D-1 etat livrée "<preuve>" \| abandonnée "<raison>"$/);
    expect(lines.find((l) => /D-2 illisible/.test(l))).toMatch(/son état n'est pas connu — cd outils\/beta && raf demande D-2$/);
    expect(lines.find((l) => /« du dossier »/.test(l))).not.toMatch(/réglée ou à laisser : cd /);
  });

  it('le cd suit le chemin du tour : lien dans le dossier → son nom ; dossier du tour atteint par un lien → chemin sous lui ; projet hors du dossier → absolu', () => {
    const d = dossier();
    demande(d.alpha, 'D-1', 'x');
    const hors = tempDir();
    symlinkSync(d.alpha, join(hors, 'lien'));
    expect(tourDemandeLines(hors, [{ root: join(hors, 'lien'), name: 'lien' }], false).join('\n')).toContain('lui donner un lot : cd lien && raf add');
    const versDossier = join(tempDir(), 'tour');
    symlinkSync(d.parent, versDossier);
    expect(tourDemandeLines(versDossier, [{ root: realpathSync(d.alpha), name: 'depot' }], false).join('\n')).toContain('lui donner un lot : cd depot && raf add');
    expect(tourDemandeLines(hors, [{ root: d.alpha, name: 'ailleurs' }], false).join('\n')).toContain(`lui donner un lot : cd ${realpathSync(d.alpha)} && raf add`);
  });

  it.each([['mon projet', `'mon projet'`], ['$(touch x)', `'$(touch x)'`], [`l'atelier`, `'l'\\''atelier'`], ['-n', './-n'], ['a_b.c-d', 'a_b.c-d']])(
    'le dossier %s se colle après cd sous la forme %s (rien que le shell interprète)', (nom, cite) => {
      const parent = tempDir();
      const p = join(parent, nom);
      mkdirSync(join(p, '.cadence'), { recursive: true });
      execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: p });
      writeFileSync(join(p, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${lot('L1', 'todo')}`);
      demande(p, 'D-1', 'x');
      const line = tourDemandeLines(parent, [{ root: p, name: nom }], false).join('\n');
      expect(line).toContain(`lui donner un lot : cd ${cite} && raf add`);
      // la commande citée mène bien au dossier, sans rien exécuter d'autre
      expect(execFileSync('sh', ['-c', `cd ${cite} && pwd -P`], { cwd: parent, encoding: 'utf8' }).trim()).toBe(execFileSync('pwd', ['-P'], { cwd: p, encoding: 'utf8' }).trim());
    });

  it('registre illisible et attente en cours : un seul « registre non lu »', () => {
    const dir = project(lot('L1', 'todo'));
    writeFileSync(join(dir, '.cadence/demandes'), 'pas un dossier');
    const lines = sansPause(dir, { busy: () => true });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/: 1 registre non lu —/);
  });
});

describe('revue L1100 r2 — une entrée dont lots n’est pas une liste est illisible, elle ne fait pas tomber la liste', () => {
  const brut = (dir: string, id: string, e: unknown) => writeFileSync(join(dir, '.cadence/demandes', `${id}.json`), `${JSON.stringify(e)}\n`);

  it('lots: "L1" : raf demande liste les autres et la dit illisible ; le tour aussi ; raf demande D-2 lot refuse sans écrire', () => {
    const dir = project(lot('L1', 'todo'));
    demande(dir, 'D-1', 'saine');
    brut(dir, 'D-2', { id: 'D-2', texte: 'x', etat: 'ouverte', lots: 'L1' });
    const r = cli(dir, 'demande');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^D-1 {2}ouverte {2}saine$/m);
    expect(r.out).toMatch(/^D-2 {2}illisible \(lots n'est pas une liste de lots\)$/m);
    expect(solo(dir).join('\n')).toMatch(/demo · D-2 illisible \(lots n'est pas une liste de lots\) : son état n'est pas connu/);
    const avant = readFileSync(join(dir, '.cadence/demandes/D-2.json'), 'utf8');
    const w = cli(dir, 'demande', 'D-2', 'lot', 'L1');
    expect(w.code).not.toBe(0);
    expect(w.err).toMatch(/D-2\.json illisible : lots n'est pas une liste de lots — corriger le fichier à la main/);
    expect(readFileSync(join(dir, '.cadence/demandes/D-2.json'), 'utf8')).toBe(avant);
  });

  it.each([
    [{ etat: 'ouverte', lots: ['L1', 3] }, 'lots n\'est pas une liste de lots'],
    [{ etat: 'ouverte', texte: 12 }, 'texte n\'est pas un texte'],
    [{ etat: ['ouverte'] }, 'etat n\'est pas un texte'],
    [{ etat: 'ouverte', id: 2 }, 'id n\'est pas un texte'],
    [['ouverte'], 'pas un objet JSON'],
    [null, 'pas un objet JSON'],
  ])('%j → %s, pour la liste comme pour le tour', (e, why) => {
    const dir = project(lot('L1', 'todo'));
    mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
    brut(dir, 'D-1', e);
    const r = cli(dir, 'demande');
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`D-1  illisible (${why})`);
    expect(solo(dir).join('\n')).toContain(`demo · D-1 illisible (${why})`);
  });

  it('une entrée sans lots, ou lots: [], reste lue', () => {
    const dir = project(lot('L1', 'todo'));
    mkdirSync(join(dir, '.cadence/demandes'), { recursive: true });
    brut(dir, 'D-1', { id: 'D-1', texte: 'sans', etat: 'ouverte' });
    brut(dir, 'D-2', { id: 'D-2', texte: 'vide', etat: 'ouverte', lots: [] });
    expect(cli(dir, 'demande').out).not.toMatch(/illisible/);
    expect(solo(dir)[0]).toMatch(/: 2 demandes ouvertes sans lot au plan —/);
  });
});

describe('revue L1100 r2 — le registre est lu avant le plan', () => {
  it('raf add puis raf demande D-1 lot L2 joués pendant la lecture : jamais « L2 : absent du plan »', () => {
    const dir = projetTenu();
    let n = 0;
    // 1re lecture de l'attente : avant le registre et le plan. Juste après elle… rien ; à la 2e (après le plan), les deux commandes sont passées.
    const lines = sansPause(dir, { read: () => {
      if (n++ === 1) {
        expect(cli(dir, 'add', 'Second').out).toMatch(/L2/);
        expect(cli(dir, 'demande', 'D-1', 'lot', 'L2').code).toBe(0);
      }
      return [];
    } });
    expect(lines.join('\n')).not.toMatch(/absent du plan/);
    expect(lines.join('\n')).toMatch(/D-1 « à porter » : aucun lot/); // l'instantané d'avant les deux commandes
  });

  it('pour deux registres : le plan du projet est lu après le registre du dossier qui le cite (autre:L2)', () => {
    const d = dossier();
    demande(d.parent, 'D-1', 'du dossier');
    let n = 0;
    const lines = tourDemandeLines(d.parent, [{ root: d.alpha, name: 'depot' }, { root: d.beta, name: 'outils/beta' }], false, { pauseMs: 0, busy: () => false, read: () => {
      // 3 lectures d'attente (dossier, depot, beta) entrelacées avec les registres ; après la dernière, avant tout plan :
      if (++n === 3) {
        writeFileSync(join(d.alpha, '.cadence/raf.yaml'), `version: 1\nproject: demo\nprefix: L\nlots:\n${lot('L1', 'todo')}${lot('L2', 'todo')}`);
        demande(d.parent, 'D-1', 'du dossier', 'ouverte', ['depot:L2']);
      }
      return [];
    } });
    expect(lines.join('\n')).not.toMatch(/absent du plan/);
    expect(lines.join('\n')).toMatch(/D-1 « du dossier » : aucun lot/);
  });
});

describe('revue L1100 r2 — un lien vers un projet est ce projet', () => {
  it('cadence lead tour <lien> : chaque demande une fois, sous le nom du projet, sans cd', () => {
    const dir = gitRepo(tempDir());
    expect(cli(dir, 'init', '--no-hook').code).toBe(0);
    demande(dir, 'D-1', 'une seule');
    const lien = join(tempDir(), 'lien');
    symlinkSync(dir, lien);
    const r = cli(tempDir(), 'lead', 'tour', lien);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/: 1 demande ouverte sans lot au plan —/);
    expect(r.out.split('\n').filter((l) => /D-1 « une seule »/.test(l))).toEqual([expect.stringMatching(/^ {2}lien · D-1 « une seule » : aucun lot — lui donner un lot : raf add /)]);
    expect(r.out).not.toMatch(/\(dossier\)/);
  });

  it('un projet du dossier atteint par un lien et par son chemin : lu une fois', () => {
    const d = dossier();
    demande(d.alpha, 'D-1', 'une seule');
    symlinkSync(d.alpha, join(d.parent, 'lien'));
    const lines = tourDemandeLines(d.parent, [{ root: d.alpha, name: 'depot' }, { root: join(d.parent, 'lien'), name: 'lien' }], false);
    expect(lines.filter((l) => /D-1/.test(l))).toHaveLength(1);
  });
});

describe('revue L1100 r2 — relecture : option avant demande au jeu à blanc, attente mal formée', () => {
  it('raf --json demande D-1 lot L1 en attente n’est pas joué pour de vrai par la mise en attente suivante', () => {
    const dir = projetTenu();
    const avant = readFileSync(join(dir, '.cadence/demandes/D-1.json'), 'utf8');
    held(dir, () => {
      expect(cli(dir, '--json', 'demande', 'D-1', 'lot', 'L1').code).toBe(0);
      expect(cli(dir, 'note', 'L1', 'une note').out).toMatch(/en attente/);
      expect(readFileSync(join(dir, '.cadence/demandes/D-1.json'), 'utf8')).toBe(avant);
    });
    expect(readPending(dir).map((w) => w.argv[0])).toEqual(['--json', 'note']);
  });

  it.each(['abc\n', 'a: 1\n', '- 1\n', '- { argv: demande }\n', '- { argv: [demande, 3] }\n'])('une attente qui n’est pas une liste d’écritures (%j) : le tour juge sur le registre seul', (yaml) => {
    const dir = projetTenu();
    writeFileSync(join(dir, '.cadence/plan-en-attente.yaml'), yaml);
    expect(solo(dir).join('\n')).toMatch(/demo · D-1 « à porter » : aucun lot/);
  });
});
