/** L1274 : ce que fait la session d'un run hors Bash, lu dans sa transcription Claude Code (scripts/transcription-run.mjs). */
export interface AgentOuvert { description?: unknown; depuis: number; agent?: string }
export interface Suivi { lus: number; position: number; agents: Map<string, AgentOuvert>; dernier: { outil: string; quand: number } | null }
export function fichiersTranscription(worktree: string, session: string, env?: NodeJS.ProcessEnv): { principale: string; sousAgents: string[] };
export function gesteSession(worktree: string, session: string, o?: { env?: NodeJS.ProcessEnv; memoire?: Map<string, Suivi> }):
  { agents: AgentOuvert[]; dernier: { outil: string; quand: number } | null };
