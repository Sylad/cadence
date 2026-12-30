// Revue de L1084 (11-12) : chaque défaut a son scénario. Le retour d'un banc joué n'est jamais perdu ni faussé : archive impossible là-bas
// (disque plein) réécrite sous verrou, même quand le ssh tombe pendant la réécriture ; fin.txt vide ou non écrit ; session illisible signalée ;
// passage de même nom venu d'un autre banc ; copie interrompue ; trace de refus périmée ; compte d'historique après reprise ; place manquante
// ici ; deux recup à la fois. Transport local, ou faux ssh/scp (même machine) pour la coupure ; commande de fumée, aucun modèle lancé.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dossierTemp } from './temp.js';

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue.sh');
const DISTANT = join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue-distant.sh');
const TAR = execFileSync('bash', ['-c', 'command -v tar'], { encoding: 'utf8' }).trim();
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();
const lire = (f: string) => readFileSync(f, 'utf8');
const attendreMs = (ms: number) => execFileSync('sleep', [String(ms / 1000)]);

/** Faux ssh : joue la commande ici ; « powershell … banc-mini-blue-lance.ps1 » détache (banc, ou réécriture du retour : verbe archive).
 * Le fichier $FAUX_COUPE présent, le suivi de la réécriture (« suivre ») rend 255 (réseau tombé) pendant que la réécriture détachée continue.
 * 4e revue : $FAUX_MEURT, la réécriture n'est PAS détachée et meurt avec la session, en plein tar (ssh rend 255) ; $FAUX_MUET, le lanceur
 * dit avoir lancé et rien ne tourne ; $FAUX_PS1_ECHEC, le lanceur échoue (code 1). Faux scp : « hôte:mini-blue-banc/… » est le dossier d'échange ; $FAUX_PLEIN_ICI présent, la réception écrit
 * 100 octets puis « No space left on device ». Faux tar : $FAUX_PLEIN_LA, l'archive du retour ne s'écrit pas ; $FAUX_LENT, elle met 2 s ;
 * $FAUX_PLEIN_X, l'extraction locale échoue (disque plein). 3e revue : $FAUX_TAR_COPIE (« <code> <message> ») : la copie des passages
 * (tar -cf -) se fait, puis tar dit le message et rend le code (1 fichier modifié pendant la lecture, 2 fichier illisible) ;
 * $FAUX_TAR_ARCHIVE (même forme) : pareil pour l'archive du retour ; avec $FAUX_TAR_CASSE, l'archive écrite ne se relit pas.
 * Un claude factice (jamais lancé : prérequis du banc sans --commande). */
function outils(bin: string) {
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'ssh'), String.raw`#!/usr/bin/env bash
echo "ssh $*" >> "$FAUX_JOURNAL"
while [ $# -gt 0 ]; do case $1 in -n) shift ;; -o) shift 2 ;; *) break ;; esac; done
shift
cmd=$1
case $cmd in
  "wsl -d "*" -- "*) cmd=${'$'}{cmd#*-- } ;;
  powershell*) # le lanceur : <distro> <script> <job> [<verbe> <jeton>] ; il détache (Win32_Process.Create), sauf marque contraire
    set -- ${'$'}{cmd#*banc-mini-blue-lance.ps1 }; s=$2; j=$3; v=${'$'}{4:-lance}
    if [ "$v" = archive ] && [ -f "$FAUX_PS1_ECHEC" ]; then echo "banc-mini-blue-lance : echec Win32_Process.Create (8)"; exit 1; fi
    if [ "$v" = archive ] && [ -f "$FAUX_MUET" ]; then exit 0; fi # lancement rendu réussi, rien ne tourne
    if [ "$v" = archive ] && [ -f "$FAUX_MEURT" ]; then # PAS détachée : la réécriture meurt avec la session, en plein tar
      setsid bash "$s" archive "$j" ${'$'}{5:-} </dev/null >/dev/null 2>&1 9>&- & p=$!
      for _ in $(seq 1 80); do ls "$j"/retour.tar.gz.tmp.* >/dev/null 2>&1 && break; sleep 0.1; done
      kill -KILL -- "-$p"; echo "client_loop: send disconnect: Broken pipe" >&2; exit 255
    fi
    setsid nohup bash "$s" "$v" "$j" ${'$'}{5:-} </dev/null >/dev/null 2>&1 8>&- 9>&- & exit 0 ;;
esac
if [ -f "$FAUX_COUPE" ] && [[ $cmd == *" suivre "* ]]; then # le réseau tombe pendant le suivi : la réécriture, détachée, continue
  sleep 0.3; echo "client_loop: send disconnect: Broken pipe" >&2; exit 255
fi
bash -c "$cmd" 9>&-
`, { mode: 0o755 });
  writeFileSync(join(bin, 'scp'), String.raw`#!/usr/bin/env bash
echo "scp $*" >> "$FAUX_JOURNAL"
a=(); while [ $# -gt 0 ]; do case $1 in -q|-r) shift ;; -o) shift 2 ;; *) a+=("$1"); shift ;; esac; done
lieu() { local x=$1; if [[ $x == *:* ]]; then x=${'$'}{x#*:}; x=$FAUX_ECHANGE/${'$'}{x#mini-blue-banc/}; fi; printf '%s' "$x"; }
s=$(lieu "${'$'}{a[0]}"); d=$(lieu "${'$'}{a[1]}")
if [ -f "$FAUX_PLEIN_ICI" ] && [[ ${'$'}{a[0]} == *:* ]]; then head -c 100 "$s" > "$d"; echo "scp: $d: No space left on device" >&2; exit 1; fi
cp -r "$s" "$d"
`, { mode: 0o755 });
  writeFileSync(join(bin, 'tar'), `#!/usr/bin/env bash
case "$* " in "-czf "*retour.tar.gz.tmp*)
  if [ -f "$FAUX_PLEIN_LA" ]; then echo "tar: retour.tar.gz.tmp: Wrote only 4096 of 10240 bytes: No space left on device" >&2; exit 2; fi
  if [ -f "$FAUX_LENT" ]; then echo "à moitié écrite" > "$2"; sleep 2; fi
  if [ -f "$FAUX_TAR_ARCHIVE" ]; then
    read -r c m < "$FAUX_TAR_ARCHIVE"; ${TAR} "$@"; if [ -f "$FAUX_TAR_CASSE" ]; then : > "$2"; fi
    echo "tar: $m" >&2; exit "$c"
  fi ;;
esac
if [ "$1" = -cf ] && [ -f "$FAUX_TAR_COPIE" ]; then read -r c m < "$FAUX_TAR_COPIE"; ${TAR} "$@"; echo "tar: $m" >&2; exit "$c"; fi
if [ "$1" = -xzf ] && [ -f "$FAUX_PLEIN_X" ]; then echo "tar: ./runs/p1: Cannot mkdir: No space left on device" >&2; exit 2; fi
exec ${TAR} "$@"
`, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude factice" >&2\nexit 1\n', { mode: 0o755 });
}

/** Le dépôt de « cadence » a un faux v2/bin/cadence2.js : `bench complet <passage> [--refus]` écrit le passage, et pose complet-refus.txt
 * (--refus) ou le retire (le banc a mesuré), comme le vrai banc complet (L804). 5e revue : --tue, le banc est tué en plein jeu (tout son
 * groupe de processus, comme un WSL redémarré) sans avoir ni refusé ni mesuré ; --refus-tue, tué juste après avoir écrit son refus. */
