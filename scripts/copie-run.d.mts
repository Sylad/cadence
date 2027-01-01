/** node_modules, .venv et porte.worktreeDeps liés en dur dans `wt`, porte.worktreeFiles copiés ; `porte` : la clé porte: du cadence.yaml du worktree
 * (src/porte/porte-config.ts) ; `run` : sa clé run:, dont run.links (L1116), liés par un lien symbolique. Rend les lignes à dire au lancement. */
export function copierDeps(repo: string, wt: string, porte?: unknown, run?: unknown): string[];
/** La clé run: d'un cadence.yaml déjà analysé (absent : undefined). */
export function cleRun(yaml: unknown): unknown;
/** L1116 : run.links du cadence.yaml analysé `yaml` du dépôt `repo`, une Error s'il est mal formé. */
export function liensDuDepot(repo: string, yaml: unknown): string[];
/** L1377 : les dépendances non suivies de la copie `wt` (node_modules, .venv, liens compris, et porte.worktreeDeps), chemins relatifs. */
export function dependancesDeLaCopie(wt: string, porte?: unknown): string[];
/** L1377 : note dans le dossier git de la copie `wt` les dépendances qui y ont été posées. */
export function noterDependances(wt: string, noms: string[]): void;
/** Les node_modules et .venv de `racine` (quatre niveaux au plus), chemins relatifs ; `liens` : les liens symboliques aussi. */
export function dossiersDeDependances(racine: string, liens?: boolean): string[];
