// L820 : cadence run garde dans chaque passe de son état les jetons de la session (modelUsage du result) et la part de ses agents de revue,
// pour que cadence perf remplisse « tokens par lot » et « part des tokens de revue » d'un lot fait par run.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lire, type Executeur } from '../src/session/claude.js';
import { jetonsDeRevue, jetonsDuResult } from '../../scripts/jetons-session.mjs';
import { executerRun, type Etat } from '../src/run/run.js';
import { commite, depot, io } from './run-outils.js';

const j = (o: unknown) => JSON.stringify(o);
const usage = (input: number, write: number, read: number, output: number) => ({ input_tokens: input, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: output });
/** Un result dont le modelUsage a deux modèles (la session et un agent sur un autre modèle). */
const result = (session: string, opus = 100, autre = 10, texte = 'fini') => j({ type: 'result', subtype: 'success', is_error: false, result: texte, session_id: session, total_cost_usd: 0.5,
  modelUsage: { 'claude-opus-5-5': { inputTokens: opus, outputTokens: 2 * opus, cacheReadInputTokens: 3 * opus, cacheCreationInputTokens: 4 * opus, contextWindow: 1_000_000 },
    'claude-sonnet-5-5': { inputTokens: autre, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } } });
const tache = (id: string, subagent: string, parent: string | null = null, msg = `m-${id}`) =>
  j({ type: 'assistant', parent_tool_use_id: parent, message: { id: msg, content: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: subagent, prompt: 'x' } }], usage: usage(1, 1, 1, 1) } });
const parle = (msg: string, parent: string | null, u = usage(5, 20, 1000, 3), texte = 'vu') =>
  j({ type: 'assistant', parent_tool_use_id: parent, message: { id: msg, content: [{ type: 'text', text: texte }], usage: u } });

describe('jetons d\'une session (L820)', () => {
  it('les quatre compteurs du modelUsage sont sommés sur tous les modèles ; sans modelUsage, zéro', () => {
    expect(jetonsDuResult({ a: { inputTokens: 1, cacheCreationInputTokens: 2, cacheReadInputTokens: 3, outputTokens: 4 }, b: { inputTokens: 10, outputTokens: 40 } }))
      .toEqual({ entree: 11, ecriture_cache: 2, lecture_cache: 3, sortie: 44 });
    expect(jetonsDuResult(undefined)).toEqual({ entree: 0, ecriture_cache: 0, lecture_cache: 0, sortie: 0 });
  });

  it('la revue compte les messages des agents de revue (et de ce qu\'ils lancent), une fois par message, sans la lecture du cache ; les autres agents non', () => {
    const flux = [
      parle('m0', null), // la session elle-même : pas de la revue
      tache('t1', 'cadence:code-reviewer'),
      parle('r1', 't1'), parle('r1', 't1'), // un message en deux événements (un par bloc) : compté une fois
      tache('t2', 'general-purpose', 't1', 'r2'), // un agent lancé par le relecteur : sa revue
      parle('r3', 't2', usage(1, 1, 50, 1)),
      tache('t3', 'Explore'), parle('e1', 't3'), // un agent qui ne relit pas
    ].join('\n');
    // r1 : 5 + 20 + 3 ; r2 (l'appel de t2, dans t1) : 1 + 1 + 1 ; r3 : 3
    expect(jetonsDeRevue(flux)).toBe(28 + 3 + 3);
    expect(jetonsDeRevue([parle('m0', null), tache('t3', 'Explore'), parle('e1', 't3')].join('\n'))).toBe(0);
    expect(jetonsDeRevue('pas du json\n')).toBe(0);
  });

  it('lire rend les jetons d\'une session qui a son result, aucun sans result', () => {
    const fini = lire({ stdout: [tache('t1', 'ux-reviewer'), parle('r1', 't1'), result('s1')].join('\n'), code: 0 });
    expect(fini.jetons).toEqual({ entree: 110, ecriture_cache: 400, lecture_cache: 300, sortie: 200, revue: 28, contexte: { appels: 1, moyen: 3, max: 3, au_dela_200k: 0, compactages: 0, sources: {}, plus_gros: [] } }); // L938 : l'appel de t1 est du fil principal
    expect(lire({ stdout: parle('m0', null), code: 143 }).jetons).toBeUndefined();
    // un result sans modelUsage (sortie json d'une version ancienne) : jetons inconnus, jamais 0
    expect(lire({ stdout: j({ session_id: 's1', total_cost_usd: 0.1, result: 'fini', subtype: 'success' }), code: 0 }).jetons).toBeUndefined();
  });
});

describe('cadence run garde les jetons de chaque passe dans son état (L820)', () => {
  let t = Date.parse('2026-12-07T08:00:00Z');
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime((t += 60_000)); });
  afterEach(() => { vi.useRealTimers(); });
  const relire = (e: Etat) => JSON.parse(readFileSync(e.fichier, 'utf8')) as Etat;

  it('une passe par session, chacune avec ses jetons : la bascule sur fable a les siens', () => {
    const repo = depot(), { out } = io();
    let n = 0;
    const exec: Executeur = (_a, o) => {
      if (n++ === 0) return { stdout: result('s1', 100, 0, "You've hit your Opus limit · resets Fri 10am (Europe/Paris)"), code: 1 };
      commite('fait.txt')(o.cwd);
      return { stdout: [tache('t1', 'cadence:code-reviewer'), parle('r1', 't1'), result('s1', 7, 0)].join('\n'), code: 0 };
    };
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec, out });
    expect(e.etat).toBe('integre');
    expect(relire(e).passes?.map((p) => p.jetons)).toEqual([
      { entree: 100, ecriture_cache: 400, lecture_cache: 300, sortie: 200, revue: 0 },
      { entree: 7, ecriture_cache: 28, lecture_cache: 21, sortie: 14, revue: 28, contexte: { appels: 1, moyen: 3, max: 3, au_dela_200k: 0, compactages: 0, sources: {}, plus_gros: [] } },
    ]);
  });

  it('une session arrêtée avant son result n\'a pas de jetons dans sa passe', () => {
    const repo = depot(), { out } = io();
    const exec: Executeur = () => ({ stdout: parle('m0', null), code: 143, erreur: 'SIGTERM' });
    const e = executerRun({ repo, demande: 'Crée fait.txt', exec, out });
    expect(relire(e).passes?.length).toBeGreaterThan(0);
    expect(relire(e).passes?.every((p) => p.jetons === undefined)).toBe(true);
  });
});
