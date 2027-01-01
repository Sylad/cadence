import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { run } from '../src/cli.js';
import { processStart } from '../src/proc.js';
import { Plan } from '../src/plan/plan.js';
import { cadenceHome } from '../src/registre/registry.js';
import { VagueSurDisque } from './vague-sur-disque.js';
import { reap, writeRun } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// le registre (runs de cadence run) est propre à chaque test (comme dans lot-objectif-et-entree-cli.test.ts)
const fileHome = process.env.CADENCE_HOME;
beforeEach(() => {
  process.env.CADENCE_HOME = tempDir();
});
afterEach(() => {
  process.env.CADENCE_HOME = fileHome;
  reap();
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

type L = { title: string; uses?: string[]; doing?: boolean; after?: string[] };

/** Dossier parent de projets git, chacun avec son plan (`uses:` posé par lot) ; `parentYaml` : cadence.yaml du parent. */
function parentWith(projects: Record<string, L[]>, parentYaml = 'resources: [banc, passerelle]\n') {
  const parent = tempDir();
  const dirs: Record<string, string> = {};
  for (const [name, lots] of Object.entries(projects)) {
    const dir = join(parent, name);
    mkdirSync(dir, { recursive: true });
    for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@e.x'], ['config', 'user.name', 'T'], ['config', 'commit.gpgsign', 'false']]) git(dir, ...a);
    const plan = Plan.create(join(dir, '.cadence/raf.yaml'), name, 'L', '2026-09-01');
    for (const l of lots) {
      const id = plan.add(l.title, '2026-10-01', { estimate: 1, uses: l.uses, after: l.after });
      if (l.doing) plan.setStatus(id, 'doing', '2026-10-01');
    }
    plan.save();
    writeFileSync(join(dir, 'cadence.yaml'), 'porte:\n  precheck: false\n');
    git(dir, 'add', '--', '.cadence/raf.yaml', 'cadence.yaml');
    git(dir, 'commit', '-q', '-m', 'chore: plan');
    dirs[name] = dir;
  }
  writeFileSync(join(parent, 'cadence.yaml'), parentYaml);
  return { parent, dirs };
}

async function tour(dir: string, ...extra: string[]) {
  const out: string[] = [];
  const code = await run(['lead', 'tour', ...extra], { cwd: dir, env: { RAF_TODAY: '2026-10-23' }, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-10-23T09:00:00') });
  return { code, out: out.join('\n') };
}

const FREE = 'tirables, ressources libres : ';

describe('L252 — lead tour : les lots prêts dont les ressources sont libres', () => {
  it('R1 — un lot doing qui tient banc écarte les prêts qui l\'utilisent, dans tous les projets', async () => {
    const { parent } = parentWith({
      alpha: [{ title: 'Banc en cours', uses: ['banc'], doing: true }, { title: 'Autre banc', uses: ['banc'] }, { title: 'Sans ressource' }, { title: 'Passerelle', uses: ['passerelle'] }],
      beta: [{ title: 'Beta banc', uses: ['banc'] }, { title: 'Beta libre' }],
    });
    const line = (await tour(parent)).out.split('\n').find((l) => l.startsWith(FREE))!;
    expect(line).toBe(`${FREE}alpha:L3 Sans ressource · alpha:L4 Passerelle (passerelle) · beta:L2 Beta libre`);
  });

  it('R2 — sans lot doing, tous les prêts sont libres et la ressource est indiquée', async () => {
    const { parent } = parentWith({ alpha: [{ title: 'A', uses: ['banc'] }], beta: [{ title: 'B', uses: ['banc'] }] });
    const line = (await tour(parent)).out.split('\n').find((l) => l.startsWith(FREE))!;
    expect(line).toBe(`${FREE}alpha:L1 A (banc) · beta:L1 B (banc)`);
  });

  // L853 (retrait des vagues R4) : plus aucune vague vivante ne tient de ressource ni de lot ; les cas R3 de vague (vague qui tient banc, lot fini,
  // état illisible, lot sans uses:) deviennent ceux d'un cadence run vivant (--lot, L779), seul à porter encore un lot hors du plan, et d'un reste de vague ignoré.
  it('R3 — un cadence run vivant qui sert un lot tenant banc l\'écarte aussi, son propre lot n\'est pas listé', async () => {
    const { parent } = parentWith({ proj: [{ title: 'Dans le run', uses: ['banc'] }, { title: 'Libre' }], beta: [{ title: 'Beta banc', uses: ['banc'] }, { title: 'Beta passerelle', uses: ['passerelle'] }] });
    writeRun(cadenceHome(), parent, 'run-1', { lot: 'L1' });
    const line = (await tour(parent)).out.split('\n').find((l) => l.startsWith(FREE))!;
    expect(line).toBe(`${FREE}beta:L2 Beta passerelle (passerelle) · proj:L2 Libre`);
  });

  it('R3 — un run fini (état qui n\'est plus en-cours) ne tient plus sa ressource', async () => {
    const { parent } = parentWith({ proj: [{ title: 'Rendu', uses: ['banc'] }], beta: [{ title: 'Beta banc', uses: ['banc'] }] });
    writeRun(cadenceHome(), parent, 'run-1', { lot: 'L1', etat: 'integre' });
    expect((await tour(parent)).out).toContain(`${FREE}beta:L1 Beta banc (banc) · proj:L1 Rendu (banc)`);
  });

  it('L853 — reste d\'une vague vivante qui tenait banc : elle ne tient plus rien, tous les prêts sont libres', async () => {
    const { parent, dirs } = parentWith({ alpha: [{ title: 'Dans la vague', uses: ['banc'] }, { title: 'Libre' }], beta: [{ title: 'Beta banc', uses: ['banc'] }] });
    const store = VagueSurDisque.reserve(parent, '2026-10-23-0900')!;
    store.writeWave({ id: store.id, created: '2026-10-23T09:00:00Z', cwd: parent, budget: 1, consumed: 0, cacheRead: 0, status: 'running', pid: process.ppid, lots: ['alpha:L1'] });
    store.writeLot({ project: 'alpha', repo: dirs.alpha, lot: 'L1', title: 'Dans la vague', visible: false, small: true, status: 'running' } as never);
    mkdirSync(join(cadenceHome(), 'waves'), { recursive: true });
    writeFileSync(join(cadenceHome(), 'waves', `${process.ppid}.json`), JSON.stringify({ pid: process.ppid, wave: store.id, started: '2026-10-23T09:00:00Z', cwd: parent, repos: [dirs.alpha], cap: 2 }));
    expect((await tour(parent)).out).toContain(`${FREE}alpha:L1 Dans la vague (banc) · alpha:L2 Libre · beta:L1 Beta banc (banc)`);
  });

  it('R8 — la ligne est bornée à 3 lots par projet, avec « +K » ; le --json garde tous les lots', async () => {
    const { parent } = parentWith({
      alpha: ['A', 'B', 'C', 'D', 'E'].map((title) => ({ title })),
      beta: [{ title: 'Seul' }],
    });
    const line = (await tour(parent)).out.split('\n').find((l) => l.startsWith(FREE))!;
    expect(line).toBe(`${FREE}alpha:L1 A · alpha:L2 B · alpha:L3 C · alpha +2 · beta:L1 Seul`);
    const rows = JSON.parse((await tour(parent, '--json')).out);
    expect(rows.find((r: { project: string }) => r.project === 'alpha').free).toHaveLength(5);
  });

  it('R4 — aucun lot prêt libre : pas de ligne ; un lot « à décider » n\'est pas listé', async () => {
    const { parent } = parentWith({ alpha: [{ title: 'Banc en cours', uses: ['banc'], doing: true }, { title: 'Autre', uses: ['banc'] }, { title: 'Choix (à décider avec Sylvain)' }] });
    expect((await tour(parent)).out).not.toContain(FREE);
  });

  it('R5 — --json : chaque projet porte ses lots prêts libres (free), absent quand il n\'en a pas', async () => {
    const { parent } = parentWith({
      alpha: [{ title: 'Banc en cours', uses: ['banc'], doing: true }, { title: 'Autre banc', uses: ['banc'] }, { title: 'Libre' }],
      beta: [{ title: 'Beta banc', uses: ['banc'] }],
    });
    const rows = JSON.parse((await tour(parent, '--json')).out);
    expect(rows.find((r: { project: string }) => r.project === 'alpha').free).toEqual([{ id: 'L3', title: 'Libre' }]);
    expect(rows.find((r: { project: string }) => r.project === 'beta')).not.toHaveProperty('free');
  });

  it('R5 — --json : un lot libre qui porte uses: le dit', async () => {
    const { parent } = parentWith({ alpha: [{ title: 'A', uses: ['banc', 'passerelle'] }] });
    const rows = JSON.parse((await tour(parent, '--json')).out);
    expect(rows[0].free).toEqual([{ id: 'L1', title: 'A', uses: ['banc', 'passerelle'] }]);
  });

  it('R6 — sans vague en cours : la ligne s\'imprime quand même (L416 R2), et le --json donne les mêmes lots libres', async () => {
    const { parent } = parentWith({ alpha: [{ title: 'Un' }] });
    expect((await tour(parent)).out).toContain(`${FREE}alpha:L1 Un`);
    expect(JSON.parse((await tour(parent, '--json')).out)[0].free).toEqual([{ id: 'L1', title: 'Un' }]);
  });

  it('R6 — un plan sans uses: : la liste des prêts est celle de « prochain », rien de caché', async () => {
    const { parent } = parentWith({ alpha: [{ title: 'Un' }, { title: 'Deux' }, { title: 'Suite', after: ['L1'] }] });
    const line = (await tour(parent)).out.split('\n').find((l) => l.startsWith(FREE))!;
    expect(line).toBe(`${FREE}alpha:L1 Un · alpha:L2 Deux`);
  });
});

describe('L252 — un lot démarré hors du plan se reconnaît à son dépôt, pas au nom du projet (L853 : run vivant au lieu de vague)', () => {
  it('R3 — le run d\'un autre dossier, qui sert un projet de même nom dans un autre dépôt, ne retire pas le lot de même id', async () => {
    const { parent } = parentWith({ proj: [{ title: 'Premier' }, { title: 'Second' }] });
    const other = parentWith({ proj: [{ title: 'Autre dépôt' }] });
    writeRun(cadenceHome(), other.parent, 'run-1', { lot: 'L1' });
    const line = (await tour(parent)).out.split('\n').find((l) => l.startsWith(FREE))!;
    expect(line).toBe(`${FREE}proj:L1 Premier · proj:L2 Second`);
  });

  it('R3 — le run de ce dépôt retire son lot, d\'où qu\'on lance le tour', async () => {
    const { parent, dirs } = parentWith({ proj: [{ title: 'Dans le run' }, { title: 'Libre' }] });
    writeRun(cadenceHome(), parent, 'run-1', { lot: 'L1' });
    const line = (await tour(parent)).out.split('\n').find((l) => l.startsWith(FREE))!;
    expect(line).toBe(`${FREE}proj:L2 Libre`);
    const fromProject = (await tour(dirs.proj!)).out.split('\n').find((l) => l.startsWith(FREE));
    expect(fromProject ?? '').not.toContain('proj:L1');
  });
});

describe('L252 — lead tour lancé depuis un projet', () => {
  it('R1 — un lot doing d\'un projet voisin qui tient banc écarte les prêts qui l\'utilisent', async () => {
    const { dirs } = parentWith({ alpha: [{ title: 'Alpha banc', uses: ['banc'] }, { title: 'Alpha libre' }], beta: [{ title: 'Beta banc en cours', uses: ['banc'], doing: true }] });
    const t = await tour(dirs.alpha!, '--json');
    const rows = JSON.parse(t.out) as { project: string; free?: { id: string }[] }[];
    expect(rows[0]!.free?.map((l) => l.id)).toEqual(['L2']);
  });
});

describe('L252 — une ressource se partage à tous les niveaux du dossier qui la déclare (dossier/groupe/projet)', () => {
  const HOLDER: L[] = [{ title: 'Banc en cours', uses: ['banc'], doing: true }];
  const OTHER: L[] = [{ title: 'Tiré' }, { title: 'X banc', uses: ['banc'] }, { title: 'Libre' }];

  /** `holder` tient banc (lot doing), `other` est l'autre projet ; l'un est `x` (P/x), l'autre `grp/alpha` (P/grp/alpha) ; `yaml` : cadence.yaml de P. */
  function layout(holder: 'x' | 'grp/alpha', yaml = 'resources: [banc]\ndepth: 2\n') {
    const other = holder === 'x' ? 'grp/alpha' : 'x';
    const { parent, dirs } = parentWith({ [holder]: HOLDER, [other]: OTHER }, yaml);
    return { otherName: basename(other), at: { P: parent, 'P/grp': join(parent, 'grp'), 'P/grp/alpha': dirs['grp/alpha']!, 'P/x': dirs.x! } };
  }

  // tout point de lancement voit le même lot doing, tenu à l'autre niveau : la ressource est prise, seuls « Tiré » et « Libre » sont libres
  const FROM = [
    ['P', 'grp/alpha', ['--depth', '1']],
    ['P', 'grp/alpha', []],
    ['P/grp', 'x', []],
    ['P/grp/alpha', 'x', []],
    ['P/x', 'grp/alpha', []],
  ] as const;

  it.each(FROM)('lead tour depuis %s (lot doing de %s) : banc est pris, X banc n\'est pas libre', async (from, holder, flags) => {
    const l = layout(holder);
    const rows = JSON.parse((await tour(l.at[from], '--json', ...flags)).out) as { project: string; free?: { id: string }[] }[];
    expect(rows.find((r) => basename(r.project) === l.otherName)!.free?.map((f) => f.id)).toEqual(['L1', 'L3']);
  });

  it('sans depth: dans le cadence.yaml déclarant, un projet d\'un niveau plus bas n\'est pas vu : la ressource que son lot doing tient reste libre ici', async () => {
    const l = layout('grp/alpha', 'resources: [banc]\n');
    const rows = JSON.parse((await tour(l.at['P/x'], '--json')).out) as { free?: { id: string }[] }[];
    expect(rows[0]!.free?.map((f) => f.id)).toEqual(['L1', 'L2', 'L3']);
  });

  it('sans depth: dans le cadence.yaml déclarant, les projets voisins du même dossier se partagent la ressource', async () => {
    const { parent } = parentWith({ alpha: HOLDER, beta: OTHER }, 'resources: [banc]\n');
    const rows = JSON.parse((await tour(join(parent, 'beta'), '--json')).out) as { free?: { id: string }[] }[];
    expect(rows[0]!.free?.map((f) => f.id)).toEqual(['L1', 'L3']);
  });

  it('une depth: invalide dans le cadence.yaml déclarant ne casse pas le calcul : les voisins du même dossier se partagent la ressource', async () => {
    const { parent } = parentWith({ alpha: HOLDER, beta: OTHER }, 'resources: [banc]\ndepth: 0\n');
    const rows = JSON.parse((await tour(join(parent, 'beta'), '--json')).out) as { free?: { id: string }[] }[];
    expect(rows[0]!.free?.map((f) => f.id)).toEqual(['L1', 'L3']);
  });

  it('sans cadence.yaml qui déclare resources:, les projets voisins du même dossier (un niveau) se partagent encore la ressource, pas ceux d\'un niveau plus bas', async () => {
    const sibling = parentWith({ alpha: HOLDER, beta: OTHER }, 'depth: 2\n');
    const rows = JSON.parse((await tour(join(sibling.parent, 'beta'), '--json')).out) as { free?: { id: string }[] }[];
    expect(rows[0]!.free?.map((f) => f.id)).toEqual(['L1', 'L3']);
    const nested = layout('grp/alpha', 'depth: 2\n');
    const rowsNested = JSON.parse((await tour(nested.at['P/x'], '--json')).out) as { free?: { id: string }[] }[];
    expect(rowsNested[0]!.free?.map((f) => f.id)).toEqual(['L1', 'L2', 'L3']);
  });
});

// L1226 : la ligne proposait les lots d'un dépôt que `cadence suivant` saute, ses runs au plafond (`moteur.parDepot`, 2 sans la clé). Les runs ont
// la forme qu'écrit v2/src/run/run.ts (`writeRun`, partagé avec la bande et le registre).
describe('L1226 — un dépôt plein de runs n\'offre aucun lot à la ligne « tirables »', () => {
  const release = async (dir: string) => {
    const out: string[] = [];
    await run(['lead', 'release', 'nuit'], { cwd: dir, env: { RAF_TODAY: '2026-10-23' }, out: (l) => out.push(l), err: () => {}, now: () => new Date('2026-10-23T09:00:00') });
    return out.join('\n');
  };
  const ligne = (out: string) => out.split('\n').find((l) => l.startsWith(FREE));
  const PROJETS = { beta: [{ title: 'Beta libre' }], proj: [{ title: 'Un' }, { title: 'Deux' }, { title: 'Trois' }, { title: 'Quatre' }] };
  const PLEIN = 'proj : dépôt plein, 2 lots attendent (cadence run r1 (L1) vivant, cadence run r2 (L2) vivant (2 runs au plus par dépôt))';

  for (const [nom, lire] of [['lead tour', async (p: string) => (await tour(p)).out], ['lead release', release]] as const) {
    it(`R1 — ${nom} : deux runs vivants, les lots du dépôt sont écartés et le dépôt est dit plein ; un seul, ils restent`, async () => {
      const { parent } = parentWith(PROJETS);
      writeRun(cadenceHome(), parent, 'r1', { lot: 'L1' });
      expect(ligne(await lire(parent))).toBe(`${FREE}beta:L1 Beta libre · proj:L2 Deux · proj:L3 Trois · proj:L4 Quatre`);
      writeRun(cadenceHome(), parent, 'r2', { lot: 'L2' });
      expect(ligne(await lire(parent))).toBe(`${FREE}beta:L1 Beta libre · ${PLEIN}`);
    });

    it(`R2 — ${nom} : le plafond est celui de moteur.parDepot, et un run d'une autre machine compte`, async () => {
      const moteur = (n: number) => `moteur:\n  parDepot: ${n}\n  machines:\n    - id: dark\n      lancer: 'true'\n      etat: 'cat etat-dark.json'\n`;
      const { parent } = parentWith(PROJETS, moteur(3));
      writeRun(cadenceHome(), parent, 'r1', { lot: 'L1' });
      writeFileSync(join(parent, 'etat-dark.json'), JSON.stringify([{ id: '20261023-0849-ab12', projet: 'proj', lot: 'L2' }]));
      expect(ligne(await lire(parent))).not.toContain('dépôt plein');
      writeFileSync(join(parent, 'cadence.yaml'), moteur(2));
      const l = ligne(await lire(parent))!;
      expect(l).toContain('beta:L1 Beta libre · proj : dépôt plein, ');
      expect(l).toContain('sur dark');
      expect(l).not.toMatch(/proj:L\d/);
    });
  }

  it('R5 — lead release : une machine qui ne répond pas est dite illisible en 5 s, et les créneaux sont dits avant de la lire', async () => {
    const { parent } = parentWith(PROJETS, "moteur:\n  machines:\n    - id: dark\n      lancer: 'true'\n      etat: 'sleep 60'\n");
    const quand: [number, string][] = [];
    await run(['lead', 'release', 'nuit'], { cwd: parent, env: { RAF_TODAY: '2026-10-23' }, out: (l) => quand.push([Date.now(), l]), err: () => {}, now: () => new Date('2026-10-23T09:00:00') });
    const a = (debut: string) => quand.find(([, l]) => l.startsWith(debut));
    expect(a('⚠ machine dark')?.[1]).toBe('⚠ machine dark : état sans réponse en 5 s (spawnSync sh ETIMEDOUT) : ses runs ne sont comptés que d\'après son dernier relevé');
    expect(a(FREE)?.[1]).toContain('proj:L1 Un');
    expect(a('⚠ machine dark')![0] - a('vagues en cours')![0]).toBeGreaterThan(4000);
  }, 60_000);

  it('R7 — lead tour dit aussi la machine illisible, et rien quand elle répond', async () => {
    const moteur = (etat: string) => `moteur:\n  machines:\n    - { id: dark, lancer: 'true', etat: '${etat}' }\n`;
    const { parent } = parentWith(PROJETS, moteur('exit 3'));
    expect((await tour(parent)).out).toContain('⚠ machine dark : état en échec (code 3) : ses runs ne sont comptés que d\'après son dernier relevé');
    writeFileSync(join(parent, 'cadence.yaml'), moteur('echo []'));
    expect((await tour(parent)).out).not.toContain('⚠ machine dark');
  });

  it('R6 — lead release ne lit aucune machine quand aucun lot n\'est libre', async () => {
    const { parent } = parentWith({ proj: [{ title: 'Un', doing: true }] }, "moteur:\n  machines:\n    - id: dark\n      lancer: 'true'\n      etat: 'touch lue; echo []'\n");
    await release(parent);
    expect(existsSync(join(parent, 'lue'))).toBe(false);
  });

  it('R3 — une porte qui tient le dépôt ne cache pas ses deux runs', async () => {
    const { parent, dirs } = parentWith(PROJETS);
    const tenu = join(dirs.proj!, '.git', 'cadence', 'tenu');
    mkdirSync(tenu, { recursive: true });
    writeFileSync(join(tenu, `porte-${process.pid}.json`), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? undefined, kind: 'porte', label: 'cadence verify --gate abc1234', branch: 'main', since: '2026-10-23T08:30:00.000Z' }));
    writeRun(cadenceHome(), parent, 'r1', { lot: 'L1' });
    writeRun(cadenceHome(), parent, 'r2', { lot: 'L2' });
    expect(ligne((await tour(parent)).out)).toBe(`${FREE}beta:L1 Beta libre · ${PLEIN}`);
  });

  it('R4 — les créneaux pleins n\'effacent pas la marque, et --json garde `free` tel quel', async () => {
    const { parent } = parentWith(PROJETS);
    writeRun(cadenceHome(), parent, 'r1', { lot: 'L1' });
    writeRun(cadenceHome(), parent, 'r2', { lot: 'L2' });
    writeRun(cadenceHome(), parent, 'r3', { lot: 'L1', repo: join(parent, 'beta') });
    expect(ligne((await tour(parent)).out)).toBe(`${FREE}${PLEIN}`);
    expect(JSON.parse((await tour(parent, '--json')).out).find((r: { project: string }) => r.project === 'proj').free).toHaveLength(2);
  });
});
