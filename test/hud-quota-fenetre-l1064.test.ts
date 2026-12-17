import { describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUOTA_FILE, tourQuotaLine } from '../src/lead/quota-tour.js';
import { tempDir } from './helpers.js';

// L1064 : la bande cadence-hud écrit la fenêtre du quota (`window: seven_day`) dans hud-quota.json ; les lecteurs la lisent au lieu de la
// deviner d'après l'écart à la remise. Plusieurs sessions écrivent le même fichier : un relevé en retard ne remplace pas un plus récent.

// Le mod est hors du typecheck de cadence (tsconfig.json) : ses modules sont chargés à l'exécution, par une URL que tsc ne suit pas.
const { QUOTA_WRITER } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as { QUOTA_WRITER: string };
// L1223 : la publication des fichiers de la bande est sortie de register.tsx dans rafraichir.ts (publishFigures)
const REGISTER = readFileSync(new URL('../plugins/cadence-hud/hooks/rafraichir.ts', import.meta.url), 'utf8');

const NOW = Date.parse('2026-11-11T16:00:00Z');
const RESET = '2026-11-13T08:00:00Z';
const reading = (o: Record<string, unknown> = {}) => ({ window: 'seven_day', percent: 40, resetsAt: RESET, at: NOW, ...o });

function write(home: string, body: unknown): void {
  const r = spawnSync('python3', ['-I', '-c', QUOTA_WRITER, JSON.stringify(body)], { encoding: 'utf8', env: { ...process.env, CADENCE_HOME: home } });
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
}
const read = (home: string): Record<string, unknown> => JSON.parse(readFileSync(join(home, QUOTA_FILE), 'utf8')) as Record<string, unknown>;

describe('L1064 — la bande écrit la fenêtre du quota', () => {
  it('le relevé publié par la bande porte window: seven_day', () => {
    expect(REGISTER).toMatch(/JSON\.stringify\(\{ window: 'seven_day', percent: week\.percentUsed, resetsAt: week\.resetsAt, at \}\)/);
    expect(REGISTER).toMatch(/limits\.find\(l => l\.kind === 'seven_day'\)/);
  });

  it('l\'écrivain écrit le relevé tel quel, fenêtre comprise, sans fichier temporaire laissé', () => {
    const home = tempDir();
    write(home, reading());
    expect(read(home)).toEqual(reading());
    expect(readdirSync(home).filter((f) => f.startsWith(QUOTA_FILE))).toEqual([QUOTA_FILE]);
  });

  it('un relevé plus récent de la même fenêtre remplace l\'ancien (pourcentage qui monte, ou égal avec un instant plus neuf)', () => {
    const home = tempDir();
    write(home, reading({ percent: 40 }));
    write(home, reading({ percent: 41, at: NOW + 5_000 }));
    expect(read(home)).toMatchObject({ percent: 41, at: NOW + 5_000 });
    write(home, reading({ percent: 41, at: NOW + 10_000 }));
    expect(read(home)).toMatchObject({ percent: 41, at: NOW + 10_000 });
  });

  it('séquence concurrente : le relevé en retard d\'une autre session (même remise, pourcentage plus bas) n\'écrase pas le plus récent', () => {
    const home = tempDir();
    write(home, reading({ percent: 52, at: NOW }));
    write(home, reading({ percent: 47, at: NOW + 5_000 })); // session restée sur une vieille valeur de la status line
    expect(read(home)).toMatchObject({ percent: 52, at: NOW });
  });

  it('la même remise écrite autrement (fuseau, millisecondes) reste la même fenêtre : pas de régression du pourcentage', () => {
    const home = tempDir();
    write(home, reading({ percent: 52 }));
    write(home, reading({ percent: 47, resetsAt: '2026-11-13T09:00:00.000+01:00' }));
    expect(read(home)).toMatchObject({ percent: 52, resetsAt: RESET });
  });

  it('un relevé de la semaine d\'avant arrivé en retard ne remplace pas celui de la semaine en cours, même plus haut', () => {
    const home = tempDir();
    write(home, reading({ percent: 3, resetsAt: '2026-11-20T08:00:00Z' }));
    write(home, reading({ percent: 98, resetsAt: RESET, at: NOW + 5_000 }));
    expect(read(home)).toMatchObject({ percent: 3, resetsAt: '2026-11-20T08:00:00Z' });
  });

  it('la remise à zéro passée : le relevé de la nouvelle semaine remplace l\'ancien, même plus bas', () => {
    const home = tempDir();
    write(home, reading({ percent: 98 }));
    write(home, reading({ percent: 1, resetsAt: '2026-11-20T08:00:00Z' }));
    expect(read(home)).toMatchObject({ percent: 1, resetsAt: '2026-11-20T08:00:00Z' });
  });

  it('un fichier d\'avant L1064 (sans fenêtre), d\'une autre fenêtre ou illisible est remplacé', () => {
    for (const old of [JSON.stringify({ percent: 99, resetsAt: RESET, at: NOW }), JSON.stringify({ ...reading({ percent: 99 }), window: 'five_hour' }), '{', '[]', 'null']) {
      const home = tempDir();
      writeFileSync(join(home, QUOTA_FILE), old);
      write(home, reading({ percent: 40 }));
      expect(read(home)).toEqual(reading({ percent: 40 }));
    }
  });

  it('une remise illisible (revue du 10-12) : le relevé qui la porte n\'est pas écrit, le fichier qui la porte est remplacé', () => {
    const home = tempDir();
    write(home, reading({ percent: 90, resetsAt: 'demain' }));
    expect(readdirSync(home).filter((f) => f.startsWith(QUOTA_FILE))).toEqual([]);
    writeFileSync(join(home, QUOTA_FILE), JSON.stringify(reading({ percent: 90, resetsAt: 'demain' })));
    write(home, reading({ percent: 10 }));
    expect(read(home)).toMatchObject({ percent: 10 });
  });

  it('écritures simultanées de plusieurs sessions : le fichier reste lisible et garde le plus haut pourcentage de la fenêtre', async () => {
    const home = tempDir();
    const percents = Array.from({ length: 12 }, (_, i) => (i * 7) % 12 + 30);
    await Promise.all(percents.map((percent, i) => new Promise<void>((done, fail) => {
      const p = spawn('python3', ['-I', '-c', QUOTA_WRITER, JSON.stringify(reading({ percent, at: NOW + i }))], { env: { ...process.env, CADENCE_HOME: home } });
      p.on('error', fail);
      p.on('close', (code) => (code === 0 ? done() : fail(new Error(`code ${code}`))));
    })));
    expect(read(home)).toMatchObject({ window: 'seven_day', percent: Math.max(...percents) });
    expect(readdirSync(home).filter((f) => f.startsWith(QUOTA_FILE))).toEqual([QUOTA_FILE]);
  });
});

