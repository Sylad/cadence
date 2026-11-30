import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ClaudeFn, LaunchOpts } from '../src/session-claude/launch.js';

const sample = JSON.parse(readFileSync(new URL('./fixtures/claude-result.sample.json', import.meta.url), 'utf8'));

export const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Sortie `claude -p --output-format json` au format de l'échantillon réel, avec la sortie structurée voulue. */
export function claudeOut(structured: unknown, tokens: { input?: number; cacheWrite?: number; cacheRead?: number; output?: number } = {}, extra: Record<string, unknown> = {}) {
  const raw = {
    ...sample,
    session_id: `sess-${Math.random().toString(36).slice(2, 10)}`,
    structured_output: structured,
    result: JSON.stringify(structured),
    usage: { ...sample.usage, input_tokens: tokens.input ?? 100, cache_creation_input_tokens: tokens.cacheWrite ?? 1000, cache_read_input_tokens: tokens.cacheRead ?? 50_000, output_tokens: tokens.output ?? 400 },
    ...extra,
  };
  return { code: 0, stdout: JSON.stringify(raw), stderr: '', timedOut: false };
}

export const workReport = (over: Record<string, unknown> = {}) => ({
  commits: [],
  tests: { commande: 'npm test', resultat: '12 passed', vert: true },
  build: { commande: 'npm run build', resultat: 'ok', vert: true },
  nonVerifie: [],
  questions: [],
  resume: 'fait',
  ...over,
});

export interface Call {
  args: string[];
  opts: LaunchOpts;
  kind: 'implement' | 'fix' | 'review' | 'ux' | 'review-small' | 'precheck' | 'spec' | 'accept' | 'maquette' | 'fiche' | 'probe';
  model: string;
  effort?: string;
  brief: string;
  local: boolean;
}

/** Rapport d'une sonde de cas limites (L497). */
export const probeReport = (over: Record<string, unknown> = {}) => ({ commits: [], echecs: [], nonVerifie: [], questions: [], choix: [], resume: 'bornes essayées', ...over });

export type Handler = (call: Call) => ReturnType<ClaudeFn> | { code: number; stdout: string; stderr: string; timedOut: boolean };

/** Fait un commit dans le dépôt de la session, comme le ferait un agent. */
export function commitFile(cwd: string, file: string, message: string): { sha: string; sujet: string } {
  writeFileSync(join(cwd, file), `${Math.random()}\n`);
  git(cwd, 'add', '--', file);
  git(cwd, 'commit', '-q', '-m', message, '--', file);
  return { sha: git(cwd, 'rev-parse', 'HEAD'), sujet: message };
}
