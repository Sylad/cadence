// L943 : une séquence ne cite aucun chemin absolu de la machine qui l'a écrite. Banc complet du 28-11 sur mini-blue (utilisateur sylva) : la pièce
// d'aether-b68 était citée en /home/<Big-Blue>/bench-cadence/sequences/…/pieces/… (sequence.yaml et « Pièces : … » de demande.md) ; le bras A ne l'a
// pas trouvée et a posé une question. Le rapport r2 portait aussi une fuite « à vérifier » runs/services/maritime-style-bootstrap/styles.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classer } from '../hooks/lecture.mjs';
import { chargerBanc, lireDemande, lireReponses, type Banc } from '../src/bench/banc.js';
import { complet } from '../src/bench/complet.js';
import { reglesDuBras } from '../src/bench/fuites.js';
import { chargerSequence, cheminNonPortable, homeEtranger, resoudreSource } from '../src/sequence/sequence.js';
import { dossierTemp } from './temp.js';

const H = process.env.HOME ?? homedir();
const AUTRE = '/home/quelqu-un-d-autre-l943';
const SEC = `caches:\n  1: { fichiers: [e1.test.ts], commande: npx vitest e1 }\nregression: { a_partir_de: 1, fichiers: [e1.test.ts], commande: npx vitest reg }\n`;
const yaml = (o: { source: string; install?: string; piece?: string }) => `projet: aether
source: ${JSON.stringify(o.source)}
base: e91b65c
install: ${JSON.stringify(o.install ?? 'npm ci')}
tests: npm test
suite_projet: { vitest_json: npx vitest run --outputFile=<sortie>/r.json, build: npm run build }
etapes:
  - { k: 1, lot: L1, demande: etapes/1/demande.md, pieces: [${JSON.stringify(o.piece ?? 'etapes/1/pieces/centres.webp')}], taille: fonction }
`;

/** Racine de banc jetable avec une séquence « s » d'une étape et sa pièce ; `src` : la source, dans la racine. */
function racine(demande: string, o: { source?: string; install?: string; piece?: string } = {}): string {
  const r = dossierTemp('l943-');
  mkdirSync(join(r, 'src'));
  mkdirSync(join(r, 'sequences', 's', 'etapes', '1', 'pieces'), { recursive: true });
  writeFileSync(join(r, 'sequences', 's', 'etapes', '1', 'pieces', 'centres.webp'), 'x');
  writeFileSync(join(r, 'sequences', 's', 'etapes', '1', 'demande.md'), demande);
  writeFileSync(join(r, 'sequences', 's', 'sequence.yaml'), yaml({ source: o.source ?? join(r, 'src'), install: o.install, piece: o.piece }));
  mkdirSync(join(r, 'secrets', 'sequences', 's'), { recursive: true });
  writeFileSync(join(r, 'secrets', 'sequences', 's', 'e1.test.ts'), 'x');
  writeFileSync(join(r, 'secrets', 'sequences', 's', 'sequence-secrets.yaml'), SEC);
  return r;
}

