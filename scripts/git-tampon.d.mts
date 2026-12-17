import type { Buffer } from 'node:buffer';
import type {
  ExecFileSyncOptions, ExecFileSyncOptionsWithBufferEncoding, ExecFileSyncOptionsWithStringEncoding,
  SpawnSyncOptions, SpawnSyncOptionsWithBufferEncoding, SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns,
} from 'node:child_process';
/** L1215 : la sortie gardée d'un appel de git (1 Gio). */
export const GIT_MAX_BUFFER: number;
/** execFileSync('git', args, options) avec maxBuffer à GIT_MAX_BUFFER. */
export function gitSync(args: readonly string[], options: ExecFileSyncOptionsWithStringEncoding): string;
export function gitSync(args: readonly string[], options?: ExecFileSyncOptionsWithBufferEncoding): Buffer;
export function gitSync(args: readonly string[], options?: ExecFileSyncOptions): string | Buffer;
/** spawnSync('git', args, options) avec maxBuffer à GIT_MAX_BUFFER. */
export function gitSpawnSync(args: readonly string[], options: SpawnSyncOptionsWithStringEncoding): SpawnSyncReturns<string>;
export function gitSpawnSync(args: readonly string[], options?: SpawnSyncOptionsWithBufferEncoding): SpawnSyncReturns<Buffer>;
export function gitSpawnSync(args: readonly string[], options?: SpawnSyncOptions): SpawnSyncReturns<string | Buffer>;