function banc(prefixe: string, transport: 'local' | 'ssh' = 'local') {
  const t = dossierTemp(prefixe), depot = join(t, 'cadence'), racine = join(t, 'bench-cadence'), claude = join(t, 'claude-mb'), echange = join(t, 'echange');
  for (const [f, c] of Object.entries({
    'v2/src/a.ts': '\n', 'v2/briefs/b.md': '\n',
    'v2/bin/cadence2.js': `const fs = require('fs'), p = require('path'); const [, , , niveau, nom, refus] = process.argv; const R = process.env.BENCH_ROOT;
fs.mkdirSync(p.join(R, 'runs', nom, 'b1'), { recursive: true }); fs.writeFileSync(p.join(R, 'runs', nom, 'b1', 'resultat.json'), '{"' + nom + '":1}\\n');
if (refus === '--refus' || refus === '--refus-tue') fs.writeFileSync(p.join(R, 'complet-refus.txt'), '2026-12-11T10:00:00.000Z\\nrefusé ' + nom + '\\n');
else if (refus !== '--tue') fs.rmSync(p.join(R, 'complet-refus.txt'), { force: true });
if (refus === '--tue' || refus === '--refus-tue') process.kill(0, 'SIGKILL'); // tout le groupe du banc détaché : WSL tué en plein jeu
console.log('banc ' + niveau + ' ' + nom + (refus ? ' refusé' : ' mesuré'));\n`,
  })) { mkdirSync(join(depot, f, '..'), { recursive: true }); writeFileSync(join(depot, f), c); }
  git(depot, 'init', '-q', '-b', 'main'); git(depot, 'add', '.'); git(depot, 'commit', '-qm', 'base');
  mkdirSync(racine); writeFileSync(join(racine, 'bras.yaml'), 'A: {}\n'); mkdirSync(echange); mkdirSync(join(t, 'tmp'));
  const bin = join(t, 'bin'); outils(bin);
  const f = (n: string) => join(t, n);
  const env: Record<string, string> = { ...process.env as Record<string, string>, BANC_MB_TRANSPORT: transport, BANC_MB_JOBS: join(t, 'jobs'), BANC_MB_BASE: join(t, 'mb'),
    BENCH_ROOT: racine, BANC_MB_PAS: '0.1', BANC_MB_MARGE_S: '0.05', CLAUDE_CONFIG_DIR: claude, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, TMPDIR: join(t, 'tmp'),
    FAUX_JOURNAL: f('journal'), FAUX_ECHANGE: echange, FAUX_COUPE: f('coupe'), FAUX_PLEIN_ICI: f('plein-ici'), FAUX_PLEIN_LA: f('plein-la'),
    FAUX_LENT: f('lent'), FAUX_PLEIN_X: f('plein-x'), FAUX_TAR_COPIE: f('tar-copie'), FAUX_TAR_ARCHIVE: f('tar-archive'), FAUX_TAR_CASSE: f('tar-casse'),
    FAUX_MEURT: f('meurt'), FAUX_MUET: f('muet'), FAUX_PS1_ECHEC: f('ps1-echec') };
  if (transport === 'local') env.BANC_MB_ECHANGE = echange;
  else { env.MINI_BLUE_HOTE = 't@faux'; env.MINI_BLUE_ECHANGE_WSL = echange; }
  const sh = (...a: string[]) => spawnSync('bash', [SCRIPT, ...a], { env, encoding: 'utf8', timeout: 90_000 });
  const shEnv = (plus: Record<string, string>, ...a: string[]) => spawnSync('bash', [SCRIPT, ...a], { env: { ...env, ...plus }, encoding: 'utf8', timeout: 90_000 });
  const poser = (n: string, contenu = '') => writeFileSync(f(n), contenu);
  const lancer = (commande: string, ...args: string[]) => {
    const avant = new Set(existsSync(join(t, 'jobs')) ? readdirSync(join(t, 'jobs')) : []);
    const l = commande ? sh('lance', '--depot', depot, '--sans-construction', '--commande', commande, ...args) : sh('lance', '--depot', depot, '--sans-construction', ...args);
    expect(l.status, l.stderr).toBe(0);
    const lanceA = Math.floor(Date.now() / 1000);
    const job = readdirSync(join(t, 'jobs')).find((j) => !avant.has(j))!;
    const FINI = /etat=(fini|retour en échec)/; // 3e revue : joué sans fin.txt ni retour, le banc n'est plus « interrompu »
    for (let i = 0; i < 300 && !FINI.test(sh('etat').stdout.split('\n').find((x) => x.includes(job)) ?? ''); i++) attendreMs(100);
    expect(sh('etat').stdout.split('\n').find((x) => x.includes(job))).toMatch(FINI);
    while (Math.floor(Date.now() / 1000) === lanceA) attendreMs(50); // deux jobs ne partagent jamais leur seconde de lancement
    return job;
  };
  return { t, depot, racine, echange, env, sh, shEnv, poser, lancer, f, jobs: join(t, 'jobs') };
}

/** Un passage p1 : deux bras, un juge, un sous-agent (6 sessions), une ligne d'historique datée, une ligne de premier rouge. */
const FAUX_BANC = String.raw`set -e
P=$CLAUDE_CONFIG_DIR/projects
session() { local d; d=$P/$(printf '%s' "$1" | sed 's/[^A-Za-z0-9]/-/g'); mkdir -p "$d"
  printf '{"type":"summary"}\n{"type":"user","cwd":"%s","sessionId":"%s","message":{"content":"bonjour"}}\n' "$1" "$2" > "$d/$2.jsonl"; }
R=$BENCH_ROOT
mkdir -p "$R/runs/p1/b1/c1" "$R/runs/p1/b1/c2" "$R/runs/p1/a_b/c1" "$R/runs/p1/a-b/c1" "$R/eval/p1/b1/ordre-1"
session "$R/runs/p1/b1/c1" s-bras-c1; session "$R/runs/p1/b1/c2" s-bras-c2; session "$R/runs/p1/a_b/c1" s-souligne; session "$R/runs/p1/a-b/c1" s-tiret
session "$R/eval/p1/b1/ordre-1" s-juge
d=$P/$(printf '%s' "$R/runs/p1/b1/c1" | sed 's/[^A-Za-z0-9]/-/g'); mkdir -p "$d/s-bras-c1/subagents"; echo '{"type":"assistant"}' > "$d/s-bras-c1/subagents/agent-1.jsonl"
echo '{"resultat":1}' > "$R/runs/p1/b1/resultat.json"
echo '{"date":"2026-12-11T09:00:00.000Z","run":"p1"}' >> "$R/historique.jsonl"
echo '{"lancement":"2026-12-11T09:00:00Z","cause":"court rouge"}' >> "$R/premier-rouge.jsonl"
echo "VERT — 12 s"`;

const SESSIONS = ['s-bras-c1\tbras\tb1/c1', 's-bras-c2\tbras\tb1/c2', 's-juge\tjuges\tb1/ordre-1', 's-souligne\tbras\ta_b/c1', 's-tiret\tbras\ta-b/c1'].map((l) => `${l}\n`).join('');
const recupere = (jobs: string, job: string) => lire(join(jobs, job, 'recupere'));
/** 4e revue : ce qu'un disque plein dit de la place (retour préparé, place libre du dossier d'échange et du dossier temporaire) */
const PLACE = ' ; place : retour préparé \\d+ Ko, libre \\d+ Ko dans \\S+ et \\d+ Ko dans \\S+';
const restes = (d: string, debut: string) => readdirSync(d).filter((x) => x.startsWith(debut));
const parts = (d: string) => execFileSync('find', [d, '-name', '*.part-*'], { encoding: 'utf8' }).trim();