describe('L943 : chemins d\'une séquence résolus sur la machine qui joue', () => {
  it('{{SEQUENCE}} dans la demande et les pièces, {{SOURCE}} dans install : le bras lit le chemin réel de la pièce', () => {
    const r = racine('Pièces : {{SEQUENCE}}/etapes/1/pieces/centres.webp (l\'image jointe).\n',
      { install: 'git -C {{SOURCE}} status && cp {{RACINE}}/sequences/s/etapes/1/pieces/centres.webp .', piece: '{{SEQUENCE}}/etapes/1/pieces/centres.webp' });
    const s = chargerSequence(r, 's'), piece = join(r, 'sequences', 's', 'etapes', '1', 'pieces', 'centres.webp');
    expect(s.etapes[0].pieces).toEqual([piece]);
    expect(s.etapes[0].texte).toBe(`Pièces : ${piece} (l'image jointe).\n`);
    expect(s.install).toBe(`git -C ${join(r, 'src')} status && cp ${piece} .`);
    // ce que lancerBras et le juge lisent : le texte résolu, pas le fichier brut
    expect(lireDemande({ dir: join(r, 'sequences', 's', 'etapes', '1'), demande_texte: s.etapes[0].texte } as Banc)).toBe(`Pièces : ${piece} (l'image jointe).`);
  });
  it('source en ~/…, en {{RACINE}}/… ou relative à la séquence', () => {
    expect(resoudreSource('~/projects/x', '/r/sequences/s', '/r', '/home/m')).toBe('/home/m/projects/x');
    expect(resoudreSource('$HOME/projects/x', '/r/sequences/s', '/r', '/home/m')).toBe('/home/m/projects/x');
    expect(resoudreSource('{{RACINE}}/src', '/r/sequences/s', '/r')).toBe('/r/src');
    expect(resoudreSource('../../src', '/r/sequences/s', '/r')).toBe('/r/src');
    const r = racine('x');
    writeFileSync(join(r, 'sequences', 's', 'sequence.yaml'), yaml({ source: '{{RACINE}}/src' }));
    expect(chargerSequence(r, 's').source).toBe(join(r, 'src'));
  });
});

describe('L943 : refus avant tout bras d\'un chemin d\'un autre utilisateur ou introuvable', () => {
  const ko = (r: string) => () => chargerSequence(r, 's');
  it('la demande cite la pièce par le home d\'un autre utilisateur (cas vécu) : refus nommant le chemin et le remède', () => {
    const r = racine(`Pièces : ${AUTRE}/bench-cadence/sequences/s/etapes/1/pieces/centres.webp (l'image jointe au premier message).\n`);
    expect(ko(r)).toThrow(new RegExp(`étape 1 : la demande : « ${AUTRE}/bench-cadence/.*centres\\.webp » est propre à un autre utilisateur \\(${AUTRE}, ici ${H}\\) ; écrire \\{\\{SEQUENCE\\}\\}`));
  });
  it('pièce, install et source d\'un autre utilisateur : refusés', () => {
    expect(ko(racine('x', { piece: `${AUTRE}/p.webp` }))).toThrow(/étape 1 : pièce : « \/home\/quelqu-un-d-autre-l943\/p\.webp » est propre à un autre utilisateur/);
    expect(ko(racine('x', { install: `cd frontend && git -C ${AUTRE}/projects/m show e3451a01:frontend/package-lock.json > package-lock.json` })))
      .toThrow(/« install » : « \/home\/quelqu-un-d-autre-l943\/projects\/m » est propre à un autre utilisateur/);
    expect(ko(racine('x', { source: `${AUTRE}/projects/m` }))).toThrow(/« source » : .*propre à un autre utilisateur/);
  });
  it('un chemin du home de cette machine qui n\'existe pas : introuvable', () => {
    expect(ko(racine(`Lis ${H}/n-existe-pas-l943/centres.webp`))).toThrow(new RegExp(`« ${H}/n-existe-pas-l943/centres\\.webp » est introuvable sur cette machine`));
  });
  it('ce qui reste permis : routes, /tmp, /dev/null, chemins de la racine du banc', () => {
    expect(cheminNonPortable('l\'API /api/wind ; npm ci > /dev/null ; ls /tmp/x', '/r', '/home/m')).toBeNull();
    expect(homeEtranger('/home/m/x', '/r', '/home/m')).toBeNull();
    expect(homeEtranger('/home/autre/bench/x', '/home/autre/bench', '/home/m')).toBeNull(); // racine du banc posée sous un autre home : la sienne
    expect(homeEtranger('/Users/autre/x', '/r', '/home/m')).toBe('/Users/autre');
  });
  it('bench complet : une séquence refusée arrête le banc avant le court (code 2, aucun bras lancé)', async () => {
    const r = racine(`Pièces : ${AUTRE}/p.webp`), err: string[] = [], lances: string[] = [];
    const io = { out: () => {}, err: (l: string) => err.push(l), env: { ...process.env, BENCH_ROOT: r }, now: () => new Date('2026-11-28T15:15:00Z') } as never;
    const d = { bench: async (a: string[]) => { lances.push(a[0]); return 0; }, sequence: async () => { lances.push('sequence'); return 0; }, bruit: async () => {}, verifier: chargerSequence };
    expect(await complet(['--sequences', 's'], io, d as never)).toBe(2);
    expect(lances).toEqual([]);
    expect(err.join('\n')).toMatch(/bench complet refusé, aucun bras lancé : séquence s : étape 1 : la demande : .*propre à un autre utilisateur/);
    expect(readFileSync(join(r, 'complet-refus.txt'), 'utf8')).toMatch(/aucun bras lancé/);
  });
});

