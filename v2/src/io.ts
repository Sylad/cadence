// Les entrées et sorties d'une commande de cadence2 (run, bench) : un type à part, pour que `cadence run` n'importe pas ../cli.ts, qui charge le banc.
export type Io = { cwd: string; env: NodeJS.ProcessEnv; out: (l: string) => void; err: (l: string) => void; now: () => Date };