describe('revue L1084 (majeur) : retour non écrit là-bas, réécrit sous verrou, ssh coupé pendant la réécriture', () => {
  it('ssh tombé pendant « archive » : message vrai, rien marqué ; la relance attend la réécriture déjà partie et ramène un retour entier', () => {
    const { echange, racine, sh, poser, lancer, f, jobs, depot } = banc('l1084r-coupe-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    expect(lire(f('journal'))).toMatch(/ssh -n -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15 -o ServerAliveCountMax=4 t@faux/); // revue : plus de ssh pendu
    rmSync(join(echange, job, 'retour.tar.gz')); // le banc a fini, son archive n'a pas pu s'écrire (disque plein)
    expect(sh('etat').stdout).toContain('⚠ retour non écrit sur mini-blue (disque plein ?) : banc-mini-blue.sh recup le fait réécrire');
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court');
    expect(l.status).toBe(4); // un nouveau banc remplacerait la racine d'où le retour se réécrit
    expect(l.stderr).toContain(`${job} fini sur mini-blue mais son retour n'a pas pu y être écrit (disque plein ?) : rien lancé`);

    poser('coupe'); poser('lent');
    const coupe = sh('recup');
    expect(coupe.status).toBe(5);
    expect(coupe.stderr).toContain(`${job} fini, mini-blue injoignable pendant la réécriture de son retour : rien ramené ; une réécriture déjà partie là-bas finit seule, relancer banc-mini-blue.sh recup`);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    expect(existsSync(join(racine, 'runs', 'p1'))).toBe(false);

    rmSync(f('coupe')); // la réécriture orpheline tourne encore (tar lent) : la seconde attend son verrou, puis trouve l'archive écrite
    const reprise = sh('recup');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(lire(join(racine, 'eval', 'p1', 'transcripts', 'sessions.tsv'))).toBe(SESSIONS);
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
    expect(recupere(jobs, job)).toMatch(/^historique=1$/m);
    expect(readdirSync(join(echange, job)).filter((x) => x.includes('.tmp'))).toEqual([]); // aucune archive à moitié écrite laissée là-bas
    expect(lire(f('journal')).match(/ archive /g)?.length).toBe(2);
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court').status).toBe(0); // ramené : lance libre
  });

  it('deux « archive » à la fois sur le même job : un seul retour, entier, et les deux disent sa taille', () => {
    const { echange, sh, poser, lancer, env } = banc('l1084r-deux-archives-');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz')); poser('lent');
    const a = (): Promise<{ code: number | null; out: string }> => new Promise((ok) => {
      const p = spawn('bash', [join(echange, job, 'banc-mini-blue-distant.sh'), 'archive', join(echange, job)], { env }); let out = '';
      p.stdout.on('data', (d) => { out += String(d); }); p.on('close', (code) => ok({ code, out }));
    });
    return Promise.all([a(), a()]).then(([x, y]) => {
      const taille = readFileSync(join(echange, job, 'retour.tar.gz')).length;
      expect([x.code, y.code]).toEqual([0, 0]);
      expect([x.out.trim(), y.out.trim()]).toEqual([`retour=${taille}`, `retour=${taille}`]);
      expect(execFileSync(TAR, ['-tzf', join(echange, job, 'retour.tar.gz')], { encoding: 'utf8' })).toContain('./eval/p1/transcripts/sessions.tsv');
      expect(readdirSync(join(echange, job)).filter((x) => x.includes('.tmp'))).toEqual([]);
      expect(sh('recup').status).toBe(0);
    });
  });

  it('disque plein là-bas à l\'archive : retour=absent, lance refuse (4), recup dit la cause (4) ; la place faite, recup réécrit et ramène', () => {
    const { racine, sh, poser, lancer, f, jobs, depot } = banc('l1084r-plein-la-');
    poser('plein-la');
    const job = lancer(FAUX_BANC, 'court');
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court');
    expect(l.status).toBe(4);
    // 3e revue : la cause dite est celle de mini-blue, plus une supposition
    // 4e revue : un disque plein dit aussi la place prise et la place libre (PLACE)
    expect(l.stderr).toMatch(new RegExp(`${job} fini sur mini-blue mais son retour n'a pas pu y être écrit : archive \\(tar code 2\\) : tar: retour.tar.gz.tmp: Wrote only 4096 of 10240 bytes: No space left on device${PLACE} : rien lancé`));
    expect(sh('etat').stdout).toMatch(new RegExp(`⚠ retour non écrit sur mini-blue : archive \\(tar code 2\\) : tar: retour.tar.gz.tmp: Wrote only 4096 of 10240 bytes: No space left on device${PLACE} : banc-mini-blue.sh recup le fait réécrire`));
    const plein = sh('recup');
    expect(plein.status).toBe(4);
    expect(plein.stderr).toMatch(new RegExp(`${job} fini, retour non écrit sur mini-blue et sa réécriture impossible, disque plein sur mini-blue : archive : retour.tar.gz non écrit dans \\S+ \\(code 1\\) : archive \\(tar code 2\\) : tar: retour.tar.gz.tmp: Wrote only 4096 of 10240 bytes: No space left on device${PLACE} ; rien ramené, faire de la place sur mini-blue`));
    expect(plein.stderr).not.toContain('réécriture morte'); // aucun reste : rien n'en est dit
    expect(plein.stdout).not.toContain('rien à ramener');
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    rmSync(f('plein-la'));
    const reprise = sh('recup');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(existsSync(join(racine, 'eval', 'p1', 'transcripts', 'juges', 'b1', 'ordre-1', 's-juge.jsonl'))).toBe(true);
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
  });
});

describe('4e revue L1084 (majeur) : la réécriture du retour part détachée ; les restes d\'une réécriture morte sont retirés sous le verrou', () => {
  it('le lanceur détache aussi la réécriture : verbe et jeton passés à wsl.exe, « lance » par défaut ; recup l\'appelle avec archive et un jeton, sans rien envoyer', () => {
    const ps1 = lire(join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue-lance.ps1'));
    expect(ps1).toContain("param([string]$Distro, [string]$Script, [string]$Job, [string]$Verbe = 'lance', [string]$Jeton = '')");
    expect(ps1).toContain('"wsl.exe -d $Distro -- bash $Script $Verbe $Job $Jeton".TrimEnd()');
    const { echange, sh, lancer, f } = banc('l1084r4-lanceur-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz'));
    const avant = lire(f('journal')).split('\n').length;
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    const j = lire(f('journal')).split('\n').slice(avant - 1);
    const dossier = join(echange, job);
    expect(j.filter((l) => l.includes('powershell'))).toHaveLength(1);
    expect(j.find((l) => l.includes('powershell'))).toMatch(new RegExp(`banc-mini-blue-lance\\.ps1 Ubuntu-24\\.04 ${dossier}/banc-mini-blue-distant\\.sh ${dossier} archive (\\d+-\\d+)$`));
    const jeton = /archive (\d+-\d+)$/.exec(j.find((l) => l.includes('powershell'))!)![1];
    expect(j.some((l) => l.endsWith(`banc-mini-blue-distant.sh suivre ${dossier} ${jeton}`))).toBe(true); // le suivi lit le résultat de CE lancement
    expect(j.some((l) => l.startsWith('scp') && l.includes('lance.ps1'))).toBe(false); // rien envoyé sur un C: peut-être plein
    expect(j.some((l) => / archive /.test(l) && !l.includes('powershell'))).toBe(false); // plus jamais dans la session ssh
  });

  it('la session meurt pendant le tar (réécriture NON détachée) : archive et dossier temporaires restent ; le recup suivant les retire sous le verrou et ramène', () => {
    const { t, echange, racine, sh, poser, lancer, f, jobs } = banc('l1084r4-meurt-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz'));
    poser('meurt'); poser('lent');
    const mort = sh('recup');
    expect(mort.status).toBe(5);
    expect(mort.stderr).toContain(`${job} fini, mini-blue injoignable au lancement de la réécriture de son retour : rien ramené, relancer banc-mini-blue.sh recup`);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    expect(restes(join(echange, job), 'retour.tar.gz.tmp.')).toHaveLength(1); // ce que la réécriture morte laisse sur C:
    expect(restes(join(t, 'tmp'), `banc-mb-retour-${job}.`)).toHaveLength(1); // et dans /tmp
    expect(existsSync(join(echange, job, 'retour.tar.gz'))).toBe(false);
    rmSync(f('meurt')); rmSync(f('lent'));
    const reprise = sh('recup');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(restes(join(echange, job), 'retour.tar.gz.tmp.')).toEqual([]);
    expect(restes(join(t, 'tmp'), 'banc-mb-retour-')).toEqual([]);
    expect(lire(join(racine, 'eval', 'p1', 'transcripts', 'sessions.tsv'))).toBe(SESSIONS);
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
    expect(lire(join(racine, 'runs', 'p1', 'b1', 'resultat.json'))).toBe('{"resultat":1}\n');
  });

  it('réécriture morte puis disque encore plein : les restes sont retirés quand même, et le message nomme la place prise ; sans reste, il n\'en parle pas', () => {
    const { t, echange, sh, poser, lancer, f, jobs } = banc('l1084r4-plein-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz'));
    poser('meurt'); poser('lent');
    expect(sh('recup').status).toBe(5);
    rmSync(f('meurt')); rmSync(f('lent')); poser('plein-la');
    const plein = sh('recup');
    expect(plein.status).toBe(4);
    expect(plein.stderr).toMatch(new RegExp(`${job} fini, retour non écrit sur mini-blue et sa réécriture impossible, disque plein sur mini-blue : .*No space left on device${PLACE} ; 2 reste\\(s\\) d'une réécriture morte retiré\\(s\\) avant \\(\\d+ Ko\\) ; rien ramené, faire de la place sur mini-blue`));
    expect(restes(join(echange, job), 'retour.tar.gz.tmp.')).toEqual([]);
    expect(restes(join(t, 'tmp'), 'banc-mb-retour-')).toEqual([]);
    const encore = sh('recup'); // plus aucun reste : la place est dite, les restes non
    expect(encore.status).toBe(4);
    expect(encore.stderr).toMatch(new RegExp(`No space left on device${PLACE} ; rien ramené`));
    expect(encore.stderr).not.toContain('réécriture morte');
    expect(sh('etat').stdout).toMatch(new RegExp(`⚠ retour non écrit sur mini-blue : archive \\(tar code 2\\) : .*No space left on device${PLACE} : banc-mini-blue.sh recup`));
    rmSync(f('plein-la'));
    expect(sh('recup').status).toBe(0);
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
  });

  it('reste qui ne se retire pas : nommé avec sa place quand le disque est plein, et la réécriture réussit malgré lui une fois la place faite', () => {
    const { t, echange, poser, lancer, f, env } = banc('l1084r4-reste-');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz'));
    const reste = join(t, 'tmp', `banc-mb-retour-${job}.mort`);
    mkdirSync(join(reste, 'bloque'), { recursive: true }); writeFileSync(join(reste, 'bloque', 'x'), 'x'.repeat(8192)); chmodSync(join(reste, 'bloque'), 0o555);
    writeFileSync(join(echange, job, 'retour.tar.gz.tmp.4242'), 'à moitié');
    const archive = () => spawnSync('bash', [join(echange, job, 'banc-mini-blue-distant.sh'), 'archive', join(echange, job)], { env, encoding: 'utf8' });
    poser('plein-la');
    const plein = archive();
    expect(plein.status).toBe(1);
    expect(plein.stderr).toMatch(new RegExp(`No space left on device${PLACE} ; 1 reste\\(s\\) d'une réécriture morte retiré\\(s\\) avant \\(\\d+ Ko\\) ; reste\\(s\\) d'une réécriture morte non retiré\\(s\\), à retirer à la main : ${reste} \\(\\d+ Ko\\)`));
    expect(existsSync(join(echange, job, 'retour.tar.gz.tmp.4242'))).toBe(false);
    rmSync(f('plein-la'));
    const ok = archive();
    chmodSync(join(reste, 'bloque'), 0o755);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toMatch(/^retour=\d+$/m);
    expect(restes(join(echange, job), 'retour.tar.gz.tmp.')).toEqual([]);
  });

  it('archive déjà écrite : les restes d\'une réécriture morte sont retirés aussi, l\'archive n\'est pas refaite', () => {
    const { t, echange, lancer, env } = banc('l1084r4-deja-');
    const job = lancer(FAUX_BANC, 'court');
    const avant = readFileSync(join(echange, job, 'retour.tar.gz'));
    writeFileSync(join(echange, job, 'retour.tar.gz.tmp.4242'), 'à moitié'); mkdirSync(join(t, 'tmp', `banc-mb-retour-${job}.mort`));
    mkdirSync(join(t, 'tmp', 'banc-mb-retour-autre-job.vif')); // le dossier d'un autre job n'est pas à ce verrou
    const a = spawnSync('bash', [join(echange, job, 'banc-mini-blue-distant.sh'), 'archive', join(echange, job)], { env, encoding: 'utf8' });
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout.trim()).toBe(`retour=${avant.length}`);
    expect(readFileSync(join(echange, job, 'retour.tar.gz')).equals(avant)).toBe(true);
    expect(restes(join(echange, job), 'retour.tar.gz.tmp.')).toEqual([]);
    expect(readdirSync(join(t, 'tmp'))).toEqual(['banc-mb-retour-autre-job.vif']);
  });

  it('verrou d\'archive tenu plus de BANC_MB_ARCHIVE_S : archive rend 75, recup le dit (5) sans rien marquer ; verrou rendu à temps : la réécriture attend et recup ramène', () => {
    const { t, echange, shEnv, lancer, jobs, env } = banc('l1084r4-75-');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz'));
    const verrou = join(t, 'mb', `archive-${job}.verrou`);
    const tenu = spawn('flock', [verrou, 'sleep', '6'], { stdio: 'ignore' });
    attendreMs(300);
    const direct = spawnSync('bash', [join(echange, job, 'banc-mini-blue-distant.sh'), 'archive', join(echange, job)], { env: { ...env, BANC_MB_ARCHIVE_S: '1' }, encoding: 'utf8' });
    expect(direct.status).toBe(75);
    expect(direct.stderr).toContain(`archive : retour.tar.gz non écrit dans ${join(echange, job)} (code 75 : une autre réécriture tient le verrou)`);
    const court = shEnv({ BANC_MB_ARCHIVE_S: '1' }, 'recup');
    expect(court.status).toBe(5);
    expect(court.stderr).toContain(`${job} fini, une autre réécriture de son retour tient encore le verrou sur mini-blue : rien ramené, relancer banc-mini-blue.sh recup plus tard`);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    expect(existsSync(join(echange, job, 'retour.tar.gz'))).toBe(false);
    const long = shEnv({ BANC_MB_ARCHIVE_S: '30' }, 'recup'); // le verrou est encore tenu quelques secondes : attendu, pas 75
    tenu.kill();
    expect(long.status, long.stderr).toBe(0);
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
  });

  it('réécriture jamais démarrée (lanceur muet) : recup le dit après BANC_MB_ARCHIVE_DEPART_S (5), rien marqué ; lanceur en échec : sa cause (4)', () => {
    const { echange, sh, shEnv, poser, lancer, f, jobs } = banc('l1084r4-muet-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz'));
    poser('muet');
    const muet = shEnv({ BANC_MB_ARCHIVE_DEPART_S: '1' }, 'recup');
    expect(muet.status).toBe(5);
    expect(muet.stderr).toContain(`${job} fini, la réécriture de son retour s'est arrêtée sur mini-blue sans résultat (tuée, ou WSL redémarré) : rien ramené, relancer banc-mini-blue.sh recup`);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    rmSync(f('muet')); poser('ps1-echec');
    const echec = sh('recup');
    expect(echec.status).toBe(4);
    expect(echec.stderr).toContain(`${job} fini, retour non écrit sur mini-blue et sa réécriture n'a pas pu y être lancée : banc-mini-blue-lance : echec Win32_Process.Create (8) ; rien ramené`);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    rmSync(f('ps1-echec'));
    expect(sh('recup').status).toBe(0);
  });

  it('réécriture morte sans résultat mais archive écrite : suivre la rend ; le résultat d\'un autre jeton n\'est jamais pris pour le sien', () => {
    const { t, echange, lancer, env } = banc('l1084r4-suivre-');
    const job = lancer(FAUX_BANC, 'court');
    const dossier = join(echange, job), taille = readFileSync(join(dossier, 'retour.tar.gz')).length;
    const suivre = (jeton: string) => spawnSync('bash', [join(dossier, 'banc-mini-blue-distant.sh'), 'suivre', dossier, jeton], { env: { ...env, BANC_MB_ARCHIVE_DEPART_S: '1' }, encoding: 'utf8' });
    mkdirSync(join(t, 'mb'), { recursive: true });
    writeFileSync(join(t, 'mb', `archive-${job}.resultat`), 'jeton=ancien\ncode=1\narchive : ancienne erreur\n');
    const ecrite = suivre('neuf'); // aucun résultat pour « neuf », rien ne tourne, mais l'archive est là
    expect(ecrite.status, ecrite.stderr).toBe(0);
    expect(ecrite.stdout.trim()).toBe(`retour=${taille}`);
    const ancien = suivre('ancien'); // son propre résultat : rendu tel quel, avec son code
    expect(ancien.status).toBe(1);
    expect(ancien.stderr.trim()).toBe('archive : ancienne erreur');
    rmSync(join(dossier, 'retour.tar.gz'));
    const morte = suivre('neuf');
    expect(morte.status).toBe(76);
    expect(morte.stderr).toContain('(code 76)');
    expect(suivre('').status).toBe(2);
  });

  it('banc lancé par un script distant qui ne sait pas détacher la réécriture : jamais relancé par son lanceur, recup le dit (4)', () => {
    const { echange, sh, lancer, f, jobs } = banc('l1084r4-ancien-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    rmSync(join(echange, job, 'retour.tar.gz'));
    const script = join(echange, job, 'banc-mini-blue-distant.sh');
    writeFileSync(script, lire(script).replace(/^ *echo "reecriture=detachee".*\n/m, ''));
    const avant = lire(f('journal')).split('\n').length;
    const r = sh('recup');
    expect(r.status).toBe(4);
    expect(r.stderr).toContain(`${job} fini, retour non écrit sur mini-blue, et ce banc a été lancé par un script qui ne sait pas le réécrire détaché : rien ramené ; y renoncer : banc-mini-blue.sh abandonne ${job}`);
    expect(lire(f('journal')).split('\n').slice(avant - 1).some((l) => l.includes('powershell'))).toBe(false);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
  });
});

