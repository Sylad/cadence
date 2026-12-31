import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { ecrireEtat, lireEtat, lireJournal } from '../src/lead/moteur-etat.js';
import { Plan } from '../src/plan/plan.js';
import { tempDir } from './helpers.js';

// L1168 : une machine injoignable (ssh rend 255) est mise en pause, les lots n'y perdent rien. Le texte d'erreur est celui du vrai client
// OpenSSH, joué par `VRAI_SSH` vers un port fermé de cette machine (127.0.0.1:1) : code 255 et « Connection refused ».

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});

const T0 = new Date('2026-12-12T10:00:00Z');
const plus = (min: number): Date => new Date(T0.getTime() + min * 60_000);
const VRAI_SSH = 'ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=5 -p 1 127.0.0.1 true';
const REFUSE = 'ssh: connect to host 127.0.0.1 port 1: Connection refused';

async function cad(dir: string, now: Date, ...argv: string[]) {
  const out: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-12', HOME: home, CADENCE_HOME: home }, out: (l) => out.push(l), err: (l) => out.push(l), now: () => now });
  return { code, out: out.join('\n') };
}

/** Le dossier du lead : `machines` (places, 1 par défaut), et par projet ses lots. `lancer` note le lancement, puis joue `<p>/suite-<machine>.sh`. */
async function lead(machines: { id: string; places?: number }[], projets: Record<string, string[]>): Promise<string> {
  const p = tempDir();
  for (const m of machines) {
    writeFileSync(join(p, `etat-${m.id}.json`), '[]');
    suite(p, m.id, VRAI_SSH);
  }
  writeFileSync(join(p, 'cadence.yaml'), ['moteur:', '  parDepot: 9', '  machines:', ...machines.flatMap((m) => [
    `    - id: ${m.id}`, `      places: ${m.places ?? 1}`, `      lancer: 'echo {machine} {projet}:{lot} >> ${p}/lances.log; sh ${p}/suite-{machine}.sh'`,
    `      etat: 'cat etat-${m.id}.json'`]), ''].join('\n'));
  for (const [nom, lots] of Object.entries(projets)) {
    const dir = join(p, nom);
    mkdirSync(dir, { recursive: true });
    await cad(dir, T0, 'init', '--project', nom, '--no-hook');
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
    const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
    for (const t of lots) plan.add(t, '2026-12-12', { estimate: 1 });
    plan.save();
  }
  return p;
}
function suite(p: string, machine: string, cmd: string): void {
  writeFileSync(join(p, `suite-${machine}.sh`), `${cmd}\n`);
}
const lances = (p: string): string[] => (existsSync(join(p, 'lances.log')) ? readFileSync(join(p, 'lances.log'), 'utf8').trim().split('\n') : []);
const passe = (p: string, min: number) => cad(p, plus(min), 'moteur', 'passe');
const types = (): string[] => lireJournal(home).map((e) => e.type);

