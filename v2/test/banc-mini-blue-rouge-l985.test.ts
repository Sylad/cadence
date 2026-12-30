// L985 (vécu du 01-12 : banc complet sur mini-blue, court rouge à 14 h 33, séquence r1 rouge vers 17 h, vu à 17 h 28) : un rouge écrit dans
// run.log se voit tout de suite. `etat` montre chaque ligne « ROUGE — » ou « SAUTÉ — » avec le chemin du rapport ; `attendre` rend la main
// (code 7) dès qu'un rouge définitif paraît, puis, relancé, ramène le banc à sa fin et sort encore non nul. Transport local, commande de
// fumée à la place du banc : aucun modèle lancé.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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
  const sh = (...a: string[]) => spawnSync('bash', [SCRIPT, ...a], { env, encoding: 'utf8', timeout: 60_000 });
  return { t, depot, racine, sh };
}

/** Le court rouge du banc complet, puis l'arrêt (L985) ; le banc vit encore quelques secondes (statut) avant de finir en code 1. */
const COURT_ROUGE = `mkdir -p "$BENCH_ROOT/rapports"
echo '# Banc — ROUGE' > "$BENCH_ROOT/rapports/p1-court.md"
echo "banc complet : court, puis séquence(s) s1, s2"
echo "ROUGE — 9300 s — rapport : $BENCH_ROOT/rapports/p1-court.md"
echo "SAUTÉ — banc complet arrêté, verdict définitivement rouge (court rouge) : séquences non jouées : s1, s2"
sleep 8
echo "banc : dernier passage p1"
exit 1`;

/** Attend (au plus 20 s) que `etat` montre la ligne ROUGE du banc encore en cours. */
function etatAvecRouge(sh: ReturnType<typeof banc>['sh']): string {
  for (let i = 0; i < 200; i++) {
    const e = sh('etat').stdout;
    if (/ROUGE — /.test(e)) return e;
    execFileSync('sleep', ['0.1']);
  }
  return sh('etat').stdout;
}

describe('banc-mini-blue : un rouge se voit dès qu\'il est écrit (L985)', () => {
  it('etat montre la ligne ROUGE de run.log, avec le chemin du rapport, pendant que le banc tourne', () => {
    const { depot, sh } = banc('l985-etat-');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', COURT_ROUGE, 'complet').status).toBe(0);
    const e = etatAvecRouge(sh);
    expect(e).toMatch(/etat=en cours/);
    expect(e).toMatch(/^ {4}⚠ ROUGE — 9300 s — rapport : \S+\/rapports\/p1-court\.md$/m);
    expect(e).toMatch(/^ {4}⚠ SAUTÉ — banc complet arrêté, verdict définitivement rouge \(court rouge\) : séquences non jouées : s1, s2$/m);
  });

  it('attendre sort non nul (7) dès le rouge, banc encore en cours ; relancé, il ramène le banc à sa fin, sort encore 7, et etat montre le rapport ramené', () => {
    const { t, depot, racine, sh } = banc('l985-attendre-');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', COURT_ROUGE, 'complet').status).toBe(0);
    const a = sh('attendre');
    expect(a.status).toBe(7);
    expect(a.stdout).toMatch(/ROUGE définitif sur \S+-complet :/);
    expect(a.stdout).toMatch(/⚠ ROUGE — 9300 s — rapport : \S+\/rapports\/p1-court\.md/);
    expect(a.stderr).toMatch(/rouge définitif sur .*banc-mini-blue\.sh attendre/);
    const [job] = readdirSync(join(t, 'jobs'));
    expect(existsSync(join(t, 'jobs', job, 'recupere'))).toBe(false); // rendu la main avant la fin : rien encore ramené
    expect(sh('etat').stdout).toMatch(/etat=en cours/);

    const b = sh('attendre'); // le rouge déjà montré n'arrête plus : attente jusqu'à la fin, puis recup
    expect(b.status).toBe(7);
    expect(b.stdout).toContain('fini rc=1');
    expect(b.stdout).toContain(`⚠ ROUGE — 9300 s — rapport : ${join(t, 'mb', 'racine', 'rapports', 'p1-court.md')} (ici : ${join(racine, 'rapports', 'p1-court.md')})`);
    expect(existsSync(join(racine, 'rapports', 'p1-court.md'))).toBe(true);
    expect(sh('etat').stdout).toMatch(/recupere=oui[\s\S]*⚠ ROUGE — 9300 s[\s\S]*⚠ SAUTÉ — banc complet arrêté/);
    expect(sh('attendre').status).toBe(0); // plus rien en cours ni à ramener
  });

  it('un banc vert sans ligne ROUGE : attendre va au bout et sort 0, etat ne montre aucun ⚠', () => {
    const { depot, sh } = banc('l985-vert-');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'echo "VERT — 12 s — rapport : x.md"', 'court').status).toBe(0);
    const a = sh('attendre');
    expect(a.status).toBe(0);
    expect(a.stdout).toContain('fini rc=0');
    expect(sh('etat').stdout).not.toContain('⚠');
  });
});