describe('4e revue L1084 (mineur) : la sortie d\'erreur de node n\'entre pas dans le compte d\'historique', () => {
  it('un avertissement de node (NODE_OPTIONS) pendant l\'insertion : recup ramène et compte 1 ligne, au lieu de mourir sans message', () => {
    const { t, racine, shEnv, lancer, jobs } = banc('l1084r4-node-');
    const job = lancer(FAUX_BANC, 'court');
    writeFileSync(join(t, 'avertit.cjs'), 'process.stderr.write("(node:1) Warning: 3 avertissements\\n");\n');
    const r = shEnv({ NODE_OPTIONS: `--require ${join(t, 'avertit.cjs')}` }, 'recup');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('fini rc=0 ; 1 ligne(s) d\'historique ajoutée(s)');
    expect(recupere(jobs, job)).toMatch(/^historique=1$/m);
    expect(lire(join(jobs, job, 'historique-ajoute'))).toBe('1\n');
    expect(lire(join(racine, 'historique.jsonl'))).toBe('{"date":"2026-12-11T09:00:00.000Z","run":"p1"}\n');
  });
});

describe('revue L1084 (Codex) : fin.txt vide ou non écrit sur mini-blue', () => {
  it('fin.txt non écrit (disque plein) mais retour écrit : « fini » avec le rc de l\'archive, jamais « jamais lancé », et ramené', () => {
    const { echange, sh, lancer, jobs } = banc('l1084r-fin-');
    const job = lancer(`${FAUX_BANC}\nmkdir "$(echo "$BANC_MB_ECHANGE"/*)/fin.txt.tmp"\nexit 3`, 'court');
    expect(existsSync(join(echange, job, 'fin.txt'))).toBe(false);
    expect(existsSync(join(echange, job, 'pid'))).toBe(true); // le pid reste : sans fin.txt, jamais « jamais lancé »
    expect(sh('etat').stdout).toContain(`JOB ${job} etat=fini rc=3 (fin.txt illisible sur mini-blue : disque plein ?)`);
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(recupere(jobs, job)).toMatch(/^rc=3$/m);
  });

  // 3e revue (majeur 2) : ce test figeait « interrompu », « aucun banc fini à ramener » et un lance accepté : le retour était perdu
  it('fin.txt vide : rc lu dans l\'archive (jamais « rc= ») ; sans archive non plus : « retour en échec », lance refusé, recup et attendre en échec (4), puis ramené sans fin.txt', () => {
    const { echange, racine, sh, poser, lancer, f, jobs, depot } = banc('l1084r-fin-vide-');
    const job = lancer(FAUX_BANC, 'court');
    truncateSync(join(echange, job, 'fin.txt'), 0);
    expect(sh('etat').stdout).toContain(`JOB ${job} etat=fini rc=0 (fin.txt illisible`);
    rmSync(join(echange, job, 'retour.tar.gz'));
    const e = sh('etat').stdout;
    expect(e).toContain(`JOB ${job} etat=retour en échec rc=inconnu (banc joué, ni fin.txt ni retour écrits sur mini-blue : disque plein, ou banc arrêté en cours) recupere=non`);
    expect(e).not.toContain('interrompu');
    expect(e).not.toContain('jamais lancé');
    expect(e).toContain('⚠ retour non écrit sur mini-blue (disque plein ?) : banc-mini-blue.sh recup le fait réécrire');
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court');
    expect(l.status).toBe(4);
    expect(l.stderr).toContain(`${job} joué sur mini-blue mais son retour n'a pas pu y être écrit (disque plein ?) : rien lancé ; banc-mini-blue.sh recup d'abord`);
    expect(l.stderr).toContain(`ou banc-mini-blue.sh abandonne ${job} pour y renoncer`);
    poser('plein-la'); // le disque est toujours plein : la réécriture échoue, recup et attendre le disent
    const r = sh('recup');
    expect(r.status).toBe(4);
    expect(r.stdout).not.toContain('aucun banc fini à ramener');
    expect(r.stderr).toContain(`${job} joué, retour non écrit sur mini-blue et sa réécriture impossible, disque plein sur mini-blue : archive : retour.tar.gz non écrit`);
    const a = sh('attendre');
    expect(a.status).toBe(4);
    expect(a.stderr).toContain('disque plein sur mini-blue');
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    rmSync(f('plein-la')); // la place faite : archive reprend sans fin.txt
    const reprise = sh('recup');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(recupere(jobs, job)).toMatch(/^rc=inconnu$/m);
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
    expect(lire(join(racine, 'runs', 'p1', 'b1', 'resultat.json'))).toBe('{"resultat":1}\n');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court').status).toBe(0); // ramené : lance libre
  });

  it('C: plein, fin.txt et archive échouent ensemble : « retour en échec » avec le rc gardé côté Linux, recup et attendre 4, lance 4 ; la place faite, ramené avec son rc', () => {
    const { echange, racine, sh, poser, lancer, f, jobs, depot } = banc('l1084r-c-plein-');
    poser('plein-la');
    const job = lancer(`${FAUX_BANC}\nmkdir "$(echo "$BANC_MB_ECHANGE"/*)/fin.txt.tmp"\nexit 3`, 'court');
    expect(existsSync(join(echange, job, 'fin.txt'))).toBe(false);
    expect(existsSync(join(echange, job, 'retour.tar.gz'))).toBe(false);
    const e = sh('etat').stdout;
    expect(e).toContain(`JOB ${job} etat=retour en échec rc=3 (banc joué, ni fin.txt ni retour écrits sur mini-blue`);
    expect(e).not.toContain('interrompu');
    expect(e).toContain('⚠ retour non écrit sur mini-blue : archive (tar code 2) : tar: retour.tar.gz.tmp: Wrote only 4096 of 10240 bytes: No space left on device');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court').status).toBe(4);
    const r = sh('recup');
    expect(r.status).toBe(4);
    expect(r.stderr).toContain(`${job} joué, retour non écrit sur mini-blue et sa réécriture impossible, disque plein sur mini-blue`);
    expect(r.stdout).not.toContain('aucun banc fini à ramener');
    expect(sh('attendre').status).toBe(4);
    rmSync(f('plein-la'));
    const reprise = sh('attendre');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(recupere(jobs, job)).toMatch(/^rc=3$/m); // le rc du banc, pas « inconnu » : écrit côté Linux quand fin.txt n'a pas pu l'être
    expect(lire(join(racine, 'eval', 'p1', 'transcripts', 'sessions.tsv'))).toBe(SESSIONS);
    expect(sh('etat').stdout).toContain(`JOB ${job} etat=fini rc=3 recupere=oui`);
  });

  it('mort avant le banc (pid sans debut) : toujours « interrompu », rien à ramener, lance libre', () => {
    const { echange, sh, lancer, jobs, depot } = banc('l1084r-avant-banc-');
    const job = lancer(FAUX_BANC, 'court');
    for (const x of ['fin.txt', 'retour.tar.gz', 'debut']) rmSync(join(echange, job, x));
    writeFileSync(join(echange, job, 'pid'), '2147483646\n'); // aucun processus de ce numéro
    const e = sh('etat').stdout;
    expect(e).toContain(`JOB ${job} etat=interrompu (processus mort avant le banc, sans fin.txt`);
    expect(e).not.toContain('retour non écrit');
    const r = sh('recup');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('aucun banc fini à ramener');
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court').status).toBe(0);
  });
});