describe('L1064 — lead tour lit la fenêtre, il ne la devine pas', () => {
  const home = (body: string): NodeJS.ProcessEnv => {
    const h = tempDir();
    writeFileSync(join(h, QUOTA_FILE), body);
    return { CADENCE_HOME: h };
  };

  it('fenêtre seven_day : la jauge hebdo', () => {
    expect(tourQuotaLine(home(JSON.stringify(reading({ percent: 45, at: NOW - 60_000 }))), NOW)).toBe('quota hebdo : 45 % · remise à zéro dans 1 j 16 h');
  });

  it('relevé sans fenêtre : inconnu, la bande est à recharger — pas de jauge hebdo affirmée d\'après la remise', () => {
    expect(tourQuotaLine(home(JSON.stringify({ percent: 45, resetsAt: RESET, at: NOW })), NOW))
      .toBe('quota hebdo : inconnu (relevé sans fenêtre : bande cadence-hud d\'avant L1064, à recharger)');
  });

  it('relevé d\'une autre fenêtre (même avec une remise à moins de 5 h) : inconnu, la fenêtre lue est dite', () => {
    expect(tourQuotaLine(home(JSON.stringify(reading({ window: 'five_hour', resetsAt: '2026-11-11T19:00:00Z' }))), NOW))
      .toBe('quota hebdo : inconnu (le relevé de la bande porte la fenêtre "five_hour", pas seven_day)');
    expect(tourQuotaLine(home(JSON.stringify(reading({ window: 7 }))), NOW)).toBe('quota hebdo : inconnu (relevé sans fenêtre : bande cadence-hud d\'avant L1064, à recharger)');
  });

  it('un fichier qui n\'est pas un objet (tableau, null) : inconnu, sans exception', () => {
    for (const body of ['[]', 'null', '42']) expect(tourQuotaLine(home(body), NOW)).toBe('quota hebdo : inconnu (la bande cadence-hud ne l\'a pas publié)');
  });
});
