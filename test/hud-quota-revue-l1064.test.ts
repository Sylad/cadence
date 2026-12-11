import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUOTA_FILE, tourQuotaLine } from '../src/lead/quota-tour.js';
import { tempDir } from './helpers.js';

// L1064, revue du 10-12 (revue auto 5ac911ca et second avis) : les scénarios d'écriture concurrente de hud-quota.json, chacun en test.
// Règle tenue : un relevé incomplet n'est jamais écrit ; dans la même fenêtre (remise à moins d'une heure près), le fichier garde le plus
// haut pourcentage et la remise la plus tardive ; une remise plus tardive d'au moins une heure (semaine suivante) remplace le tout.

const { QUOTA_WRITER } = (await import(new URL('../plugins/cadence-hud/hooks/collect.ts', import.meta.url).href)) as { QUOTA_WRITER: string };

const NOW = Date.parse('2026-11-11T16:00:00Z');
const RESET = '2026-11-13T08:00:00Z';
const NEXT = '2026-11-20T08:00:00Z';
const reading = (o: Record<string, unknown> = {}) => ({ window: 'seven_day', percent: 40, resetsAt: RESET, at: NOW, ...o });

function write(home: string, body: unknown): void {
  const r = spawnSync('python3', ['-I', '-c', QUOTA_WRITER, JSON.stringify(body)], { encoding: 'utf8', env: { ...process.env, CADENCE_HOME: home } });
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
}
const read = (home: string): Record<string, unknown> => JSON.parse(readFileSync(join(home, QUOTA_FILE), 'utf8')) as Record<string, unknown>;

describe('L1064 revue — le premier relevé d\'une nouvelle session', () => {
  it('session lead fermée à 78 %, la suivante lit 84 % dès son premier relevé : 84 % est écrit, le tour l\'affiche', () => {
    const home = tempDir();
    write(home, reading({ percent: 78, at: NOW - 3_600_000 })); // L1, fermée depuis
    write(home, reading({ percent: 84, at: NOW })); // L2, premier relevé, même chiffre ensuite
    write(home, reading({ percent: 84, at: NOW + 5_000 }));
    expect(read(home)).toMatchObject({ percent: 84, at: NOW + 5_000 });
    expect(tourQuotaLine({ CADENCE_HOME: home }, NOW + 10_000)).toBe('⚠ quota hebdo : 84 % (au-delà de 80 %) · remise à zéro dans 1 j 16 h');
  });

  it('second avis : 52 % publié, une nouvelle session reçoit 92 % : l\'alerte n\'est pas masquée', () => {
    const home = tempDir();
    write(home, reading({ percent: 52 }));
    write(home, reading({ percent: 92, at: NOW + 1 }));
    expect(read(home)).toMatchObject({ percent: 92 });
  });
});

describe('L1064 revue — réponse en retard et réponse partielle', () => {
  it('A publie la baisse de la nouvelle semaine (92 → 20 %), B découvre l\'ancien 92 % en retard : le fichier reste à 20 %', () => {
    const home = tempDir();
    write(home, reading({ percent: 92 }));
    write(home, reading({ percent: 20, resetsAt: NEXT, at: NOW + 1_000 }));
    write(home, reading({ percent: 92, at: NOW + 2_000 })); // B, réponse retardée de l'ancienne semaine, instant récent
    write(home, reading({ percent: 93, at: NOW + 3_000 })); // le chiffre change localement chez B : toujours l'ancienne semaine
    expect(read(home)).toEqual(reading({ percent: 20, resetsAt: NEXT, at: NOW + 1_000 }));
  });

  it('une session restée à 89 % perd puis retrouve resetsAt : le relevé partiel n\'est pas écrit, le complet ne rétablit pas 89 %', () => {
    const home = tempDir();
    write(home, reading({ percent: 20, resetsAt: NEXT }));
    const before = statSync(join(home, QUOTA_FILE)).mtimeMs;
    const partial = { window: 'seven_day', percent: 89, at: NOW + 1_000 };
    write(home, partial);
    write(home, { ...partial, resetsAt: null });
    write(home, { ...partial, resetsAt: 'demain' });
    expect(statSync(join(home, QUOTA_FILE)).mtimeMs).toBe(before);
    write(home, reading({ percent: 89, at: NOW + 2_000 }));
    expect(read(home)).toMatchObject({ percent: 20, resetsAt: NEXT });
  });

  it('un relevé partiel ne remplace pas non plus un relevé de la même semaine (sinon la garde suivante ne compare plus rien)', () => {
    const home = tempDir();
    write(home, reading({ percent: 92 }));
    write(home, { window: 'seven_day', percent: 47, at: NOW + 1_000 });
    write(home, reading({ percent: 47, at: NOW + 2_000 }));
    expect(read(home)).toMatchObject({ percent: 92, resetsAt: RESET });
  });

  it('un relevé sans pourcentage, sans fenêtre ou qui n\'est pas un objet n\'est jamais écrit, même sur un fichier vide', () => {
    for (const body of [{ window: 'seven_day', resetsAt: RESET, at: NOW }, { window: 'seven_day', percent: true, resetsAt: RESET, at: NOW },
      { percent: 40, resetsAt: RESET, at: NOW }, [1], 'x']) {
      const home = tempDir();
      write(home, body);
      expect(() => statSync(join(home, QUOTA_FILE))).toThrow();
    }
  });

  it('un pourcentage infini (Infinity, que json.loads accepte) n\'est pas écrit', () => {
    const home = tempDir();
    const r = spawnSync('python3', ['-I', '-c', QUOTA_WRITER, `{"window": "seven_day", "percent": Infinity, "resetsAt": "${RESET}", "at": ${NOW}}`],
      { encoding: 'utf8', env: { ...process.env, CADENCE_HOME: home } });
    expect(r.status).toBe(0);
    expect(() => statSync(join(home, QUOTA_FILE))).toThrow();
  });

  it('le même relevé publié deux fois n\'est pas réécrit (le fichier garde son inode)', () => {
    const home = tempDir();
    write(home, reading());
    const ino = statSync(join(home, QUOTA_FILE)).ino;
    write(home, reading());
    expect(statSync(join(home, QUOTA_FILE)).ino).toBe(ino);
    write(home, reading({ at: NOW + 1 }));
    expect(statSync(join(home, QUOTA_FILE)).ino).not.toBe(ino);
  });

  it('le cas extrême d\'un relevé complet : il est écrit sur un fichier absent', () => {
    const home = tempDir();
    write(home, reading({ percent: 0 }));
    expect(read(home)).toEqual(reading({ percent: 0 }));
  });
});