describe('3e revue L1084 (majeur 1) : une erreur de copie autre qu\'un disque plein ne bloque pas le banc, le retour part partiel et marqué', () => {
  it('fichier illisible sous runs/<passage> : archive écrite, état « retour partiel » avec l\'erreur de tar, lance accepté, recup ramène le reste et le dit', () => {
    const { echange, racine, sh, lancer, jobs, depot } = banc('l1084r-illisible-runs-');
    const job = lancer(`${FAUX_BANC}\necho secret > "$R/runs/p1/b1/illisible.txt"; chmod 000 "$R/runs/p1/b1/illisible.txt"`, 'court');
    expect(existsSync(join(echange, job, 'retour.tar.gz'))).toBe(true);
    const e = sh('etat').stdout;
    expect(e).toContain(`JOB ${job} etat=fini rc=0`);
    expect(e).toMatch(/⚠ retour partiel sur mini-blue : passages \(runs\/\) : \S*tar: runs\/p1\/b1\/illisible\.txt: Cannot open: Permission denied/);
    expect(e).not.toContain('retour non écrit');
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court').status).toBe(0); // un retour partiel ne refuse rien
    for (let i = 0; i < 200 && /en cours/.test(sh('etat').stdout); i++) attendreMs(100);
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/⚠ retour partiel, copie incomplète sur mini-blue :\n {5}passages \(runs\/\) : \S*tar: runs\/p1\/b1\/illisible\.txt: Cannot open: Permission denied/);
    expect(recupere(jobs, job)).toMatch(/^partiel=passages \(runs\/\) : \S*tar: runs\/p1\/b1\/illisible\.txt: Cannot open: Permission denied/m);
    expect(lire(join(racine, 'runs', 'p1', 'b1', 'resultat.json'))).toBe('{"resultat":1}\n');
    expect(existsSync(join(racine, 'runs', 'p1', 'b1', 'illisible.txt'))).toBe(false);
    expect(lire(join(racine, 'eval', 'p1', 'transcripts', 'sessions.tsv'))).toBe(SESSIONS);
    expect(recupere(jobs, job)).toMatch(/^historique=1$/m);
    expect(sh('etat').stdout).toMatch(new RegExp(`JOB ${job} etat=fini rc=0 recupere=oui\\n.*\\n {4}⚠ retour partiel, copie incomplète sur mini-blue : passages`));
  });

  it.each([
    ['copie des passages, tar rend 1 (fichier modifié pendant la lecture)', 'tar-copie', '1 runs/p1/b1/resultat.json: file changed as we read it', 'passages (runs/) : tar: runs/p1/b1/resultat.json: file changed as we read it'],
    ['copie des passages, tar rend 2', 'tar-copie', '2 runs/p1/b1/x: Cannot stat: Input/output error', 'passages (runs/) : tar: runs/p1/b1/x: Cannot stat: Input/output error'],
    ['archive du retour, tar rend 1', 'tar-archive', '1 ./run.log: file changed as we read it', 'archive (tar code 1) : tar: ./run.log: file changed as we read it'],
    ['archive du retour, tar rend 2, archive lisible', 'tar-archive', '2 ./runs/p1/b1/x: Cannot open: Permission denied', 'archive (tar code 2) : tar: ./runs/p1/b1/x: Cannot open: Permission denied'],
  ])('%s : le retour part quand même, partiel, avec la vraie erreur dans l\'état et dans recupere', (_cas, marque, faux, ligne) => {
    const { echange, racine, sh, poser, lancer, f, jobs, depot } = banc('l1084r-partiel-');
    poser(marque, `${faux}\n`);
    const job = lancer(FAUX_BANC, 'court');
    rmSync(f(marque)); // l'erreur n'a touché que ce banc
    const e = sh('etat').stdout;
    expect(e).toContain(`JOB ${job} etat=fini rc=0`);
    expect(e).toContain(`    ⚠ retour partiel sur mini-blue : ${ligne}`);
    expect(e).not.toContain('retour non écrit');
    expect(execFileSync(TAR, ['-xzOf', join(echange, job, 'retour.tar.gz'), './partiel.txt'], { encoding: 'utf8' })).toBe(`${ligne}\n`); // la marque voyage dans l'archive
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court').status).toBe(0);
    for (let i = 0; i < 200 && /en cours/.test(sh('etat').stdout); i++) attendreMs(100);
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`   ⚠ retour partiel, copie incomplète sur mini-blue :\n     ${ligne}`);
    expect(recupere(jobs, job).split('\n')).toContain(`partiel=${ligne}`);
    expect(lire(join(racine, 'runs', 'p1', 'b1', 'resultat.json'))).toBe('{"resultat":1}\n');
  });

  it('archive qui ne se relit pas, sans disque plein : recup et l\'état donnent la vraie cause (jamais « disque plein »), lance refusé jusqu\'à abandonne', () => {
    const { echange, racine, sh, poser, lancer, f, jobs, depot } = banc('l1084r-archive-cassee-');
    poser('tar-archive', '2 Cannot write: Input/output error\n'); poser('tar-casse');
    const job = lancer(FAUX_BANC, 'court');
    expect(existsSync(join(echange, job, 'retour.tar.gz'))).toBe(false);
    expect(readdirSync(join(echange, job)).filter((x) => x.includes('.tmp'))).toEqual([]);
    const e = sh('etat').stdout;
    expect(e).toContain('⚠ retour non écrit sur mini-blue : archive illisible (tar code 2) : tar: Cannot write: Input/output error : banc-mini-blue.sh recup le fait réécrire');
    expect(e).not.toContain('disque plein');
    const r = sh('recup');
    expect(r.status).toBe(4);
    expect(r.stderr).toMatch(new RegExp(`${job} fini, retour non écrit sur mini-blue et sa réécriture impossible : archive : retour.tar.gz non écrit dans \\S+ \\(code 1\\) : archive illisible \\(tar code 2\\) : tar: Cannot write: Input/output error ; rien ramené, corriger sur mini-blue puis relancer banc-mini-blue.sh recup, ou y renoncer : banc-mini-blue.sh abandonne ${job}`));
    expect(r.stderr).not.toContain('disque plein');
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court');
    expect(l.status).toBe(4);
    expect(l.stderr).toContain(`son retour n'a pas pu y être écrit : archive illisible (tar code 2) : tar: Cannot write: Input/output error : rien lancé`);
    expect(l.stderr).not.toContain('disque plein');
    const a = sh('abandonne', job);
    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toContain(`${job} abandonné : son retour ne sera pas ramené (ce qu'il a écrit reste sur mini-blue) ; lance est libre`);
    expect(sh('etat').stdout).toMatch(new RegExp(`JOB ${job} etat=abandonné le \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d : retour non ramené`));
    rmSync(f('tar-archive'));
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court').status).toBe(0);
    for (let i = 0; i < 200 && /en cours/.test(sh('etat').stdout); i++) attendreMs(100);
    expect(sh('recup').status).toBe(0);
    expect(existsSync(join(racine, 'runs', 'p1'))).toBe(false); // abandonné : jamais ramené ensuite
    expect(recupere(jobs, job)).toMatch(/^rc=abandonné$/m);
  });

  it('abandonne : job inconnu ou non nommé (2), déjà ramené (2), encore en cours (3), mini-blue injoignable (5) ; rien n\'est marqué', () => {
    const { echange, sh, lancer, jobs, depot, t } = banc('l1084r-abandonne-');
    expect(sh('abandonne').status).toBe(2);
    const inconnu = sh('abandonne', '20261211-000000-x-court');
    expect(inconnu.status).toBe(2);
    expect(inconnu.stderr).toContain('job inconnu ici (20261211-000000-x-court)');
    const ramene = lancer(FAUX_BANC, 'court');
    expect(sh('recup').status).toBe(0);
    const avant = recupere(jobs, ramene);
    const deja = sh('abandonne', ramene);
    expect(deja.status).toBe(2);
    expect(deja.stderr).toContain(`${ramene} déjà ramené ou écarté : rien à abandonner`);
    expect(recupere(jobs, ramene)).toBe(avant);
    expect(sh('lance', '--depot', depot, '--sans-construction', '--commande', 'sleep 6', 'court').status).toBe(0);
    const vif = readdirSync(jobs).find((j) => j !== ramene)!;
    const enCours = sh('abandonne', vif);
    expect(enCours.status).toBe(3);
    expect(enCours.stderr).toContain(`${vif} tourne encore sur mini-blue : rien abandonné`);
    for (let i = 0; i < 200 && /en cours/.test(sh('etat').stdout); i++) attendreMs(100);
    execFileSync('mv', [echange, join(t, 'echange-parti')]); // transport local : dossier d'échange absent = injoignable
    const inj = sh('abandonne', vif);
    execFileSync('mv', [join(t, 'echange-parti'), echange]);
    expect(inj.status).toBe(5);
    expect(inj.stderr).toContain(`mini-blue injoignable, état de ${vif} inconnu (il tourne peut-être) : rien abandonné`);
    expect(existsSync(join(jobs, vif, 'recupere'))).toBe(false);
  });
});

