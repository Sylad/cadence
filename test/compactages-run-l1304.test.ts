// L1304 (#106) : le temps de compactage d'un run, compté dans ses transcriptions. Les deux transcriptions sont de vraies sessions de cadence run, abrégées
// (contenu des messages remplacé par « (abrégé) » ; ids, horodatages et compactMetadata réels) : le run 20261130180009-437552 (L856, 51,6 min, 3 compactages,
// 247 202 ms) et le run 20261201185350-642518 (L984, 17,3 min, aucun).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { compactagePerdu, compactagesDeTranscript, direCompactages, mesurerCompactages, noterCompactages, partCompactage, suffixeCompactage, type Compactages } from '../scripts/compactages-run.mjs';
import { lireRegeneration, lireSeuilCompactage } from '../scripts/regeneration.mjs';
import { tempDir } from './helpers.js';

const fixture = (n: string) => readFileSync(join(import.meta.dirname, 'fixtures/compactage-l1304', n), 'utf8');
const AVEC = fixture('avec-compactage.jsonl'), SANS = fixture('sans-compactage.jsonl');
const DEBUT = '2026-11-30T18:00:10.391Z', FIN = Date.parse(DEBUT) + 51.6 * 60_000;
/** La même transcription, sans `durationMs` sur ses `n` premiers compactages : le cas « sans durée », fabriqué en retirant le champ de vraies lignes. */
function sansDuree(n: number): string {
  let reste = n;
  return AVEC.split('\n').map((l) => {
    if (!l.includes('"compact_boundary"') || reste-- <= 0) return l;
    const o = JSON.parse(l) as { compactMetadata: { durationMs?: number } };
    delete o.compactMetadata.durationMs;
    return JSON.stringify(o);
  }).join('\n');
}