describe('L1064 revue — deux remises à moins d\'une heure (la même fenêtre)', () => {
  it('à pourcentage égal, un ancien relevé (remise 08 h) arrivé après la remise corrigée (08 h 30) ne l\'avance pas', () => {
    const home = tempDir();
    write(home, reading({ percent: 60, resetsAt: '2026-11-13T08:30:00Z' }));
    write(home, reading({ percent: 60, resetsAt: RESET, at: NOW + 5_000 }));
    expect(read(home)).toMatchObject({ percent: 60, resetsAt: '2026-11-13T08:30:00Z', at: NOW + 5_000 });
    // à 08 h 10, le relevé n'est pas déclaré périmé
    expect(tourQuotaLine({ CADENCE_HOME: home }, Date.parse('2026-11-13T08:10:00Z'))).toBe('quota hebdo : 60 % · remise à zéro dans 20 min · relevé il y a 1 j 16 h');
  });

  it('dans l\'autre ordre, la remise la plus tardive est gardée aussi', () => {
    const home = tempDir();
    write(home, reading({ percent: 60 }));
    write(home, reading({ percent: 60, resetsAt: '2026-11-13T08:30:00Z', at: NOW + 5_000 }));
    expect(read(home)).toMatchObject({ resetsAt: '2026-11-13T08:30:00Z' });
  });

  it('pourcentage plus haut avec la remise plus tôt : le fichier garde le plus haut des deux pourcentages et la plus tardive des deux remises', () => {
    const home = tempDir();
    write(home, reading({ percent: 60, resetsAt: '2026-11-13T08:30:00Z' }));
    write(home, reading({ percent: 65, at: NOW + 5_000 }));
    expect(read(home)).toEqual(reading({ percent: 65, resetsAt: '2026-11-13T08:30:00Z', at: NOW + 5_000 }));
    write(home, reading({ percent: 61, resetsAt: '2026-11-13T08:45:00Z', at: NOW + 10_000 }));
    // 61 % est plus bas : le fichier garde 65 % et l'instant où il a été lu, mais prend la remise plus tardive
    expect(read(home)).toEqual(reading({ percent: 65, resetsAt: '2026-11-13T08:45:00Z', at: NOW + 5_000 }));
  });

  it('l\'instant du fichier ne recule pas : une réponse en retard au même pourcentage garde l\'instant le plus récent', () => {
    const home = tempDir();
    write(home, reading({ percent: 60, at: NOW + 5_000 }));
    write(home, reading({ percent: 60, at: NOW }));
    expect(read(home)).toMatchObject({ at: NOW + 5_000 });
  });

  it('borne de la fenêtre : 59 min d\'écart reste la même fenêtre (le plus haut gardé), 60 min est la semaine suivante (le tout remplacé)', () => {
    const same = tempDir();
    write(same, reading({ percent: 70 }));
    write(same, reading({ percent: 5, resetsAt: '2026-11-13T08:59:00Z' }));
    expect(read(same)).toMatchObject({ percent: 70, resetsAt: '2026-11-13T08:59:00Z' });
    const next = tempDir();
    write(next, reading({ percent: 70 }));
    write(next, reading({ percent: 5, resetsAt: '2026-11-13T09:00:00Z' }));
    expect(read(next)).toMatchObject({ percent: 5, resetsAt: '2026-11-13T09:00:00Z' });
  });

  it('un fichier dont la remise est illisible est remplacé par un relevé complet', () => {
    const home = tempDir();
    writeFileSync(join(home, QUOTA_FILE), JSON.stringify(reading({ percent: 99, resetsAt: 'demain' })));
    write(home, reading({ percent: 10 }));
    expect(read(home)).toEqual(reading({ percent: 10 }));
  });
});