describe('revue L1084 (Codex) : une session illisible sur mini-blue est signalée, plus sautée en silence', () => {
  it('dossier de projet sans droit de lecture : les autres sessions reviennent, recup avertit et le note dans recupere', () => {
    const { racine, sh, lancer, jobs } = banc('l1084r-illisible-');
    const job = lancer(`${FAUX_BANC}\nmkdir -p "$R/runs/p1/b2/c1"; session "$R/runs/p1/b2/c1" s-cachee; chmod 000 "$(dirname "$P/x")/$(printf '%s' "$R/runs/p1/b2/c1" | sed 's/[^A-Za-z0-9]/-/g')"`, 'court');
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/⚠ sessions manquantes :\n {5}TRANSCRIPTS — passage p1 : session\(s\) illisible\(s\) sur mini-blue, absente\(s\) du retour : .*runs-p1-b2-c1 \(EACCES\)/);
    expect(recupere(jobs, job)).toMatch(/^avertissement=TRANSCRIPTS — passage p1 : .*EACCES/m);
    expect(lire(join(racine, 'eval', 'p1', 'transcripts', 'sessions.tsv'))).toBe(SESSIONS);
  });

  it('toutes lisibles : aucun avertissement', () => {
    const { sh, lancer, jobs } = banc('l1084r-lisible-');
    const job = lancer(FAUX_BANC, 'court');
    expect(sh('etat').stdout).not.toContain('retour partiel');
    const r = sh('recup');
    expect(r.stdout).not.toContain('sessions manquantes');
    expect(r.stdout).not.toContain('retour partiel');
    expect(r.stdout).toContain('5 session(s) de bras et de juges dans eval/<passage>/transcripts/ ; rapports :');
    expect(recupere(jobs, job)).not.toContain('avertissement=');
    expect(recupere(jobs, job)).not.toContain('partiel=');
  });
});

