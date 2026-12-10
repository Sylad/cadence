// Les dépendances non suivies d'un dépôt (node_modules, .venv) reprises dans le worktree d'un run : sorti de run.ts (L947), puis dans
// scripts/copie-run.mjs (L1023 : porte.worktreeDeps et porte.worktreeFiles aussi, hors du budget de lignes du noyau).
export { copierDeps } from '../../../scripts/copie-run.mjs';