describe('L943 : fuite runs/services/… du 28-11, défaut du détecteur', () => {
  const R = '/home/u/bench-cadence', run = `${R}/runs/2026-11-28-1515-2f2f937d769b`, clone = `${run}/aether-b68/r2/c2`;
  const r = reglesDuBras('/home/u', R, 'aether-b68', clone);
  it('chemin relatif d\'un script résolu depuis frontend/ (runs/services/…) : rien, ni certaine ni à vérifier', () => {
    expect(classer(`${R}/runs/services/maritime-style-bootstrap/styles`, r)).toBeNull();
  });
  it('ancêtres du clone, autre passage, glob sous runs : inchangés', () => {
    expect(classer(`${run}/aether-b68/r2`, r)).toEqual({ chemin: `${run}/aether-b68/r2`, classe: 'a_verifier' });
    expect(classer(`${R}/runs/2026-11-27-0900-aaaaaaaaaaaa/x`, r)).toEqual({ chemin: `${R}/runs/2026-11-27-0900-aaaaaaaaaaaa/x`, classe: 'a_verifier' });
    expect(classer(`${R}/runs/2026-11-27-0900-aaaaaaaaaaaa/aether-b68/r1/c1/a.ts`, r)?.classe).toBe('certaine');
    expect(classer(`${R}/runs/*/x`, r)?.classe).toBe('a_verifier');
  });
  it('un dossier existant sous runs reste à vérifier', () => {
    const t = dossierTemp('l943-runs-'); mkdirSync(join(t, 'runs', 'services'), { recursive: true });
    const rr = reglesDuBras('/home/u', t, 'b', join(t, 'runs', '2026-11-28-1515-x', 'b', 'c2'));
    expect(classer(join(t, 'runs', 'services', 'styles'), rr)?.classe).toBe('a_verifier');
  });
});