describe('revue L1084 (Codex) : passage de même nom, copie interrompue', () => {
  it('runs/p1 déjà ici avec un autre resultat.json (autre banc, même minute, même empreinte) : rien fusionné, retour gardé entier à part', () => {
    const { racine, sh, lancer, jobs } = banc('l1084r-conflit-');
    const job = lancer(`${FAUX_BANC}\nmkdir -p "$R/rapports"; echo "rapport du second" > "$R/rapports/p1.md"; echo "ROUGE — court : $R/rapports/p1.md"`, 'court');
    mkdirSync(join(racine, 'runs', 'p1', 'b1'), { recursive: true });
    writeFileSync(join(racine, 'runs', 'p1', 'b1', 'resultat.json'), '{"autre banc":1}\n');
    mkdirSync(join(racine, 'rapports')); writeFileSync(join(racine, 'rapports', 'p1.md'), 'rapport du premier\n');
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(lire(join(racine, 'runs', 'p1', 'b1', 'resultat.json'))).toBe('{"autre banc":1}\n');
    expect(existsSync(join(racine, 'eval', 'p1'))).toBe(false); // les sessions du second ne s'attachent pas au résultat du premier
    const aPart = join(racine, 'eval', '.conflits', job);
    expect(lire(join(aPart, 'runs', 'p1', 'b1', 'resultat.json'))).toBe('{"resultat":1}\n');
    expect(lire(join(aPart, 'eval', 'p1', 'transcripts', 'sessions.tsv'))).toBe(SESSIONS);
    expect(recupere(jobs, job)).toMatch(/^conflit=runs\/p1\/b1\/resultat\.json$/m);
    expect(r.stdout).toContain(`⚠ déjà ici avec un autre contenu (un autre banc de la même minute et de la même empreinte ?) : rien fusionné, retour entier gardé sous ${aPart}/`);
    // 3e revue (mineur) : rapport, « ici » des rouges et sessions sont annoncés là où ils sont, pas dans la racine (le rapport de l'autre banc)
    expect(lire(join(racine, 'rapports', 'p1.md'))).toBe('rapport du premier\n');
    expect(lire(join(aPart, 'rapports', 'p1.md'))).toBe('rapport du second\n');
    expect(recupere(jobs, job).split('\n').filter((x) => x.startsWith('rapport='))).toEqual([`rapport=${aPart}/rapports/p1.md`]);
    expect(r.stdout).toContain(`5 session(s) de bras et de juges dans ${aPart}/eval/<passage>/transcripts/ ; rapports :\n   ${aPart}/rapports/p1.md`);
    expect(r.stdout).toMatch(new RegExp(`⚠ ROUGE — court : \\S+/rapports/p1\\.md \\(ici : ${aPart}/rapports/p1\\.md\\)`));
    expect(r.stdout).not.toContain(`${racine}/rapports/p1.md`);
    const e = sh('etat').stdout; // l'état d'un job ramené relit recupere : mêmes chemins
    expect(e).toContain(`    ${aPart}/rapports/p1.md`);
    expect(e).toContain(`(ici : ${aPart}/rapports/p1.md)`);
    expect(e).not.toContain(`${racine}/rapports/p1.md`);
  });

  it('fichier identique déjà là : pas un conflit ; transcript tronqué d\'une copie d\'avant : complété', () => {
    const { racine, sh, lancer, jobs } = banc('l1084r-tronque-');
    const job = lancer(FAUX_BANC, 'court');
    mkdirSync(join(racine, 'runs', 'p1', 'b1'), { recursive: true });
    writeFileSync(join(racine, 'runs', 'p1', 'b1', 'resultat.json'), '{"resultat":1}\n');
    const juge = join(racine, 'eval', 'p1', 'transcripts', 'juges', 'b1', 'ordre-1', 's-juge.jsonl');
    mkdirSync(join(juge, '..'), { recursive: true }); writeFileSync(juge, '{"type":"s');
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(recupere(jobs, job)).not.toContain('conflit=');
    expect(lire(juge)).toMatch(/^\{"type":"summary"\}\n\{"type":"user","cwd":".*","sessionId":"s-juge"/);
  });

  it('copie interrompue ici : code 4, aucun fichier partiel à sa place ; la reprise complète', () => {
    const { racine, sh, lancer, jobs } = banc('l1084r-interrompu-');
    const job = lancer(FAUX_BANC, 'court');
    const bloque = join(racine, 'eval', 'p1', 'transcripts', 'bras', 'b1', 'c2');
    mkdirSync(bloque, { recursive: true }); chmodSync(bloque, 0o555);
    const r = sh('recup');
    chmodSync(bloque, 0o755);
    expect(r.status).toBe(4);
    expect(r.stderr).toContain(`${job} fini, copie dans ${racine} impossible : EACCES`);
    expect(r.stderr).toContain('rien marqué ramené');
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    expect(parts(racine)).toBe('');
    expect(readdirSync(bloque)).toEqual([]);
    const reprise = sh('recup');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(lire(join(racine, 'eval', 'p1', 'transcripts', 'sessions.tsv'))).toBe(SESSIONS);
    expect(readdirSync(bloque)).toEqual(['s-bras-c2.jsonl']);
  });
});

describe('revue L1084 : compte d\'historique et premier rouge après une reprise', () => {
  it('échec après l\'insertion de l\'historique : la reprise dit 1 ligne ajoutée (pas 0), sans doublon d\'historique ni de premier rouge', () => {
    const { racine, sh, lancer, jobs } = banc('l1084r-historique-');
    const job = lancer(FAUX_BANC, 'court');
    writeFileSync(join(racine, 'premier-rouge.jsonl'), ''); chmodSync(join(racine, 'premier-rouge.jsonl'), 0o444);
    const r = sh('recup');
    chmodSync(join(racine, 'premier-rouge.jsonl'), 0o644);
    expect(r.status).toBe(4);
    expect(r.stderr).toContain(`${job} fini, premier-rouge.jsonl non écrit`);
    expect(lire(join(racine, 'historique.jsonl'))).toBe('{"date":"2026-12-11T09:00:00.000Z","run":"p1"}\n'); // déjà insérée
    // deuxième échec, plus loin : historique et premier rouge déjà écrits, l'état local ne s'écrit pas
    mkdirSync(join(jobs, job, 'recupere.tmp'));
    const r2 = sh('recup');
    rmSync(join(jobs, job, 'recupere.tmp'), { recursive: true });
    expect(r2.status, r2.stderr + r2.stdout).toBe(4);
    expect(r2.stderr).toContain(`${job} fini, état local non écrit`);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    expect(lire(join(racine, 'premier-rouge.jsonl'))).toBe('{"lancement":"2026-12-11T09:00:00Z","cause":"court rouge"}\n');
    const reprise = sh('recup');
    expect(reprise.status, reprise.stderr).toBe(0);
    expect(reprise.stdout).toContain('fini rc=0 ; 1 ligne(s) d\'historique ajoutée(s)');
    expect(recupere(jobs, job)).toMatch(/^historique=1$/m);
    expect(lire(join(racine, 'historique.jsonl'))).toBe('{"date":"2026-12-11T09:00:00.000Z","run":"p1"}\n');
    expect(lire(join(racine, 'premier-rouge.jsonl'))).toBe('{"lancement":"2026-12-11T09:00:00Z","cause":"court rouge"}\n');
  });
});

describe('revue L1084 : place manquante ici', () => {
  it('réception : « place manquante ici » et l\'erreur du disque (4), pas « réseau coupé » ; extraction : 4, rien laissé dans le dossier temporaire', () => {
    const { t, racine, sh, poser, lancer, f, jobs } = banc('l1084r-plein-ici-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    poser('plein-ici');
    const r = sh('recup');
    expect(r.status).toBe(4);
    expect(r.stderr).toMatch(new RegExp(`${job} fini, place manquante ici pour recevoir son retour de \\d+ octets \\(${join(t, 'tmp')}\\) : scp: .*No space left on device`));
    expect(r.stderr).not.toContain('réseau coupé');
    rmSync(f('plein-ici')); poser('plein-x');
    const x = sh('recup');
    expect(x.status).toBe(4);
    expect(x.stderr).toContain(`${job} fini, extraction de son retour impossible ici (${join(t, 'tmp')}) : tar: ./runs/p1: Cannot mkdir: No space left on device`);
    expect(readdirSync(join(t, 'tmp'))).toEqual([]);
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    rmSync(f('plein-x'));
    expect(sh('recup').status).toBe(0);
    expect(existsSync(join(racine, 'runs', 'p1', 'b1', 'resultat.json'))).toBe(true);
  });

  it('coupure réelle (fichier coupé sans erreur de disque) : toujours « reçu incomplet (réseau coupé ?) », code 5', () => {
    const { echange, sh, lancer } = banc('l1084r-coupure-', 'ssh');
    const job = lancer(FAUX_BANC, 'court');
    chmodSync(join(echange, job, 'retour.tar.gz'), 0o000);
    const r = sh('recup');
    chmodSync(join(echange, job, 'retour.tar.gz'), 0o644);
    expect(r.status).toBe(5);
    expect(r.stderr).toContain('reçu incomplet (réseau coupé ?)');
  });
});

describe('revue L1084 : un seul recup à la fois, attente dite et bornée', () => {
  it('verrou tenu : recup le dit, attend, puis sort 8 après BANC_MB_VERROU_S ; libéré à temps : il ramène', () => {
    const { sh, lancer, jobs, env } = banc('l1084r-verrou-');
    const job = lancer(FAUX_BANC, 'court');
    const tenu = spawn('flock', [`${jobs}.recup.verrou`, 'sleep', '3'], { stdio: 'ignore' });
    attendreMs(300);
    const court = spawnSync('bash', [SCRIPT, 'recup'], { env: { ...env, BANC_MB_VERROU_S: '1' }, encoding: 'utf8' });
    expect(court.status).toBe(8);
    expect(court.stderr).toContain(`un autre recup ramène déjà (verrou ${jobs}.recup.verrou) : attente, au plus 1 s`);
    expect(court.stderr).toContain('verrou de recup encore tenu après 1 s (un recup pendu ?) : rien ramené');
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    const long = spawnSync('bash', [SCRIPT, 'recup'], { env: { ...env, BANC_MB_VERROU_S: '20' }, encoding: 'utf8' });
    tenu.kill();
    expect(long.status, long.stderr).toBe(0);
    expect(long.stderr).toContain('un autre recup ramène déjà');
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
    expect(sh('recup').stderr).not.toContain('un autre recup'); // verrou libre : aucune attente annoncée
  });

  it('deux recup lancés ensemble : un seul ramène, historique et premier rouge une seule fois', async () => {
    const { racine, lancer, env, jobs } = banc('l1084r-deux-recup-');
    const job = lancer(FAUX_BANC, 'court');
    const r = (): Promise<{ code: number | null; out: string }> => new Promise((ok) => {
      const p = spawn('bash', [SCRIPT, 'recup'], { env }); let out = '';
      p.stdout.on('data', (d) => { out += String(d); }); p.on('close', (code) => ok({ code, out }));
    });
    const [a, b] = await Promise.all([r(), r()]);
    expect([a.code, b.code]).toEqual([0, 0]);
    expect([a.out, b.out].filter((o) => o.includes(`== ${job} : fini`)).length).toBe(1);
    expect(lire(join(racine, 'historique.jsonl')).split('\n').filter(Boolean)).toHaveLength(1);
    expect(lire(join(racine, 'premier-rouge.jsonl')).split('\n').filter(Boolean)).toHaveLength(1);
    expect(recupere(jobs, job)).toMatch(/^historique=1$/m);
  });
});

describe('revue L1084 (Codex) : la trace de refus d\'un banc complet plus ancien ne revient pas après un plus récent', () => {
  it('ancien refusé coupé, récent qui a mesuré ramené : la reprise de l\'ancien ne repose pas le refus ; un refus plus récent, si', () => {
    const { racine, echange, sh, lancer, jobs } = banc('l1084r-refus-');
    const ancien = lancer('', 'complet', 'pa', '--refus');
    const recent = lancer('', 'complet', 'pb');
    chmodSync(join(echange, ancien, 'retour.tar.gz'), 0o000);
    const r1 = sh('recup');
    chmodSync(join(echange, ancien, 'retour.tar.gz'), 0o644);
    expect(r1.status).toBe(5);
    expect(existsSync(join(jobs, recent, 'recupere'))).toBe(true);
    expect(existsSync(join(racine, 'complet-refus.txt'))).toBe(false); // le récent a mesuré
    const r2 = sh('recup');
    expect(r2.status, r2.stderr).toBe(0);
    expect(existsSync(join(jobs, ancien, 'recupere'))).toBe(true);
    expect(existsSync(join(racine, 'runs', 'pa', 'b1', 'resultat.json'))).toBe(true);
    expect(existsSync(join(racine, 'complet-refus.txt'))).toBe(false);
    expect(r2.stdout).toContain(`trace de refus du banc complet non reprise : un banc complet plus récent (${recent}) en a déjà dit l'état`);
    lancer('', 'complet', 'pc', '--refus');
    expect(sh('recup').status).toBe(0);
    expect(lire(join(racine, 'complet-refus.txt'))).toContain('refusé pc'); // plus récent : posé
  });
});

describe('revue L1084 : aides entières', () => {
  it('l\'aide du script distant nomme archive et finit ses phrases ; celle de banc-mini-blue.sh donne tous les codes', () => {
    const d = spawnSync('bash', [DISTANT], { encoding: 'utf8' });
    expect(d.status).toBe(2);
    expect(d.stdout).toContain('banc-mini-blue-distant.sh archive <dossier-job> [<jeton>]\n');
    expect(d.stdout).toMatch(/\n {2}banc-mini-blue-distant\.sh suivre <dossier-job> <jeton>\n\s+attend le résultat de la réécriture détachée/); // 4e revue
    expect(d.stdout).toContain('sous racine/runs, arrêtés)');
    expect(d.stdout.trim().split('\n').at(-1)).toBe('Tout vit sous $BASE (défaut ~/banc-mini-blue) : cadence/ (la copie), racine/ (BENCH_ROOT du banc), sources/ (miroirs des sources).');
    const l = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...process.env, BANC_MB_TRANSPORT: 'local', BANC_MB_ECHANGE: '/nulle-part' } });
    expect(l.status).toBe(2);
    expect(l.stdout).toContain('8 recup : un autre recup tient le verrou plus de BANC_MB_VERROU_S secondes');
    expect(l.stdout).not.toContain('Hôte :');
  });
});

