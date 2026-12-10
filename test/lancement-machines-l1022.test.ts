import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { Plan } from '../src/plan/plan.js';
import { disponibilite, jugerSondes } from '../src/lead/lancement.js';
import { reap } from './creneaux-libres-commun-l598.js';
import { tempDir } from './helpers.js';

// L1022 (D-58, D-59) : la disponibilité des machines (charge, température, mémoire) décide chaque lancement ; le plafond reste un garde-fou.
// Les machines et la source des sondes viennent de la clé `lancement:` du cadence.yaml du dossier du lead : rien de propre à un dossier dans le code.

let home: string;
beforeEach(() => {
  home = tempDir();
  process.env.CADENCE_HOME = home;
});
afterEach(reap);

const T0 = new Date('2026-12-02T17:30:00Z');

async function cad(dir: string, env: Record<string, string>, ...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(argv, { cwd: dir, env: { RAF_TODAY: '2026-12-02', HOME: home, CADENCE_MAX_SESSIONS: '3', ...env }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => T0 });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Un système tel que le rend une sonde (forme de blue-fleet /api/overview). */
const sys = (os: string, o: { up?: boolean; cpu?: number; memGo?: number; temp?: number } = {}) => ({
  os,
  up: o.up ?? true,
  ...(o.cpu === undefined ? {} : { cpuPercent: o.cpu }),
  ...(o.memGo === undefined ? {} : { memory: { totalBytes: 64e9, availableBytes: o.memGo * 1e9 } }),
  temperatures: o.temp === undefined ? null : { status: 'ok', cpuCelsius: o.temp },
});
const machine = (id: string, ...systems: ReturnType<typeof sys>[]) => ({ id, systems });

const SEUILS = { temperature: 85, processeur: 75, memoireLibreGo: 8, chargeParCoeur: 1.5 };
const cfg = (o: { machines?: { id: string; seuils?: Partial<typeof SEUILS> }[] | null; systemes?: string[] } = {}) => ({
  machines: o.machines === undefined || o.machines === null ? null : o.machines.map((m) => ({ id: m.id, seuils: { ...SEUILS, ...m.seuils } })),
  systemes: o.systemes ?? ['linux', 'wsl'],
  seuils: SEUILS,
});

describe('L1022 — jugement des sondes', () => {
  it('R1 — la machine la moins chargée sous tous ses seuils est retenue ; une machine hors de la liste déclarée est ignorée', () => {
    const json = { machines: [machine('a', sys('linux', { cpu: 40, memGo: 22 })), machine('b', sys('wsl', { cpu: 29, memGo: 17 })), machine('nas', sys('dsm', { cpu: 1, memGo: 27 }))] };
    const r = jugerSondes(json, cfg({ machines: [{ id: 'a' }, { id: 'b' }] }));
    expect(r.choix).toBe('b');
    expect(r.machines.map((m) => m.id)).toEqual(['a', 'b']);
    // sans liste déclarée : toutes les machines de la sortie (nas n'a pas de système linux/wsl : écartée)
    const toutes = jugerSondes(json, cfg());
    expect(toutes.machines.map((m) => m.id)).toEqual(['a', 'b', 'nas']);
    expect(toutes.machines[2]!.raisons).toEqual(['aucun système linux ni wsl dans les sondes']);
    expect(toutes.choix).toBe('b');
  });

  it('R2 — température : écartée à 85 °C, gardée à 84,9 ; la plus haute des systèmes (Windows compris) compte', () => {
    const at = (t: number) => jugerSondes({ machines: [machine('a', sys('windows', { cpu: 10, temp: t }), sys('wsl', { cpu: 10, memGo: 50 }))] }, cfg());
    expect(at(85).choix).toBeNull();
    expect(at(85).machines[0]!.raisons).toEqual(['CPU 85 °C ≥ 85']);
    expect(at(84.9).choix).toBe('a');
  });

  it('R3 — processeur : écartée à 75 %, gardée à 74,9 ; le plus haut des systèmes joignables', () => {
    const at = (c: number) => jugerSondes({ machines: [machine('a', sys('windows', { cpu: c }), sys('wsl', { cpu: 5, memGo: 50 }))] }, cfg());
    expect(at(75).choix).toBeNull();
    expect(at(75).machines[0]!.raisons).toEqual(['processeur 75 % ≥ 75']);
    expect(at(74.9).choix).toBe('a');
    // un système injoignable (autre que celui des runs) ne compte pas dans le processeur
    const horsLigne = jugerSondes({ machines: [machine('a', sys('windows', { up: false, cpu: 99 }), sys('wsl', { cpu: 5, memGo: 50 }))] }, cfg());
    expect(horsLigne.choix).toBe('a');
  });

  it('R4 — mémoire : celle du système des runs ; écartée sous 8 Go, gardée à 8', () => {
    const at = (go: number) => jugerSondes({ machines: [machine('a', sys('windows', { cpu: 5, memGo: 100 }), sys('wsl', { cpu: 5, memGo: go }))] }, cfg());
    expect(at(7.9).choix).toBeNull();
    expect(at(7.9).machines[0]!.raisons).toEqual(['8 Go libres < 8']);
    expect(at(8).choix).toBe('a');
  });

  it('R5 — mesure absente, système des runs injoignable, machine absente : écartée, jamais retenue à l\'aveugle', () => {
    const r = jugerSondes(
      { machines: [machine('sans-cpu', sys('linux', { memGo: 50 })), machine('sans-mem', sys('linux', { cpu: 5 })), machine('bas', sys('wsl', { up: false, cpu: 1, memGo: 50 }))] },
      cfg({ machines: [{ id: 'sans-cpu' }, { id: 'sans-mem' }, { id: 'bas' }, { id: 'fantome' }] }),
    );
    expect(r.choix).toBeNull();
    expect(r.machines.map((m) => m.raisons)).toEqual([['processeur non mesuré'], ['mémoire libre non mesurée'], ['système wsl injoignable'], ['absente des sondes']]);
  });

  it('R4b — seuil mémoire par défaut : 8 Go (clé lancement: sans seuils), écartée à 7,9, gardée à 8', () => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), 'lancement:\n  sondes: cat sondes.json\n');
    const at = (go: number) => {
      writeFileSync(join(p, 'sondes.json'), JSON.stringify({ machines: [machine('a', sys('linux', { cpu: 5, memGo: go }))] }));
      return disponibilite(p, {});
    };
    expect(at(7.9)?.choix).toBeNull();
    expect(at(7.9)?.machines[0]!.raisons).toEqual(['8 Go libres < 8']);
    expect(at(8)?.choix).toBe('a');
  });

  it('R4c — mémoire lue dans l\'ordre de systemes, pas dans l\'ordre de la sonde', () => {
    const json = { machines: [machine('a', sys('linux', { cpu: 5, memGo: 2 }), sys('wsl', { cpu: 5, memGo: 50 }))] };
    expect(jugerSondes(json, cfg({ systemes: ['wsl', 'linux'] })).choix).toBe('a');
    expect(jugerSondes(json, cfg({ systemes: ['linux', 'wsl'] })).choix).toBeNull();
    // le second nom de systemes sert quand le premier est absent
    const seul = { machines: [machine('a', sys('linux', { cpu: 5, memGo: 50 }))] };
    expect(jugerSondes(seul, cfg({ systemes: ['wsl', 'linux'] })).choix).toBe('a');
  });

  it('R6 — seuils par machine, systèmes des runs réglables, machine sans systems (sonde simple), égalité : l\'ordre déclaré', () => {
    const json = { machines: [machine('a', sys('linux', { cpu: 50, memGo: 50 })), machine('b', sys('linux', { cpu: 60, memGo: 50 }))] };
    expect(jugerSondes(json, cfg({ machines: [{ id: 'a', seuils: { processeur: 40 } }, { id: 'b' }] })).choix).toBe('b');
    expect(jugerSondes(json, cfg({ machines: [{ id: 'a' }, { id: 'b' }] })).choix).toBe('a');
    const mac = { machines: [machine('m', sys('darwin', { cpu: 5, memGo: 50 }))] };
    expect(jugerSondes(mac, cfg()).choix).toBeNull();
    expect(jugerSondes(mac, cfg({ systemes: ['darwin'] })).choix).toBe('m');
    const plate = { machines: [{ id: 'p', cpuPercent: 12, memory: { availableBytes: 30e9 } }] };
    expect(jugerSondes(plate, cfg()).choix).toBe('p');
    const egal = { machines: [machine('x', sys('linux', { cpu: 10, memGo: 50 })), machine('y', sys('linux', { cpu: 10, memGo: 50 }))] };
    expect(jugerSondes(egal, cfg({ machines: [{ id: 'y' }, { id: 'x' }] })).choix).toBe('y');
  });
});