describe('L1168 — une machine injoignable est en pause, ses lots restent dans la file', () => {
  it('mesure du lot : 3 places en 255 pendant 3 périodes de grâce → 1 essai par période, 0 lot écarté, 0 refus', async () => {
    const p = await lead([{ id: 'dark', places: 3 }], { alpha: ['A1', 'A2'], beta: ['B1'], gamma: ['C1'] });
    // un passage par minute pendant trois périodes (grâce : 3 min)
    const parPeriode: number[] = [];
    for (let periode = 0; periode < 3; periode++) {
      const avant = lances(p).length;
      for (let min = 0; min < 3; min++) expect((await passe(p, periode * 3 + min)).out).not.toContain('lot sauté');
      parPeriode.push(lances(p).length - avant);
    }
    expect(parPeriode).toEqual([1, 1, 1]);
    expect(lireEtat(home).refus).toEqual({});
    expect(lireEtat(home).questions).toEqual([]);
    expect((await cad(p, plus(9), 'moteur', 'bilan', '--json')).out).toContain('"refus": 0');
    // ssh revient : le passage suivant lance les trois places, le premier lot compris
    suite(p, 'dark', 'true');
    const r = await passe(p, 9);
    expect(r.out).toContain('machine dark : ssh répond, pause levée après 9 min');
    expect(lances(p).slice(3)).toEqual(['dark alpha:L1', 'dark beta:L1', 'dark gamma:L1']);
    expect(lireEtat(home).pauses).toEqual({});
  });

  it('le message dit la cause mesurée, la pause et l\'essai suivant ; la pause est un trou signalé une fois, le lead n\'a qu\'un « douteux »', async () => {
    const p = await lead([{ id: 'dark', places: 3 }], { alpha: ['A1'] });
    const r = await passe(p, 0);
    expect(r.out).toContain(`douteux alpha:L1 sur dark : code 255 : ${REFUSE} (connexion ssh coupée : le run a peut-être démarré, vérifier sur dark) — dark en pause, prochain essai dans 3 min ; aucun refus compté au lot`);
    const cause = `machine en pause : ssh coupé depuis 10:00 UTC (code 255 : ${REFUSE}), un lancement d'essai toutes les 3 min`;
    expect(r.out).toContain(`machine dark : 1/3 places prises, dont 1 par un lancement en échec qui a pu démarrer — 2 libre, trou : ${cause}`);
    expect((await passe(p, 1)).out).toContain(`machine dark : 1/3 places prises — libre, ${cause}`);
    let signaux = 0;
    for (let min = 2; min <= 15; min++) signaux += (await passe(p, min)).out.split('⚠ trou de').length - 1;
    expect(signaux).toBe(1);
    expect(types().filter((t) => t === 'douteux')).toHaveLength(1);
    expect(types()).not.toContain('refus');
    const tour = (await cad(p, plus(15), 'lead', 'tour')).out;
    expect(tour).toContain(`moteur : trou ouvert sur dark depuis 10:00 UTC (15 min) : ${cause}`);
  });

  it('une seule place, tenue par le lancement coupé : le trou reste ouvert et signalé ; à l\'heure fermée ou si un vrai run la prend, non', async () => {
    const p = await lead([{ id: 'dark' }], { alpha: ['A1'], beta: ['B1'] });
    for (let min = 0; min <= 10; min++) await passe(p, min);
    expect(lances(p)).toEqual(Array(4).fill('dark alpha:L1'));
    expect(types().filter((t) => t === 'signal')).toHaveLength(1);
    writeFileSync(join(p, 'etat-dark.json'), JSON.stringify([{ id: 'r1', projet: 'beta', lot: 'L1' }]));
    await passe(p, 11);
    expect(lireEtat(home).trous).toEqual({});
  });

  it('l\'essai refusé par la machine (code 3) la prouve joignable : pause levée, refus compté, le lot suivant part dans le même passage', async () => {
    const p = await lead([{ id: 'dark' }], { alpha: ['A1'], beta: ['B1'] });
    await passe(p, 0);
    suite(p, 'dark', 'tail -1 ' + p + '/lances.log | grep -q beta || exit 3');
    const r = await passe(p, 3);
    expect(r.out).toContain('pause levée');
    expect(r.out).toContain('refusé alpha:L1 sur dark (1/2) : code 3 — lot suivant');
    expect(lances(p)).toEqual(['dark alpha:L1', 'dark alpha:L1', 'dark beta:L1']);
    expect(lireEtat(home).refus).toEqual({ 'alpha:L1': 1 });
  });

  it('le run coupé avait démarré : vu sur la machine, la pause est levée tout de suite, et les vrais refus du lot restent comptés', async () => {
    const p = await lead([{ id: 'dark', places: 2 }], { alpha: ['A1'], beta: ['B1'] });
    ecrireEtat(home, { ...lireEtat(home), refus: { 'alpha:L1': 1 } });
    await passe(p, 0);
    expect(lireEtat(home).refus).toEqual({ 'alpha:L1': 1 });
    writeFileSync(join(p, 'etat-dark.json'), JSON.stringify([{ id: 'r1', projet: 'alpha', lot: 'L1' }]));
    suite(p, 'dark', 'true');
    const r = await passe(p, 1);
    expect(r.out).toContain('démarré alpha:L1 sur dark (run r1)');
    expect(lances(p)).toEqual(['dark alpha:L1', 'dark beta:L1']);
    expect(lireEtat(home).refus).toEqual({ 'alpha:L1': 1 });
    expect(types()).toEqual(['douteux', 'ouverture', 'pause', 'lance', 'lance', 'trou']);
  });

  it('la pause est celle d\'une machine : l\'autre prend les lots ; un délai dépassé reste compté au lot et ne lève pas la pause', async () => {
    const p = await lead([{ id: 'dark' }, { id: 'mini' }], { alpha: ['A1'], beta: ['B1'] });
    suite(p, 'mini', 'true');
    await passe(p, 0);
    expect(lances(p)).toEqual(['dark alpha:L1', 'mini beta:L1']);
    expect(Object.keys(lireEtat(home).pauses!)).toEqual(['dark']);
    rmSync(join(home, 'moteur'), { recursive: true });
    const q = await lead([{ id: 'dark' }], { alpha: ['A1'] });
    writeFileSync(join(q, 'cadence.yaml'), readFileSync(join(q, 'cadence.yaml'), 'utf8').replace('places: 1', 'places: 1\n      delai: 1'));
    await passe(q, 0);
    suite(q, 'dark', 'sleep 5');
    await passe(q, 3);
    expect(lireEtat(home).refus).toEqual({ 'alpha:L1': 1 });
    expect(Object.keys(lireEtat(home).pauses!)).toEqual(['dark']);
  }, 20_000);

  it('la machine coupée est déclarée avant une machine libre : le lot de tête part sur l\'autre, l\'essai ne le lui reprend pas', async () => {
    const p = await lead([{ id: 'dark' }, { id: 'mini', places: 5 }], { alpha: ['A1'], beta: ['B1'] });
    suite(p, 'mini', 'true');
    await passe(p, 0);
    expect(lances(p)).toEqual(['dark alpha:L1', 'mini beta:L1']);
    writeFileSync(join(p, 'etat-mini.json'), JSON.stringify([{ id: 'b', projet: 'beta', lot: 'L1' }]));
    for (let min = 1; min <= 6; min++) await passe(p, min);
    expect(lances(p)).toEqual(['dark alpha:L1', 'mini beta:L1', 'mini alpha:L1']);
  });
});