// 5e revue (dernière passe, périmètre fermé) : M1, un banc complet tué en plein jeu n'a ni refusé ni mesuré ; m1 à m3.
describe('5e revue L1084 : un banc complet tué en plein jeu ne dit rien de la trace de refus', () => {
  const ligne = (sortie: string, job: string) => sortie.split('\n').find((x) => x.includes(job)) ?? '';

  it('retour sans complet-refus.txt ni mesure : la trace locale reste, COMPLET_DERNIER n\'avance pas, recup dit « interrompu, rien mesuré » ; un banc complet qui mesure la retire', () => {
    const { racine, sh, lancer, jobs } = banc('l1084r5-tue-');
    const trace = join(racine, 'complet-refus.txt');
    writeFileSync(trace, '2026-12-10T08:00:00.000Z\nrefus d\'avant\n');
    const tue = lancer('', 'complet', 'pa', '--tue');
    expect(ligne(sh('etat').stdout, tue)).toContain('etat=retour en échec rc=inconnu');
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`== ${tue} : fini rc=inconnu`);
    expect(r.stdout).toContain('⚠ banc complet interrompu, rien mesuré : la trace de refus du banc complet reste telle quelle');
    expect(existsSync(join(racine, 'runs', 'pa', 'b1', 'resultat.json'))).toBe(true); // ce qu'il a écrit est ramené
    expect(lire(trace)).toBe('2026-12-10T08:00:00.000Z\nrefus d\'avant\n');
    expect(existsSync(`${jobs}.complet-dernier`)).toBe(false);
    const mesure = lancer('', 'complet', 'pb'); // l'autre côté : allé à son terme sans refus, il a mesuré
    const r2 = sh('recup');
    expect(r2.status, r2.stderr).toBe(0);
    expect(r2.stdout).toContain(`== ${mesure} : fini rc=0`);
    expect(r2.stdout).not.toContain('interrompu');
    expect(existsSync(trace)).toBe(false);
    expect(lire(`${jobs}.complet-dernier`).trim()).toBe(mesure);
  });

  it('script distant : un complet-refus.txt plus ancien que le lancement du banc ne part pas dans le retour ; celui que ce banc a écrit, si, même tué ensuite', () => {
    const { t, racine, echange, sh, lancer, jobs } = banc('l1084r5-perime-');
    const trace = join(racine, 'complet-refus.txt'), contenu = (job: string) => execFileSync(TAR, ['-tzf', join(echange, job, 'retour.tar.gz')], { encoding: 'utf8' });
    mkdirSync(join(t, 'mb', 'racine'), { recursive: true }); // la racine de mini-blue garde la trace d'un banc complet d'avant
    writeFileSync(join(t, 'mb', 'racine', 'complet-refus.txt'), '2026-12-09T08:00:00.000Z\nrefus périmé resté sur mini-blue\n');
    const tue = lancer('', 'complet', 'pa', '--tue');
    const r = sh('recup');
    expect(r.status, r.stderr).toBe(0);
    expect(contenu(tue)).toContain('./runs/pa/b1/resultat.json');
    expect(contenu(tue)).not.toContain('complet-refus.txt');
    expect(existsSync(trace)).toBe(false); // rien de périmé posé ici
    expect(existsSync(`${jobs}.complet-dernier`)).toBe(false);
    expect(r.stdout).toContain('banc complet interrompu, rien mesuré');
    const refuse = lancer('', 'complet', 'pb', '--refus-tue'); // trace écrite pendant ce banc : plus récente que son lancement
    expect(ligne(sh('etat').stdout, refuse)).toContain('etat=retour en échec rc=inconnu');
    const r2 = sh('recup');
    expect(r2.status, r2.stderr).toBe(0);
    expect(contenu(refuse)).toContain('./complet-refus.txt');
    expect(lire(trace)).toContain('refusé pb');
    expect(lire(`${jobs}.complet-dernier`).trim()).toBe(refuse);
    expect(r2.stdout).not.toContain('interrompu');
  });
});

describe('5e revue L1084 : mineurs', () => {
  it('m1 : sans réglage, l\'attente du verrou de recup couvre le suivi d\'une réécriture (défaut de BANC_MB_ARCHIVE_S) plus 900 s de réception', () => {
    const { lancer, jobs, env } = banc('l1084r5-verrou-');
    const job = lancer(FAUX_BANC, 'court');
    const defaut = (script: string, nom: string) => Number(new RegExp(`\\$\\{${nom}:-(\\d+)\\}`).exec(lire(script))![1]);
    expect(defaut(DISTANT, 'BANC_MB_ARCHIVE_S')).toBe(900);
    expect(defaut(SCRIPT, 'BANC_MB_VERROU_S')).toBe(defaut(DISTANT, 'BANC_MB_ARCHIVE_S') + 900);
    const tenu = spawn('flock', [`${jobs}.recup.verrou`, 'sleep', '2'], { stdio: 'ignore' });
    attendreMs(300);
    const sans = { ...env }; delete sans.BANC_MB_VERROU_S;
    const r = spawnSync('bash', [SCRIPT, 'recup'], { env: sans, encoding: 'utf8' });
    tenu.kill();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain('attente, au plus 1800 s');
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(true);
  });

  it('m2 : l\'aide et la doc disent que BANC_MB_ARCHIVE_S et BANC_MB_ARCHIVE_DEPART_S se règlent sur mini-blue, pas ici', () => {
    const l = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { ...process.env, BANC_MB_TRANSPORT: 'local', BANC_MB_ECHANGE: '/nulle-part' } });
    expect(l.stdout).toContain('Ces deux délais sont des réglages de mini-blue (BANC_MB_ARCHIVE_S et');
    expect(l.stdout).toContain('posés ici, ils ne sont pas transmis par ssh');
    expect(l.stdout).toContain('BANC_MB_VERROU_S secondes (défaut 1800');
    const doc = lire(join(import.meta.dirname, '..', '..', 'docs', 'v2', 'banc.md'));
    expect(doc).toMatch(/`BANC_MB_ARCHIVE_S` et `BANC_MB_ARCHIVE_DEPART_S` sont des réglages de mini-blue[^.]*ne sont pas transmis/);
    expect(doc).not.toContain('défaut 600');
  });

  it('m3 : « faire de la place » seulement pour un disque plein ; une erreur de droits est citée, à corriger', () => {
    const { racine, sh, lancer, poser, f, jobs } = banc('l1084r5-conseil-');
    const job = lancer(FAUX_BANC, 'court');
    mkdirSync(join(racine, 'runs')); chmodSync(join(racine, 'runs'), 0o555);
    const droits = sh('recup');
    chmodSync(join(racine, 'runs'), 0o755);
    expect(droits.status).toBe(4);
    expect(droits.stderr).toMatch(new RegExp(`${job} fini, copie dans \\S+ impossible : EACCES: permission denied[^\\n]* : rien marqué ramené, corriger cette erreur puis relancer banc-mini-blue\\.sh recup`));
    expect(droits.stderr).not.toContain('faire de la place');
    expect(existsSync(join(jobs, job, 'recupere'))).toBe(false);
    poser('plein-x');
    const plein = sh('recup');
    expect(plein.status).toBe(4);
    expect(plein.stderr).toContain('No space left on device : rien marqué ramené, faire de la place puis relancer banc-mini-blue.sh recup');
    expect(plein.stderr).not.toContain('corriger cette erreur');
    rmSync(f('plein-x'));
    expect(sh('recup').status).toBe(0);
    expect(recupere(jobs, job)).toMatch(/^transcripts=5$/m);
  });
});