/** Un dossier de lead : son cadence.yaml (`yaml`), le fichier des sondes `sondes.json`, et un projet `proj` avec un lot prêt. */
async function lead(yaml: string, sondes?: unknown): Promise<string> {
  const p = tempDir();
  writeFileSync(join(p, 'cadence.yaml'), yaml);
  if (sondes !== undefined) writeFileSync(join(p, 'sondes.json'), JSON.stringify(sondes));
  const dir = join(p, 'proj');
  mkdirSync(dir, { recursive: true });
  await cad(dir, {}, 'init', '--project', 'proj', '--no-hook');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  const plan = Plan.load(join(dir, '.cadence/raf.yaml'));
  plan.add('Lot prêt', '2026-12-02', { estimate: 1 });
  plan.save();
  return p;
}

const FLOTTE = { machines: [machine('grosse', sys('windows', { cpu: 77, temp: 90 }), sys('wsl', { cpu: 77, memGo: 98 })), machine('petite', sys('wsl', { cpu: 29, memGo: 17 })), machine('moyenne', sys('linux', { cpu: 40, memGo: 22 }))] };
const CLE = 'lancement:\n  sondes: cat sondes.json\n  machines: [grosse, petite, moyenne]\n';

describe('L1022 — cadence suivant nomme la machine', () => {
  it('R7 — avec lancement: le lot rendu porte la machine retenue, et une ligne par machine dit pourquoi', async () => {
    const p = await lead(CLE, FLOTTE);
    const r = await cad(p, {}, 'suivant');
    expect(r.code).toBe(0);
    expect(r.out.split('\n')[0]).toMatch(/^proj:L1 · Lot prêt · neuf · créneaux libres 3 sur 3 · sur petite$/);
    expect(r.out).toContain('  machine grosse : processeur 77 % · 98 Go libres · 90 °C · charge ? — écartée : CPU 90 °C ≥ 85, processeur 77 % ≥ 75');
    expect(r.out).toContain('  machine petite : processeur 29 % · 17 Go libres · temp. ? · charge ? — retenue');
    expect(r.out).toContain('  machine moyenne : processeur 40 % · 22 Go libres · temp. ? · charge ? — possible');
    const j = JSON.parse((await cad(p, {}, 'suivant', '--json')).out);
    expect(j.next.machine).toBe('petite');
    expect(j.machine.choix).toBe('petite');
  });

  it('R8 — toutes au-dessus de leurs seuils : rien, attendre (code 1), le lot qui attend est nommé', async () => {
    const p = await lead('lancement:\n  sondes: cat sondes.json\n  seuils: { processeur: 20 }\n', FLOTTE);
    const r = await cad(p, {}, 'suivant');
    expect(r.code).toBe(1);
    expect(r.out.split('\n')[0]).toBe('rien : attendre, aucune machine sous les seuils (proj:L1 attend) · créneaux libres 3 sur 3');
    expect(r.out).toContain('  machine petite : processeur 29 % · 17 Go libres · temp. ? · charge ? — écartée : processeur 29 % ≥ 20');
  });

  it('R9 — sondes en échec, sortie illisible, clé mal formée : disponibilité inconnue, rien n\'est lancé', async () => {
    const echec = await cad(await lead('lancement:\n  sondes: "echo injoignable >&2; exit 7"\n'), {}, 'suivant');
    expect(echec.code).toBe(1);
    expect(echec.out).toContain('rien : attendre, disponibilité des machines inconnue : sondes en échec (code 7) : injoignable (proj:L1 attend)');
    const illisible = await cad(await lead('lancement:\n  sondes: echo bonjour\n'), {}, 'suivant');
    expect(illisible.code).toBe(1);
    expect(illisible.out).toContain('sortie des sondes illisible');
    const mal = await cad(await lead('lancement:\n  sondes: cat sondes.json\n  seuils: { chaleur: 80 }\n', FLOTTE), {}, 'suivant');
    expect(mal.code).toBe(1);
    expect(mal.out).toContain('disponibilité des machines inconnue : lancement.seuils.chaleur inconnue (attendu : temperature, processeur, memoireLibreGo, chargeParCoeur, runs)');
  });

  it('R10 — sans clé lancement: rien ne change (aucune machine, aucune ligne) ; la clé se lit aussi dans un parent', async () => {
    const p = await lead('priority: [proj]\n', FLOTTE);
    const r = await cad(p, {}, 'suivant');
    expect(r.code).toBe(0);
    expect(r.out).toBe('proj:L1 · Lot prêt · neuf · créneaux libres 3 sur 3');
    expect(JSON.parse((await cad(p, {}, 'suivant', '--json')).out).machine).toBeUndefined();
    // un dossier au-dessus déclare la clé : elle vaut pour le dossier du lead
    const haut = tempDir();
    writeFileSync(join(haut, 'cadence.yaml'), CLE);
    writeFileSync(join(haut, 'sondes.json'), JSON.stringify(FLOTTE));
    const bas = join(haut, 'lead');
    mkdirSync(bas);
    expect(disponibilite(bas, {})?.choix).toBe('petite');
  });

  it('R10b — un cadence.yaml illisible sans clé lancement: est passé ; illisible avec la clé : inconnue, attendre', () => {
    const haut = tempDir();
    writeFileSync(join(haut, 'cadence.yaml'), CLE);
    writeFileSync(join(haut, 'sondes.json'), JSON.stringify(FLOTTE));
    const bas = join(haut, 'lead');
    mkdirSync(bas);
    writeFileSync(join(bas, 'cadence.yaml'), 'priority: [proj\n');
    expect(disponibilite(bas, {})?.choix).toBe('petite');
    // seul et illisible sans la clé : aucune clé, rien ne change
    const seul = tempDir();
    writeFileSync(join(seul, 'cadence.yaml'), 'priority: [proj\n');
    expect(disponibilite(seul, {})).toBeNull();
    // illisible et la clé y est écrite : on ne sait pas, on attend
    writeFileSync(join(bas, 'cadence.yaml'), 'priority: [proj\nlancement:\n  sondes: cat sondes.json\n');
    const d = disponibilite(bas, {});
    expect(d?.choix).toBeNull();
    expect(d?.file).toBe(join(bas, 'cadence.yaml'));
    expect(d?.erreur).toMatch(/illisible/);
  });

  it('R11 — plafond plein : rien, et les sondes ne sont pas lues (le plafond reste le garde-fou, avant elles)', async () => {
    const p = await lead('lancement:\n  sondes: "touch lue; cat sondes.json"\n', FLOTTE);
    const r = await cad(p, { CADENCE_MAX_SESSIONS: '1' }, 'lead', 'hold', 'revue');
    expect(r.code).toBe(0);
    const s = await cad(p, { CADENCE_MAX_SESSIONS: '1' }, 'suivant');
    expect(s.out).toContain('rien : créneaux pleins');
    expect(existsSync(join(p, 'lue'))).toBe(false);
    // créneau libre : elles le sont
    await cad(p, { CADENCE_MAX_SESSIONS: '2' }, 'suivant');
    expect(existsSync(join(p, 'lue'))).toBe(true);
  });

  it('R12 — lead tour : la ligne « prochain dans l\'ordre » nomme la machine', async () => {
    const p = await lead(CLE, FLOTTE);
    const out = (await cad(p, {}, 'lead', 'tour')).out;
    expect(out).toContain("prochain dans l'ordre : proj:L1 Lot prêt · sur petite");
  });
});

