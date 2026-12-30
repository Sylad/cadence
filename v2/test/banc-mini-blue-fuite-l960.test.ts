// L960 (vécu du 29-11 sur mini-blue, 16 h 55 : 3 node — un backend dist/main de 7-ol-companion-L160/c2, un serve.mjs d'aether-b68/r1/c1 — vivaient
// encore 23 h à 1 j après des bancs « fini rc=0 recupere=oui »). Attendu : après un banc, aucun processus sous racine/runs ; ce qui restait est arrêté
// (SIGTERM, puis SIGKILL) et le banc le signale (« FUITE — » dans run.log, montré par etat et recup). Un reste d'un banc précédent (banc interrompu) est
// arrêté avant le banc suivant. Transport local, commande de fumée à la place du banc : aucun modèle lancé.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { vivant } from './run-outils.js';
import { dossierTemp } from './temp.js';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue.sh');
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();

function banc(prefixe: string) {
  const t = dossierTemp(prefixe), depot = join(t, 'cadence'), racine = join(t, 'bench-cadence');
  mkdirSync(join(depot, 'v2', 'src'), { recursive: true }); mkdirSync(join(depot, 'v2', 'briefs'));
  writeFileSync(join(depot, 'v2', 'src', 'a.ts'), '\n'); writeFileSync(join(depot, 'v2', 'briefs', 'b.md'), '\n');
  git(depot, 'init', '-q', '-b', 'main'); git(depot, 'add', '.'); git(depot, 'commit', '-qm', 'base');
  mkdirSync(racine); writeFileSync(join(racine, 'bras.yaml'), 'A: {}\n'); mkdirSync(join(t, 'echange'));
  const env = { ...process.env, BANC_MB_TRANSPORT: 'local', BANC_MB_ECHANGE: join(t, 'echange'), BANC_MB_JOBS: join(t, 'jobs'), BANC_MB_BASE: join(t, 'mb'), BENCH_ROOT: racine, BANC_MB_PAS: '0.1', BANC_MB_MARGE_S: '0.05' };
  const sh = (...a: string[]) => spawnSync('bash', [SCRIPT, ...a], { env, encoding: 'utf8', timeout: 90_000 });
  return { t, depot, racine, mb: join(t, 'mb'), sh };
}

/** Un banc qui laisse, comme le 28-11, un serveur détaché dans un clone (setsid, nohup) et un processus qui ignore SIGTERM ; un processus hors de
 *  runs/ (racine/hors) n'est pas au banc et survit. Les pids sont écrits à côté de la racine de mini-blue. */
const BANC_QUI_FUIT = `set -e
c="$BENCH_ROOT/runs/p1/1-a/c1"; mkdir -p "$c/frontend" "$c/backend" "$BENCH_ROOT/hors"
(cd "$c/frontend" && exec setsid nohup sleep 401) >/dev/null 2>&1 </dev/null & echo $! > "$BENCH_ROOT/../pid-serveur"
(cd "$c/backend" && exec setsid nohup bash -c "trap '' TERM; sleep 402") >/dev/null 2>&1 </dev/null & echo $! > "$BENCH_ROOT/../pid-tenace"
(cd "$BENCH_ROOT/hors" && exec setsid nohup sleep 403) >/dev/null 2>&1 </dev/null & echo $! > "$BENCH_ROOT/../pid-hors"
echo "verdict : vert"`;

const tues: number[] = [];
afterEach(() => { for (const p of tues.splice(0)) try { process.kill(p, 'SIGKILL'); } catch { /* fini */ } });
const pid = (mb: string, nom: string) => { const p = Number(readFileSync(join(mb, `pid-${nom}`), 'utf8').trim()); tues.push(p); return p; };

describe('banc-mini-blue : aucun processus sous racine/runs après un banc (L960)', { timeout: 120_000 }, () => {
  it('ce que le banc laisse sous runs/ est arrêté à sa fin, SIGKILL compris, et signalé par etat et recup ; un processus hors de runs/ vit encore', () => {
    const { depot, mb, sh } = banc('l960-fuite-');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', BANC_QUI_FUIT, 'court').status).toBe(0);
    const a = sh('attendre');
    expect(a.status).toBe(0); // une fuite est signalée, elle ne rend pas le banc rouge
    const serveur = pid(mb, 'serveur'), tenace = pid(mb, 'tenace'), hors = pid(mb, 'hors');
    expect([serveur, tenace].filter(vivant)).toEqual([]);
    expect(vivant(hors)).toBe(true);
    const runs = join(mb, 'racine', 'runs');
    expect(a.stdout).toContain('processus laissés par le banc (L960) :');
    expect(a.stdout).toMatch(new RegExp(`⚠ FUITE — fin du banc : \\d+ processus vivant\\(s\\) sous ${runs}, arrêté\\(s\\) : .*${serveur} \\(sleep 401\\)`));
    expect(a.stdout).toContain(`${tenace} (sleep 402)`); // bash -c exécute sa dernière commande à sa place : sleep 402 ignore SIGTERM, tué par SIGKILL
    expect(a.stdout).not.toContain('ENCORE VIVANT');
    expect(sh('etat').stdout).toMatch(/recupere=oui[\s\S]*⚠ FUITE — fin du banc : /);
  });

  it('un reste d\'un banc précédent sous runs/ est arrêté avant le banc ; un banc sans fuite ne dit rien', () => {
    const { t, depot, mb, sh } = banc('l960-avant-');
    const vieux = join(mb, 'racine', 'runs', 'vieux', 'c2'); mkdirSync(vieux, { recursive: true });
    // lancé par un shell qui sort aussitôt (comme un serveur d'un banc interrompu) : jamais l'enfant du test, qui le laisserait zombie
    const reste = { pid: Number(execFileSync('bash', ['-c', '(exec setsid nohup sleep 404) >/dev/null 2>&1 </dev/null & echo $!'], { cwd: vieux, encoding: 'utf8' }).trim()) };
    tues.push(reste.pid);
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'echo "verdict : vert"', 'court').status).toBe(0);
    const a = sh('attendre');
    expect(a.status).toBe(0);
    expect(vivant(reste.pid)).toBe(false);
    const [job] = readdirSync(join(t, 'jobs'));
    expect(readFileSync(join(t, 'echange', job, 'distant.log'), 'utf8')).toMatch(new RegExp(`FUITE — avant le banc, reste d'un banc précédent : 1 processus vivant\\(s\\) sous .*, arrêté\\(s\\) : ${reste.pid} \\(sleep 404\\)`));
    expect(a.stdout).not.toMatch(/FUITE/); // la fin de ce banc-ci n'a rien laissé
    expect(sh('etat').stdout).not.toMatch(/⚠/);
  });
});
