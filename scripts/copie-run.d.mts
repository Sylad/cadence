/** node_modules, .venv et porte.worktreeDeps liés en dur dans `wt`, porte.worktreeFiles copiés ; `porte` : la clé porte: du cadence.yaml du worktree
 * (src/porte/porte-config.ts). Rend les lignes à dire au lancement. */
export function copierDeps(repo: string, wt: string, porte?: unknown): string[];
