// L1059 : second relecteur externe optionnel. Une commande déclarée sous review.second de cadence.yaml relit, en parallèle de la revue et sur le même
// brief, les lots visibles et la 1re passe des lots à logique d'états ; jamais au-delà de la 2e passe, jamais sur un lot de doc ou de plan seul ;
// au plus `cap` relectures par fenêtre glissante, au-delà la revue seule suffit et la sortie le dit. Clé absente : aucun appel, rien ne change.
// Critères tirés de la fiche du lot (raf show L1059) : chaque test compte les appels réels d'une commande factice, pas une décision interne.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import { validateConfig } from '../src/config/config-set.js';
import { lireRevue } from '../scripts/revue-conseillee.mjs';
import { lireJournal } from '../scripts/journal-relectures.mjs';
import { cleanupTempDirs, gitRepo, lancer, tempDir } from './helpers.js';

afterEach(cleanupTempDirs);

const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' });
const PLAN = (champs = '') => `version: 1\nproject: x\nprefix: L\nlots:\n  - id: L1\n    title: T\n    status: doing\n${champs}`;
/** La commande factice : elle ajoute son entrée standard (le brief) au journal d'appels du dossier de test et écrit un rapport. */
const COMMANDE = 'cat >> "$APPELS"; echo "--- $CADENCE_RELECTURE_LOT" >> "$APPELS"; echo "rapport du second relecteur"';

/** Un dépôt avec plan, cadence.yaml et un commit du lot L1 sur `fichiers` ; le brief de la revue écrit hors du dépôt. */
function depot(o: { yaml?: string; plan?: string; fichiers?: Record<string, string> } = {}) {
  const d = gitRepo();
  mkdirSync(join(d, '.cadence'));
  writeFileSync(join(d, '.cadence/raf.yaml'), o.plan ?? PLAN());
  writeFileSync(join(d, 'cadence.yaml'), o.yaml ?? `review:\n  second:\n    command: '${COMMANDE}'\n    statePaths: [src/etats/]\n`);
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'init');
  for (const [f, t] of Object.entries(o.fichiers ?? { 'src/a.ts': 'x\n' })) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), t); }
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'feat(L1): travail');
  const hors = tempDir();
  const brief = join(hors, 'brief-L1.md');
  writeFileSync(brief, 'BRIEF DE LA REVUE DE L1\n');
  return { d, hors, brief, home: join(hors, 'home'), appels: join(hors, 'appels.txt') };
}