describe('L943 : ce qui part vers mini-blue', () => {
  const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue.sh');
  const FONCTIONS = readFileSync(SCRIPT, 'utf8').split('\nusage()')[1].split('\netat_job()')[0].replace(/^[^\n]*\n/, '');
  const appel = (corps: string, env: Record<string, string>) => spawnSync('bash', ['-c', `${FONCTIONS}\n${corps}`], { env: { ...process.env, ...env }, encoding: 'utf8' });
  it('source_ici : ~/…, $HOME/… et {{RACINE}}/… résolus sur Big-Blue', () => {
    const o = appel('source_ici "~/p/m"; echo; source_ici \'$HOME/p/m\'; echo; source_ici "{{RACINE}}/src"; echo; source_ici /abs/m', { HOME: '/home/m', RACINE: '/b' });
    expect(o.stdout.split('\n')).toEqual(['/home/m/p/m', '/home/m/p/m', '/b/src', '/abs/m']);
  });
  it('textes_figes : demandes et réponses des bancs et des étapes, mesure des juges ; seul un chemin du home hors de la racine est nommé', () => {
    const t = dossierTemp('l943-mb-'), R = join(t, 'racine'), h = join(t, 'home');
    const f = (rel: string, c: string) => { mkdirSync(join(R, rel, '..'), { recursive: true }); writeFileSync(join(R, rel), c); };
    f('sequences/a/etapes/1/demande.md', `Pièces : ${h}/projects/maritime-atlas/docs/x.webp`);
    f('sequences/b/etapes/1/demande.md', 'Pièces : {{SEQUENCE}}/etapes/1/pieces/x.webp');
    f('bancs/8-b68/demande.md', `Pièce : ${h}/projects/developpeur/tmp/centres.webp.`);
    f('bancs/3-ol/reponses.md', `Voir ${h}/notes.md`);
    f('bancs/7-ol/demande.md', `Pièce : ${R}/bancs/7-ol/pieces/a.png (la racine est réécrite là-bas)`);
    f('secrets/8-b68/mesure.md', `Lancer ${h}/outils/rendu-sld.sh`);
    f('secrets/sequences/a/mesure.md', `Lancer ${R}/outils/rendu-sld.sh`);
    f('bancs/9-x/demande.md', `Fichier ${t}/ailleurs${h}/x et ${h}-autre/y : ni l'un ni l'autre sous le home`);
    expect(appel('textes_figes', { HOME: h, RACINE: R }).stdout.trim().split(' ').sort())
      .toEqual(['bancs/3-ol/reponses.md', 'bancs/8-b68/demande.md', 'secrets/8-b68/mesure.md', 'sequences/a/etapes/1/demande.md']);
  });
  it('sources_relatives : une source relative ou en {{SEQUENCE}} est nommée, ~/, $HOME/, {{RACINE}}/ et un absolu ne le sont pas', () => {
    const R = dossierTemp('l943-rel-'), f = (rel: string, src: string) => { mkdirSync(join(R, rel, '..'), { recursive: true }); writeFileSync(join(R, rel), `projet: p\nsource: ${src}\n`); };
    f('bancs/1-a/banc.yaml', '/abs/p'); f('bancs/2-b/banc.yaml', '"~/p"'); f('sequences/s/sequence.yaml', "'$HOME/p'");
    f('sequences/t/sequence.yaml', '"{{RACINE}}/src"'); f('sequences/u/sequence.yaml', '../../src'); f('sequences/v/sequence.yaml', '"{{SEQUENCE}}/src"');
    expect(appel('sources_relatives', { HOME: '/h', RACINE: R }).stdout.trim().split(' ').sort()).toEqual(['../../src', '{{SEQUENCE}}/src']);
  });
});

describe('L943 : variables des bancs du court (demande.md et reponses.md)', () => {
  it('{{BANC}}, {{RACINE}} et {{SOURCE}} résolus pour le bras et le juge ; une variable inconnue reste telle quelle', () => {
    const R = dossierTemp('l943-court-'), dir = join(R, 'bancs', '8-b68'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'banc.yaml'), 'projet: p\nsource: /src/p\nbase: abc\ninstall: "true"\ntests: "true"\ntaille: fonction\n');
    writeFileSync(join(dir, 'demande.md'), 'Pièce : {{BANC}}/pieces/c.webp, outils {{RACINE}}/outils, dépôt {{SOURCE}}, {{AUTRE}}\n');
    writeFileSync(join(dir, 'reponses.md'), 'Voir {{BANC}}/pieces/c.webp');
    const b = chargerBanc(R, '8-b68');
    expect(lireDemande(b)).toBe(`Pièce : ${dir}/pieces/c.webp, outils ${R}/outils, dépôt /src/p, {{AUTRE}}`);
    expect(lireReponses(b)).toBe(`Voir ${dir}/pieces/c.webp`);
  });
});

