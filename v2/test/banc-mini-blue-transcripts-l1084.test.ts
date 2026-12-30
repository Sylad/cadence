// L1084 (proposé par L1082 le 07-12 : le rôle de la porte dans la séquence aether-b68-court n'a pas pu être tranché, seuls patchs, captures et fichiers
// d'étape revenaient de mini-blue) : chaque passage ramené porte les sessions de Claude Code de ses bras et de ses juges, dans
// eval/<passage>/transcripts/{bras,juges} (zone certaine : une session de juge cite les tests cachés)/<cwd relatif>/<session>.jsonl, avec un index sessions.tsv. Une réception coupée ou illisible n'est jamais
// prise pour « rien à ramener ». Transport local, commande de fumée à la place du banc : aucun modèle lancé, sessions écrites à la main.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dossierTemp } from './temp.js';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue.sh');
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();

function banc(prefixe: string) {
  const t = dossierTemp(prefixe), depot = join(t, 'cadence'), racine = join(t, 'bench-cadence'), claude = join(t, 'claude-mb');
  mkdirSync(join(depot, 'v2', 'src'), { recursive: true }); mkdirSync(join(depot, 'v2', 'briefs'));
  writeFileSync(join(depot, 'v2', 'src', 'a.ts'), '\n'); writeFileSync(join(depot, 'v2', 'briefs', 'b.md'), '\n');
  git(depot, 'init', '-q', '-b', 'main'); git(depot, 'add', '.'); git(depot, 'commit', '-qm', 'base');
  mkdirSync(racine); writeFileSync(join(racine, 'bras.yaml'), 'A: {}\n'); mkdirSync(join(t, 'echange'));
  const env = { ...process.env, BANC_MB_TRANSPORT: 'local', BANC_MB_ECHANGE: join(t, 'echange'), BANC_MB_JOBS: join(t, 'jobs'), BANC_MB_BASE: join(t, 'mb'),
    BENCH_ROOT: racine, BANC_MB_PAS: '0.1', BANC_MB_MARGE_S: '0.05', CLAUDE_CONFIG_DIR: claude }; // le ~/.claude de « mini-blue » : jamais celui de la machine des tests
  const sh = (...a: string[]) => spawnSync('bash', [SCRIPT, ...a], { env, encoding: 'utf8', timeout: 60_000 });
  return { t, depot, racine, claude, sh };
}

/** Un faux banc : écrit une session (première ligne sans cwd, puis une ligne avec cwd) dans le dossier de projet que Claude Code donnerait à <cwd>.
 * Le passage p1 a deux bras (dont a_b et a-b : même dossier de projet), un juge, un sous-agent ; leurres : le passage p1-prevol (même préfixe de
 * dossier de projet que p1), une session d'un banc précédent (datée de 2000), un cwd qui sort du passage par « .. », une autre racine. */
const FAUX_BANC = String.raw`set -e
P=$CLAUDE_CONFIG_DIR/projects
session() { # session <cwd> <id> [<date>]
  local d; d=$P/$(printf '%s' "$1" | sed 's/[^A-Za-z0-9]/-/g'); mkdir -p "$d"
  printf '{"type":"summary"}\n{"type":"user","cwd":"%s","sessionId":"%s","message":{"content":"bonjour"}}\n' "$1" "$2" > "$d/$2.jsonl"
  [ $# -lt 3 ] || touch -d "$3" "$d/$2.jsonl"
}
R=$BENCH_ROOT
mkdir -p "$R/runs/p1/b1/c1" "$R/runs/p1/b1/c2" "$R/runs/p1/a_b/c1" "$R/runs/p1/a-b/c1" "$R/eval/p1/b1/ordre-1" "$R/runs/p1-prevol/b1/c1"
session "$R/runs/p1/b1/c1" s-bras-c1
session "$R/runs/p1/b1/c2" s-bras-c2
d=$P/$(printf '%s' "$R/runs/p1/b1/c1" | sed 's/[^A-Za-z0-9]/-/g'); mkdir -p "$d/s-bras-c1/subagents"; echo '{"type":"assistant"}' > "$d/s-bras-c1/subagents/agent-1.jsonl"
session "$R/runs/p1/a_b/c1" s-souligne
session "$R/runs/p1/a-b/c1" s-tiret
session "$R/eval/p1/b1/ordre-1" s-juge
session "$R/runs/p1-prevol/b1/c1" s-prevol
session "$R/runs/p1/b1/c1" s-ancienne 2000-01-01
session "$R/runs/p1/../../secrets" s-evadee
session "/ailleurs/runs/p1/b1/c1" s-ailleurs
echo '{"resultat":1}' > "$R/runs/p1/b1/resultat.json"
echo "VERT — 12 s — rapport : x.md"`;

const lire = (f: string) => readFileSync(f, 'utf8');

