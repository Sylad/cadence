// L715 : variables qu'une session de cadence pose pour ELLE-MÊME (vague, cadence run, porte, livraison, fumée, commit d'un programme).
// Une suite lancée depuis une telle session en hérite ; aucun test ne les reçoit de l'appelant : celui qui en lit une la pose lui-même (vi.stubEnv).
// Jamais les réglages de la suite (CADENCE_PLAYWRIGHT de la CI, CADENCE_TEST_*) : ils doivent arriver aux tests.
export const VARIABLES_SESSION = [
  // vague (src/orchestrate : launch.ts, snapshot.ts, proc.ts)
  'CADENCE_ORCHESTRATED', 'CADENCE_SESSION', 'CADENCE_SNAPSHOT', 'CADENCE_WAVE_RESERVED',
  // cadence run et banc (v2/src/run/run.ts, v2/src/run/cli.ts, v2/src/bench/bras.ts)
  'CADENCE_CLONE', 'CADENCE_PIECES', 'CADENCE_BANC_RACINE', 'CADENCE_RUN_JOURNAL',
  // L1224 : la marque que le veilleur qui bat pose dans l'environnement de son run (scripts/battement-run.mjs) ; la porte du run joue la suite avec
  'CADENCE_RUN_VEILLEUR_BAT',
  // porte, livraison et acceptation (src/verify/verify.ts, src/deliver/deliver.ts, src/orchestrate/accept.ts)
  'CADENCE_SHA', 'CADENCE_SHORT', 'CADENCE_BRANCH', 'CADENCE_DEPLOYED_FILE', 'CADENCE_ACCEPTATION', 'CADENCE_ACCEPTATION_ROOT',
  // session-start, fumée de release, commit d'un programme (src/session/session.ts, src/release/release-fumee.ts, src/git.ts)
  'CADENCE_SINCE', 'CADENCE_TODAY', 'CADENCE_FUMEE_PAQUET', 'CADENCE_FUMEE_RACINE', 'CADENCE_COMMIT_PROGRAMME',
] as const;

/** L1348 : `CADENCE_ACCEPTATION=1`, tapé à la main, demande les tests d'acceptation de la salle ; le produit, lui, y met toujours le chemin absolu d'un acceptation-<lot>.json. */
const demandeALaMain = (nom: string, valeur: string | undefined): boolean => nom === 'CADENCE_ACCEPTATION' && valeur === '1';

export function retirerVariablesSession(env: NodeJS.ProcessEnv = process.env): void {
  for (const k of VARIABLES_SESSION) if (!demandeALaMain(k, env[k])) delete env[k];
}