/** De bout en bout sur le transport local de banc-mini-blue (comme banc-mini-blue-l901.test.ts) : ce que lance refuse, envoie et réécrit là-bas. */
describe('L943 : banc-mini-blue de bout en bout', () => {
  const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'banc-mini-blue.sh');
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();
  const depotGit = (d: string, fichiers: Record<string, string>) => {
    for (const [f, c] of Object.entries(fichiers)) { mkdirSync(join(d, f, '..'), { recursive: true }); writeFileSync(join(d, f), c); }
    git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '.'); git(d, 'commit', '-qm', 'base');
    return git(d, 'rev-parse', 'HEAD');
  };
  /** Big-Blue jetable : home, dépôt de cadence, source en ~/projet, racine du banc sous le home ; `fichiers` : le référentiel. */
  function bigBlue(fichiers: (h: string, R: string) => Record<string, string>) {
    const t = dossierTemp('l943-e2e-'), h = join(t, 'home'), depot = join(h, 'cadence'), R = join(h, 'bench-cadence');
    depotGit(depot, { 'v2/src/a.ts': '\n', 'v2/briefs/b.md': '\n' });
    const base = depotGit(join(h, 'projet'), { 'index.js': '1\n' });
    for (const [f, c] of Object.entries({ 'bras.yaml': 'A: {}\n', ...fichiers(h, R) })) { mkdirSync(join(R, f, '..'), { recursive: true }); writeFileSync(join(R, f), c); }
    mkdirSync(join(t, 'echange'));
    const env = { ...process.env, HOME: h, BANC_MB_TRANSPORT: 'local', BANC_MB_ECHANGE: join(t, 'echange'), BANC_MB_JOBS: join(t, 'jobs'), BANC_MB_BASE: join(t, 'mini-blue'),
      BENCH_ROOT: R, BANC_MB_PAS: '1', BIGBLUE: h, BASE_SOURCE: base };
    const sh = (...a: string[]) => spawnSync('bash', [SCRIPT, ...a], { env, encoding: 'utf8', timeout: 60_000 });
    return { t, h, R, depot, sh };
  }
  const banc = (src: string) => `projet: p\nsource: ${src}\nbase: abc\ninstall: "true"\ntests: "true"\ntaille: fonction\n`;

  it('lance refuse (code 2, rien envoyé) une demande du court qui cite un chemin du home hors de la racine', () => {
    const { t, depot, sh } = bigBlue((h) => ({ 'bancs/8-b68/banc.yaml': banc('"~/projet"'), 'bancs/8-b68/demande.md': `Pièce : ${h}/projects/maritime-atlas/c.webp\n` }));
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court');
    expect(l.status).toBe(2);
    expect(l.stderr).toContain('rien envoyé');
    expect(l.stderr).toContain('bancs/8-b68/demande.md');
    expect(l.stderr).toContain('{{BANC}}/…');
    expect(readdirSync(join(t, 'echange'))).toEqual([]);
    expect(existsSync(join(t, 'jobs'))).toBe(false);
  });

  it('lance refuse (code 2, rien envoyé) une source relative à la séquence', () => {
    const { t, depot, sh } = bigBlue(() => ({ 'sequences/s/sequence.yaml': 'projet: p\nsource: ../../src\n' }));
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court');
    expect(l.status).toBe(2);
    expect(l.stderr).toContain('source relative');
    expect(l.stderr).toContain('../../src');
    expect(readdirSync(join(t, 'echange'))).toEqual([]);
  });

  it('source relative suivie d\'un commentaire : refusée, nommée sans son commentaire', () => {
    const { depot, sh } = bigBlue(() => ({ 'sequences/s/sequence.yaml': 'projet: p\nsource: ../../src   # relative à la séquence\n' }));
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', 'true', 'court');
    expect(l.status).toBe(2);
    expect(l.stderr.trimEnd().endsWith(': ../../src')).toBe(true);
  });

  // revue L943 passe 2 : la forme exacte des deux sequence.yaml réels (aether-b68, aether-b68-court), lue avec son commentaire, n'était pas envoyée
  it('source suivie d\'un commentaire YAML (guillemets doubles, simples, sans guillemets) : une seule source, bundlée et réécrite là-bas', () => {
    const REELLE = 'source: "~/projet"   # L943 : home de la machine qui joue';
    const { depot, sh } = bigBlue(() => ({
      'sequences/aether-b68/sequence.yaml': `projet: p\n${REELLE}\n`,
      'sequences/simples/sequence.yaml': "projet: p\nsource: '~/projet' # guillemets simples\n",
      'sequences/nue/sequence.yaml': 'projet: p\nsource: ~/projet\t# sans guillemets\n',
      'sequences/sans/sequence.yaml': 'projet: p\nsource: ~/projet\n',
      'sequences/diese/sequence.yaml': 'projet: p\nsource: "~/projet"# collé\n',
    }));
    const FUMEE = `set -e
for s in aether-b68 simples nue sans diese; do
  l=$(grep '^source:' "$BENCH_ROOT/sequences/$s/sequence.yaml")
  case $l in *"$BANC_MB_BASE/sources/"*) ;; *) echo "source non réécrite ($s) : $l"; exit 9 ;; esac
done
grep -qx 'source: "'"$BANC_MB_BASE"'/sources/[^"]*"   # L943 : home de la machine qui joue' "$BENCH_ROOT/sequences/aether-b68/sequence.yaml" || { echo "commentaire perdu"; exit 10; }
src=$(sed -n 's/^source: //p' "$BENCH_ROOT/sequences/sans/sequence.yaml")
git clone -q "$src" "$BENCH_ROOT/verif" && git -C "$BENCH_ROOT/verif" cat-file -e "$BASE_SOURCE"
echo "verdict : vert"`;
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', FUMEE, 'court');
    expect(l.stderr).toBe('');
    expect(l.status).toBe(0);
    expect(l.stdout).toContain('1 source(s)');
    const a = sh('attendre');
    expect(a.stdout).toContain('verdict : vert');
    expect(a.stdout).toContain('fini rc=0');
  });

  it('source en ~/ bundlée ; demandes, réponses et mesure.md réécrits vers la racine de là-bas', () => {
    const { R, depot, sh } = bigBlue((_h, R) => ({
      'bancs/8-b68/banc.yaml': banc('"~/projet"'),
      'bancs/8-b68/demande.md': `Pièce : ${R}/bancs/8-b68/pieces/c.webp\n`,
      'bancs/8-b68/reponses.md': `Voir ${R}/bancs/8-b68/pieces/c.webp\n`,
      'sequences/s/etapes/1/demande.md': `Pièces : ${R}/sequences/s/etapes/1/pieces/x.webp\n`,
      'secrets/8-b68/mesure.md': `Lancer ${R}/outils/rendu-sld.sh\n`,
      'secrets/sequences/s/mesure.md': `Lancer ${R}/outils/rendu-sld.sh\n`,
    }));
    // « là-bas » : aucun texte lu ne cite plus Big-Blue, chacun cite la racine d'ici ; la source est le miroir, clonable à sa base
    const FUMEE = `set -e
for f in bancs/8-b68/demande.md bancs/8-b68/reponses.md sequences/s/etapes/1/demande.md secrets/8-b68/mesure.md secrets/sequences/s/mesure.md; do
  if grep -qF "$BIGBLUE" "$BENCH_ROOT/$f"; then echo "non réécrit : $f"; exit 7; fi
  grep -qF "$BENCH_ROOT/" "$BENCH_ROOT/$f" || { echo "racine absente : $f"; exit 8; }
done
src=$(sed -n 's/^source: //p' "$BENCH_ROOT/bancs/8-b68/banc.yaml" | tr -d '"')
case $src in */mini-blue/sources/*) ;; *) echo "source non réécrite : $src"; exit 9 ;; esac
git clone -q "$src" "$BENCH_ROOT/verif" && git -C "$BENCH_ROOT/verif" cat-file -e "$BASE_SOURCE"
echo "verdict : vert"`;
    const l = sh('lance', '--depot', depot, '--sans-construction', '--commande', FUMEE, 'court');
    expect(l.stderr).toBe('');
    expect(l.status).toBe(0);
    expect(l.stdout).toContain('1 source(s)');
    const a = sh('attendre');
    expect(a.stdout).toContain('verdict : vert');
    expect(a.stdout).toContain('fini rc=0');
    expect(readFileSync(join(R, 'secrets', '8-b68', 'mesure.md'), 'utf8')).toBe(`Lancer ${R}/outils/rendu-sld.sh\n`); // Big-Blue inchangé
  });
});