async function relecture(r: ReturnType<typeof depot>, extra: string[] = [], now = new Date('2026-12-04T10:00:00Z')) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(['relecture', 'L1', '--brief', r.brief, ...extra], {
    cwd: r.d, env: { ...process.env, RAF_TODAY: '2026-12-04', CADENCE_HOME: r.home, APPELS: r.appels }, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now,
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const appels = (r: ReturnType<typeof depot>) => (existsSync(r.appels) ? readFileSync(r.appels, 'utf8').split('\n').filter((l) => l.startsWith('--- ')).length : 0);

describe('L1059 : second relecteur externe optionnel', () => {
  it('clé review.second absente : aucun appel, la sortie le dit, rien n\'est écrit', async () => {
    const r = depot({ yaml: 'docs: {}\n', plan: PLAN('    visible: true\n') });
    const s = await relecture(r);
    expect(s.code).toBe(0);
    expect(appels(r)).toBe(0);
    expect(s.out).toContain('second relecteur : non lancé — aucun second relecteur déclaré (review.second absent de cadence.yaml)');
    expect(existsSync(r.home)).toBe(false);
  });

  it('lot visible, 1re passe : appel avec le brief de la revue sur l\'entrée standard, rapport séparé', async () => {
    const r = depot({ plan: PLAN('    visible: true\n') });
    const s = await relecture(r);
    expect(s.code).toBe(0);
    expect(appels(r)).toBe(1);
    expect(readFileSync(r.appels, 'utf8')).toBe('BRIEF DE LA REVUE DE L1\n--- L1\n');
    const rapport = join(r.hors, 'brief-L1.second-relecteur.md');
    expect(readFileSync(rapport, 'utf8')).toBe('rapport du second relecteur\n');
    expect(s.out).toContain('second relecteur : lancé — lot visible, passe 1 (1/8 en 5 h)');
    expect(s.out).toContain(`second relecteur : rapport dans ${rapport}`);
  });

  it('lot de doc seul, ou de plan seul : aucun appel, la raison est dite', async () => {
    const doc = depot({ plan: PLAN('    visible: true\n'), fichiers: { 'docs/guide.md': 'x\n', 'README.md': 'y\n', 'changelog.d/L1.md': '### Added\n' } });
    expect((await relecture(doc)).out).toContain('non lancé — lot de doc seul');
    expect(appels(doc)).toBe(0);
    const plan = depot({ plan: PLAN('    visible: true\n'), fichiers: { '.cadence/demandes/D-1.json': '{}\n' } });
    expect((await relecture(plan)).out).toContain('non lancé — lot de plan seul');
    expect(appels(plan)).toBe(0);
  });

  it('3e passe : aucun appel, même sur un lot visible (--passe, ou compté au journal des passes du lot)', async () => {
    const r = depot({ plan: PLAN('    visible: true\n') });
    expect((await relecture(r, ['--passe', '3'])).out).toContain('non lancé — passe 3 : jamais au-delà de la 2e passe');
    expect(appels(r)).toBe(0);
    const c = depot({ plan: PLAN('    visible: true\n') });
    await relecture(c); await relecture(c);
    expect(appels(c)).toBe(2);
    expect((await relecture(c)).out).toContain('non lancé — passe 3');
    expect(appels(c)).toBe(2);
  });

  it('lot à logique d\'états (statePaths) : relu à la 1re passe seulement ; un lot ni visible ni à états n\'est pas relu', async () => {
    const e = depot({ fichiers: { 'src/etats/machine.ts': 'x\n' } });
    expect((await relecture(e)).out).toContain('lancé — lot à logique d\'états');
    expect((await relecture(e)).out).toContain('non lancé — lot à logique d\'états non visible, passe 2');
    expect(appels(e)).toBe(1);
    const n = depot();
    expect((await relecture(n)).out).toContain('non lancé — lot ni visible ni à logique d\'états');
    expect(appels(n)).toBe(0);
  });

  it('plafond atteint dans la fenêtre glissante : aucun appel et la sortie le dit ; hors fenêtre, il relance', async () => {
    const r = depot({ plan: PLAN('    visible: true\n'), yaml: `review:\n  second:\n    command: '${COMMANDE}'\n    cap: 2\n    windowHours: 5\n` });
    const t = (h: number) => new Date(Date.parse('2026-12-04T10:00:00Z') + h * 3_600_000);
    await relecture(r, ['--passe', '1'], t(0)); await relecture(r, ['--passe', '1'], t(1));
    expect(appels(r)).toBe(2);
    const s = await relecture(r, ['--passe', '1'], t(2));
    expect(s.code).toBe(0);
    expect(s.out).toContain('second relecteur : non lancé — plafond atteint (2 relectures sur 2 en 5 h) : la revue seule suffit');
    expect(appels(r)).toBe(2);
    // 5 h après la première, elle sort de la fenêtre : une place se libère
    expect((await relecture(r, ['--passe', '1'], t(5.5))).out).toContain('lancé — lot visible, passe 1 (2/2 en 5 h)');
    expect(appels(r)).toBe(3);
  });

  it('relecteur indisponible (code non nul, limite d\'usage) : code 0, le lot n\'est pas bloqué, l\'échec ne compte pas au plafond', async () => {
    const r = depot({ plan: PLAN('    visible: true\n'), yaml: "review:\n  second:\n    command: 'echo limite atteinte >&2; exit 3'\n    cap: 1\n" });
    const s = await relecture(r, ['--passe', '1']);
    expect(s.code).toBe(0);
    expect(s.out).toContain('second relecteur indisponible (code 3 : limite atteinte) : la revue seule suffit, le lot n\'est pas bloqué');
    expect((await relecture(r, ['--passe', '1'])).out).toContain('lancé — lot visible');
  });

  /** Les processus vivants dont la ligne de commande contient `marque` (ps : Linux et macOS). */
  const vivants = (marque: string) => spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes(marque) && !l.includes('ps -eo'));
  /**
   * Vrai si un processus du groupe `pgid` tourne encore. Un zombie (état Z, ou X) est mort, comme pour isRunning (L579) : il attend seulement d'être récolté. Sous un
   * « subreaper » qui ne récolte pas ses orphelins (la porte de cadence, ou node quand il en est un), sleep et cat tués restent zombies
   * dans le groupe, et `kill(-pgid, 0)` les comptait comme vivants (rouge à la porte, vert en local).
   */
  const groupeVivant = (pgid: number) => spawnSync('ps', ['-eo', 'pgid=,stat='], { encoding: 'utf8' }).stdout.split('\n')
    .map((l) => l.trim().split(/\s+/))
    .some(([g, etat]) => g === String(pgid) && etat !== undefined && !/^[ZX]/.test(etat));

  it('délai dépassé : le relecteur meurt avec ses fils (tube), la sortie dit « délai dépassé » et la durée, et il compte au plafond', async () => {
    // Un relecteur lancé par un tube : sh, sleep et cat. Avant L1059 r2, spawnSync ne tuait que sh au délai ; sleep et cat lui survivaient.
    const marque = `sleep 37.${process.pid % 1000}`;
    const r = depot({ plan: PLAN('    visible: true\n'), yaml: `review:\n  second:\n    command: 'echo $$ > "$APPELS.pgid"; ${marque} | cat'\n    cap: 1\n    timeoutMinutes: 0.02\n` });
    const debut = Date.now();
    const s = await relecture(r, ['--passe', '1']);
    expect(Date.now() - debut).toBeLessThan(10_000);
    expect(s.code).toBe(0);
    expect(s.out).toContain('second relecteur indisponible (délai dépassé : 1 s, arrêté avec ses fils) : la revue seule suffit, le lot n\'est pas bloqué, compté au plafond');
    const pgid = Number(readFileSync(`${r.appels}.pgid`, 'utf8'));
    expect(groupeVivant(pgid)).toBe(false);
    expect(vivants(marque)).toEqual([]);
    // il a consommé tout le délai sur le forfait : la relecture suivante trouve le plafond atteint
    expect((await relecture(r, ['--passe', '1'])).out).toContain('non lancé — plafond atteint (1 relectures sur 1 en 5 h)');
  });

  it('à la sortie normale de sh, un fils resté en fond est tué lui aussi : aucun processus du relecteur ne survit à la relecture', async () => {
    const marque = `sleep 38.${process.pid % 1000}`;
    const r = depot({ plan: PLAN('    visible: true\n'), yaml: `review:\n  second:\n    command: '${marque} >/dev/null 2>&1 & echo rapport'\n` });
    expect((await relecture(r)).out).toContain('second relecteur : rapport dans');
    expect(vivants(marque)).toEqual([]);
  });

  it('sortie standard vide : aucun rapport annoncé ; un rapport écrit par le relecteur dans CADENCE_RELECTURE_RAPPORT est gardé', async () => {
    const muet = depot({ plan: PLAN('    visible: true\n'), yaml: "review:\n  second:\n    command: 'cat >/dev/null'\n" });
    const rapport = join(muet.hors, 'brief-L1.second-relecteur.md');
    const s = await relecture(muet);
    expect(s.out).toContain('second relecteur : aucun rapport (sortie standard vide, CADENCE_RELECTURE_RAPPORT non écrit)');
    expect(s.out).not.toContain('rapport dans');
    expect(existsSync(rapport)).toBe(false);
    // un rapport d'une passe d'avant, au même chemin, n'est pas annoncé comme celui de cette passe
    writeFileSync(rapport, 'rapport de la passe 1\n');
    expect((await relecture(muet)).out).toContain('aucun rapport');
    const auteur = depot({ plan: PLAN('    visible: true\n'), yaml: "review:\n  second:\n    command: 'echo écrit par le relecteur > \"$CADENCE_RELECTURE_RAPPORT\"'\n" });
    expect((await relecture(auteur)).out).toContain(`second relecteur : rapport dans ${join(auteur.hors, 'brief-L1.second-relecteur.md')}`);
    expect(readFileSync(join(auteur.hors, 'brief-L1.second-relecteur.md'), 'utf8')).toBe('écrit par le relecteur\n');
  });

  it('journal : des processus qui écrivent en même temps ne perdent aucune entrée (ajout atomique, sans fichier temporaire)', async () => {
    const fichier = join(tempDir(), 'home', 'relectures-secondes.jsonl');
    const module = pathToFileURL(join(import.meta.dirname, '..', 'scripts', 'journal-relectures.mjs')).href;
    const ecrivain = (n: number) => `import { ajouterAuJournal } from ${JSON.stringify(module)};
for (let i = 0; i < 100; i++) { ajouterAuJournal(${JSON.stringify(fichier)}, { id: 'p${n}-' + i, date: new Date().toISOString(), repo: '/d${n}', lot: 'L' + i, passe: 1, appel: true, raison: 'x'.repeat(200) });
  ajouterAuJournal(${JSON.stringify(fichier)}, { id: 'p${n}-' + i, fin: true, ok: i % 2 === 0 }); }`;
    const r = await Promise.all([0, 1, 2, 3, 4, 5].map((n) => lancer(process.execPath, ['--input-type=module', '-e', ecrivain(n)])));
    expect(r.map((x) => x.status)).toEqual([0, 0, 0, 0, 0, 0]);
    const lignes = lireJournal(fichier);
    expect(lignes).toHaveLength(600);
    expect(lignes.filter((l) => l.ok === true)).toHaveLength(300);
    expect(lignes.filter((l) => l.ok === false)).toHaveLength(300);
  });

  it('la clé se valide avec cadence.yaml : forme mal formée refusée, défauts 8 relectures en 5 h', async () => {
    expect(lireRevue({ second: { command: 'x' } }, 'c.yaml').second).toEqual({ command: 'x', statePaths: [], cap: 8, windowHours: 5, timeoutMinutes: 30 });
    expect(lireRevue({}, 'c.yaml').second).toBeUndefined();
    expect(() => lireRevue({ second: {} }, 'c.yaml')).toThrow('review.second.command');
    expect(() => lireRevue({ second: { command: 'x', cap: 0 } }, 'c.yaml')).toThrow('review.second.cap');
    expect(() => lireRevue({ second: { command: 'x', outil: 'y' } }, 'c.yaml')).toThrow('review.second.outil inconnu');
    const d = tempDir();
    writeFileSync(join(d, 'cadence.yaml'), 'review:\n  second:\n    command: x\n    statePaths: [../hors]\n');
    expect(() => validateConfig(join(d, 'cadence.yaml'), d)).toThrow('review.second.statePaths');
  });
});