let racine: string, repo: string, worktree: string, env: Record<string, string>;
beforeEach(() => {
  racine = tempDir();
  repo = join(racine, 'depot'); worktree = join(racine, '.bb-depot-L11'); env = { CLAUDE_CONFIG_DIR: join(racine, 'claude') };
  mkdirSync(repo);
});
const poser = (session: string, texte: string, dossier = worktree) => {
  const d = join(env.CLAUDE_CONFIG_DIR!, 'projects', dossier.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(d, { recursive: true }); writeFileSync(join(d, `${session}.jsonl`), texte);
};
const run = (plus: object = {}) => ({ repo, worktree, session: 'a', debut: DEBUT, ...plus });

describe('compter les compactages d\'une transcription', () => {
  it('avec et sans compactage', () => {
    expect([...compactagesDeTranscript(AVEC).values()]).toEqual([83031, 83359, 80812]);
    expect(compactagesDeTranscript(SANS).size).toBe(0);
  });
  it('un message qui cite le mot, une ligne coupée, un compactage de sous-agent ne comptent pas ; une ligne reprise deux fois compte une fois', () => {
    const vraie = AVEC.split('\n').find((l) => l.includes('"compact_boundary"'))!;
    const cite = JSON.stringify({ type: 'user', message: { content: '"subtype":"compact_boundary"' } });
    const sousAgent = JSON.stringify({ ...JSON.parse(vraie) as object, uuid: 'autre', isSidechain: true });
    expect([...compactagesDeTranscript([cite, vraie.slice(0, -20), sousAgent, vraie, vraie].join('\n')).values()]).toEqual([83031]);
  });
});

describe('mesurer un run', () => {
  it('trois compactages, 4.1 min, 8 % : sous le seuil par défaut, au-dessus d\'un seuil de 5 %', () => {
    poser('a', AVEC);
    const m = mesurerCompactages(run(), env, FIN)!;
    expect(m).toEqual({ nombre: 3, ms: 247202, sans_duree: 0, sessions_illisibles: 0, duree_s: 3096, seuil_pct: 10 });
    expect(compactagePerdu(m)).toBe(false);
    expect(suffixeCompactage(m)).toBe('');
    writeFileSync(join(repo, 'cadence.yaml'), 'run: { compactLossPercent: 5 }\n');
    const bas = mesurerCompactages(run(), env, FIN)!;
    expect(compactagePerdu(bas)).toBe(true);
    expect(suffixeCompactage(bas)).toBe(' · compactage : 3 fois, 4.1 min (8 % du run)');
  });
  it('aucun compactage est un vrai zéro ; aucune transcription est « non mesuré »', () => {
    poser('a', SANS);
    expect(mesurerCompactages(run(), env, FIN)).toMatchObject({ nombre: 0, ms: 0 });
    expect(mesurerCompactages(run({ session: 'absente' }), env, FIN)).toBeNull();
    expect(mesurerCompactages(run({ session: '' }), env, FIN)).toBeNull();
  });
  it('une durée absente est dite inconnue, jamais 0', () => {
    poser('a', sansDuree(3));
    const tout = mesurerCompactages(run(), env, FIN)!;
    expect(tout).toMatchObject({ nombre: 3, sans_duree: 3 });
    expect(direCompactages(tout)).toBe('3 fois, durée inconnue');
    expect(partCompactage(tout)).toBeNull();
    expect(compactagePerdu(tout)).toBe(false);
    poser('a', sansDuree(1));
    expect(direCompactages(mesurerCompactages(run(), env, FIN)!)).toBe('3 fois, 2.7 min (5.3 % du run) et 1 de durée inconnue');
  });
  it('toutes les sessions du run, celle qui manque dite ; le worktree voisin L118 n\'est pas compté', () => {
    poser('a', SANS); poser('b', AVEC); poser('c', AVEC.replaceAll('"uuid":"', '"uuid":"x'), `${worktree}8`);
    const m = mesurerCompactages(run({ cout_sessions: { a: {}, b: {}, perdue: {} } }), env, FIN)!;
    expect(m).toMatchObject({ nombre: 3, sessions_illisibles: 1 });
    expect(direCompactages(m)).toContain('1 session(s) sans transcription lisible, non comptée(s)');
  });
  it('un cadence.yaml devenu illisible ne casse pas la fin du run ; une mesure d\'un tour d\'avant ne reste pas quand elle n\'est plus possible', () => {
    poser('a', AVEC); writeFileSync(join(repo, 'cadence.yaml'), 'run: { compactLossPercent: beaucoup }\n');
    const e = noterCompactages(run() as ReturnType<typeof run> & { compactages?: Compactages }, env, FIN);
    expect(e.compactages?.seuil_pct).toBe(10);
    e.session = 'absente';
    expect(noterCompactages(e, env, FIN).compactages).toBeUndefined();
  });
});

describe('le seuil', () => {
  const c = (min: number, seuil_pct: number | null = 10): Compactages => ({ nombre: 22, ms: min * 60_000, sans_duree: 0, sessions_illisibles: 0, duree_s: 246 * 60, seuil_pct });
  it('le run du ticket #106 : 54 min sur 246 sont perdues', () => {
    expect(compactagePerdu(c(54))).toBe(true);
    expect(direCompactages(c(54))).toBe('22 fois, 54 min (22 % du run)');
  });
  it('au seuil exact, ou sans seuil, rien n\'est perdu', () => {
    expect(compactagePerdu(c(24.6))).toBe(false);
    expect(compactagePerdu(c(24.7))).toBe(false); // 10.04 %, dit « 10 % » : la comparaison se fait sur la part dite
    expect(compactagePerdu(c(24.8))).toBe(true);
    expect(compactagePerdu(c(200, null))).toBe(false);
    expect(compactagePerdu(undefined)).toBe(false);
  });
  it('run.compactLossPercent : défaut 10, false, valeurs refusées au lancement', () => {
    expect(lireSeuilCompactage(undefined, 'f')).toBe(10);
    expect(lireSeuilCompactage({ compactLossPercent: false }, 'f')).toBeNull();
    expect(lireSeuilCompactage({ compactLossPercent: 100 }, 'f')).toBe(100);
    for (const v of [0, -1, 101, '10', true, NaN])
      expect(() => lireRegeneration({ compactLossPercent: v }, 'cadence.yaml')).toThrow(/^cadence\.yaml : run\.compactLossPercent : /);
  });
});