describe('L1022 — la clé lancement: lue', () => {
  const dispo = (yaml: string) => {
    const p = tempDir();
    writeFileSync(join(p, 'cadence.yaml'), yaml);
    writeFileSync(join(p, 'sondes.json'), JSON.stringify(FLOTTE));
    return disponibilite(p, {});
  };

  it('R16 — seuils par machine posés sur ceux de lancement.seuils ; systemes réglable', () => {
    expect(dispo(`${CLE}`)?.choix).toBe('petite');
    expect(dispo('lancement:\n  sondes: cat sondes.json\n  machines: [{ id: petite, seuils: { processeur: 20 } }, moyenne]\n')?.choix).toBe('moyenne');
    // les seuils généraux valent pour la machine qui n'en donne qu'une partie
    const d = dispo('lancement:\n  sondes: cat sondes.json\n  seuils: { memoireLibreGo: 20 }\n  machines: [{ id: petite, seuils: { processeur: 90 } }, moyenne]\n');
    expect(d?.machines.map((m) => m.raisons)).toEqual([['17 Go libres < 20'], []]);
    expect(dispo('lancement:\n  sondes: cat sondes.json\n  systemes: [linux]\n  machines: [petite, moyenne]\n')?.choix).toBe('moyenne');
  });

  it('R17 — clé mal formée : refusée en la nommant, aucun choix', () => {
    const refus = (yaml: string) => dispo(yaml)?.erreur;
    expect(refus('lancement: oui\n')).toBe('lancement doit être une table (sondes, machines, systemes, seuils)');
    expect(refus('lancement:\n  sondes: cat sondes.json\n  hote: x\n')).toBe('lancement.hote inconnue (attendu : sondes, machines, systemes, seuils)');
    expect(refus('lancement:\n  sondes: ""\n')).toMatch(/^lancement\.sondes doit être la commande/);
    expect(refus('lancement:\n  sondes: cat sondes.json\n  machines: []\n')).toMatch(/^lancement\.machines doit être une liste non vide/);
    expect(refus('lancement:\n  sondes: cat sondes.json\n  machines: [{ id: a, poids: 2 }]\n')).toMatch(/^lancement\.machines\[0\] doit être un id ou \{ id, seuils, porte, coeurs, charge \}/);
    expect(refus('lancement:\n  sondes: cat sondes.json\n  machines: [{ id: a, seuils: { processeur: -1 } }]\n')).toBe('lancement.machines[0].seuils.processeur doit être un nombre ≥ 0, pas -1');
    expect(refus('lancement:\n  sondes: cat sondes.json\n  seuils: 80\n')).toMatch(/^lancement\.seuils doit être une table/);
    expect(refus('lancement:\n  sondes: cat sondes.json\n  systemes: []\n')).toMatch(/^lancement\.systemes doit être une liste non vide/);
    expect(refus('lancement: [\n')).toMatch(/illisible/);
    expect(dispo(CLE)?.erreur).toBeUndefined();
  });
});

