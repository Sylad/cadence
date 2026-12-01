export interface Purge {
  removed: number;
  kept: number;
  freedBytes: number;
  /** Message d'une purge échouée après la bascule (avertissement, la version est en service). */
  error?: string;
}
export interface ModUpdate {
  updated: boolean;
  dir: string;
  reason?: 'absente' | 'sans source';
  error?: string;
}
export function direMod(mod: ModUpdate): string;
export function direPurge(purge: Purge): string;
export function copiesUtilisees(releases: string): Set<string>;
export function copiesDesVaguesNonFinies(releases: string, launchDirs: string[]): Set<string>;
export function lanceursConnus(repo: string, env?: NodeJS.ProcessEnv): string[];
export function defaultRoot(): string;
export function defaultBinDir(): string;
export function checkAccepted(repo: string, rev: string): string;
export function checkLotsDone(repo: string, sha: string, served?: string): void;
export function fingerprint(dir: string): string;
export interface Published {
  version: string;
  /** `refs/tags/v<x.y.z>`. */
  ref: string;
  proof: 'registre npm';
}
/** Un tag de version sans preuve de publication : la porte des lots s'applique, `refus` dit pourquoi. */
export interface NonPubliee {
  version: string;
  ref: string;
  refus: string;
  proof?: undefined;
}
/** Ce que le registre donne pour `<name>@<version>` : le commit publié, ou la raison de son absence. */
export type GitHeadPublie = (name: string, version: string) => { gitHead?: string; raison?: string };
export function versionPubliee(repo: string, rev: string, gitHeadPublie?: GitHeadPublie): Published | NonPubliee | null;
export function mettreEnService(opts: {
  repo: string;
  rev: string;
  root?: string;
  binDir?: string;
  install?: (dir: string) => void;
  inUse?: (releases: string) => Set<string>;
  launchDirs?: string[];
  modDir?: string;
  syncMod?: (source: string, modDir: string) => void;
  gitHeadPublie?: GitHeadPublie;
}): { sha: string; dir: string; fingerprint: string; purge: Purge; mod: ModUpdate; published: Published | null; refus?: string };