describe('banc-mini-blue : les sessions des bras et des juges reviennent avec chaque passage (L1084)', () => {
  it('chaque session lancée dans le passage revient sous transcripts/bras ou transcripts/juges, à son cwd ; aucun leurre ; index et compte', () => {
    const { racine, depot, sh } = banc('l1084-ramene-');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', FAUX_BANC, 'court').status).toBe(0);
    const a = sh('attendre');
    expect(a.status, a.stderr).toBe(0);
    const tr = join(racine, 'eval', 'p1', 'transcripts');
    expect(existsSync(join(tr, 'bras', 'b1', 'c1', 's-bras-c1.jsonl'))).toBe(true);
    expect(lire(join(tr, 'bras', 'b1', 'c1', 's-bras-c1', 'subagents', 'agent-1.jsonl'))).toContain('assistant'); // sous-agents compris
    expect(existsSync(join(tr, 'bras', 'b1', 'c2', 's-bras-c2.jsonl'))).toBe(true);
    expect(existsSync(join(tr, 'juges', 'b1', 'ordre-1', 's-juge.jsonl'))).toBe(true);
    // a_b et a-b partagent un dossier de projet : chaque session va au cwd qu'elle a écrit
    expect(readdirSync(join(tr, 'bras', 'a_b', 'c1'))).toEqual(['s-souligne.jsonl']);
    expect(readdirSync(join(tr, 'bras', 'a-b', 'c1'))).toEqual(['s-tiret.jsonl']);
    // p1-prevol partage le préfixe du dossier de projet de p1 : sa session va à son propre passage, jamais à p1
    expect(readdirSync(join(racine, 'eval', 'p1-prevol', 'transcripts', 'bras', 'b1', 'c1'))).toEqual(['s-prevol.jsonl']);
    expect(lire(join(tr, 'sessions.tsv'))).toBe([
      's-bras-c1\tbras\tb1/c1', 's-bras-c2\tbras\tb1/c2', 's-juge\tjuges\tb1/ordre-1', 's-souligne\tbras\ta_b/c1', 's-tiret\tbras\ta-b/c1'].map((l) => `${l}\n`).join(''));
    const tout = execFileSync('find', [racine, '-name', '*.jsonl'], { encoding: 'utf8' });
    for (const leurre of ['s-ancienne', 's-evadee', 's-ailleurs']) expect(tout).not.toContain(leurre);
    expect(a.stdout).toMatch(/fini rc=0 ; 0 ligne\(s\) d'historique ajoutée\(s\) ; 6 session\(s\) de bras et de juges dans eval\/<passage>\/transcripts\//);
    const [job] = readdirSync(join(racine, '..', 'jobs'));
    expect(lire(join(racine, '..', 'jobs', job, 'recupere'))).toMatch(/^transcripts=6$/m);
  });

  it('un passage sans session (claude absent du dossier de config) revient sans dossier transcripts, recup dit 0', () => {
    const { racine, depot, sh } = banc('l1084-sans-');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'mkdir -p "$BENCH_ROOT/runs/p2/b1" && echo fin', 'court').status).toBe(0);
    const a = sh('attendre');
    expect(a.status, a.stderr).toBe(0);
    expect(existsSync(join(racine, 'runs', 'p2'))).toBe(true);
    expect(existsSync(join(racine, 'eval', 'p2'))).toBe(false);
    expect(a.stdout).toContain('; 0 session(s) de bras et de juges');
  });

  it('retour écrit là-bas mais reçu en échec, puis reçu corrompu : rien marqué ramené, code 5, message vrai ; la reprise ramène tout', () => {
    const { t, racine, depot, sh } = banc('l1084-coupe-');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', FAUX_BANC, 'court').status).toBe(0);
    const [job] = readdirSync(join(t, 'jobs')), retour = join(t, 'echange', job, 'retour.tar.gz');
    for (let i = 0; i < 200 && !/etat=fini/.test(sh('etat').stdout); i++) execFileSync('sleep', ['0.1']);
    expect(sh('etat').stdout).toMatch(/etat=fini rc=0/);
    const octets = statSync(retour).size;

    chmodSync(retour, 0o000); // la réception échoue alors que mini-blue répond et que le retour existe
    const coupe = sh('recup');
    chmodSync(retour, 0o644);
    expect(coupe.status).toBe(5);
    expect(coupe.stderr).toContain(`banc-mini-blue : ${job} fini, retour de ${octets} octets écrit sur mini-blue mais reçu incomplet (réseau coupé ?) : rien ramené, relancer banc-mini-blue.sh recup`);
    expect(coupe.stdout).not.toContain('rien à ramener');
    expect(existsSync(join(t, 'jobs', job, 'recupere'))).toBe(false);
    expect(existsSync(join(racine, 'runs', 'p1'))).toBe(false);

    const brut = readFileSync(retour), fd = openSync(retour, 'r+'); // même taille, contenu abîmé au milieu : archive illisible
    writeSync(fd, Buffer.alloc(64, 0x41), 0, 64, Math.floor(octets / 2)); closeSync(fd);
    const abime = sh('recup');
    expect(abime.status).toBe(5);
    expect(abime.stderr).toContain('reçu incomplet');
    expect(existsSync(join(t, 'jobs', job, 'recupere'))).toBe(false);
    writeFileSync(retour, brut);

    const reprise = sh('recup');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(existsSync(join(racine, 'eval', 'p1', 'transcripts', 'juges', 'b1', 'ordre-1', 's-juge.jsonl'))).toBe(true);
    expect(lire(join(t, 'jobs', job, 'recupere'))).toMatch(/^transcripts=6$/m);
    expect(sh('recup').stdout).toContain('aucun banc fini à ramener'); // ramené une fois, jamais deux
  });
});