describe('L1022 — lead release nomme la machine du créneau rendu', () => {
  it('R13 — créneau libre et une machine sous les seuils : « lancer sur : <machine> » puis le ⚠ du créneau vide', async () => {
    const p = await lead(CLE, FLOTTE);
    await cad(p, {}, 'lead', 'hold', 'revue');
    const out = (await cad(p, {}, 'lead', 'release', 'revue')).out;
    expect(out).toContain('lancer sur : petite');
    expect(out).toContain('  machine grosse : processeur 77 % · 98 Go libres · 90 °C · charge ? — écartée');
    expect(out).toContain('⚠ 3 créneaux libres sur 3');
  });

  it('R14 — aucune machine sous les seuils : « attendre », et pas de ⚠ qui presse de lancer', async () => {
    const p = await lead('lancement:\n  sondes: cat sondes.json\n  seuils: { memoireLibreGo: 200 }\n', FLOTTE);
    await cad(p, {}, 'lead', 'hold', 'revue');
    const out = (await cad(p, {}, 'lead', 'release', 'revue')).out;
    expect(out).toContain('attendre : aucune machine sous les seuils');
    expect(out).toContain('  machine petite : processeur 29 % · 17 Go libres · temp. ? · charge ? — écartée : 17 Go libres < 200');
    expect(out).not.toContain('⚠');
    expect(out).not.toContain('lancer sur');
  });

  it('R15 — sans clé lancement: le release est celui d\'avant (ni machine ni attente)', async () => {
    const p = await lead('priority: [proj]\n', FLOTTE);
    await cad(p, {}, 'lead', 'hold', 'revue');
    const out = (await cad(p, {}, 'lead', 'release', 'revue')).out;
    expect(out).not.toMatch(/lancer sur|attendre|machine/);
    expect(out).toContain('⚠ 3 créneaux libres sur 3');
  });
});
