import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RafError } from '../plan/plan.js';
import { isObject, readYamlKey } from '../config/yaml-keys.js';
import { gitSpawnSync } from '../../scripts/git-tampon.mjs';

/**
 * Des versions publiées cassées, chaque correctif n'ayant bouché qu'un cas (2.0.0 et 2.0.1 sans v2/briefs/bras-A.md :
 * cadence run en mode léger plantait chez un utilisateur npm ; voir docs/releasing.md). Avant le tag,
 * cadence release essaie l'artefact réel : `npm pack` de HEAD (un worktree détaché : ce qui n'est pas commité n'y entre pas),
 * installation du tarball dans un dossier vide, puis des commandes de fumée lancées depuis ce paquet installé.
 */

const FUMEE_MS = 5 * 60_000;
const SORTIE_MAX = 4000;

/** Clé `release:` de cadence.yaml : `release.smoke`, les commandes de fumée (bash, une par entrée). */
export function readReleaseConfig(file: string): { smoke?: string[] } {
  const r = readYamlKey(file, 'release');
  if (r == null) return {};
  if (!isObject(r)) throw new RafError(`${file} : release doit être un objet { smoke }`);
  for (const k of Object.keys(r)) if (k !== 'smoke') throw new RafError(`${file} : release.${k} inconnu (attendu : smoke)`);
  if (r.smoke == null) return {};
  if (!Array.isArray(r.smoke) || r.smoke.some((c) => typeof c !== 'string' || !c.trim())) throw new RafError(`${file} : release.smoke doit être une liste de commandes non vides`);
  return { smoke: r.smoke.map((c: string) => c.trim()) };
}

/** Les bins de package.json, nom → fichier (un `bin` chaîne prend le nom du paquet, sans sa portée). */
function binsDeclares(pkg: Record<string, any>): [string, string][] {
  const bin = pkg.bin;
  const bins: [string, string][] = typeof bin === 'string'
    ? [[String(pkg.name ?? '').replace(/^@[^/]+\//, ''), bin]]
    : isObject(bin) ? Object.entries(bin).map(([n, f]) => [n, String(f)]) : [];
  return bins.filter(([n]) => n);
}

/** Les commandes à jouer : `release.smoke`, sinon `<bin> --help` pour chaque bin de package.json. */
export function commandesFumee(root: string, pkg: Record<string, any>): string[] {
  const declarees = readReleaseConfig(join(root, 'cadence.yaml')).smoke;
  if (declarees) return declarees;
  return binsDeclares(pkg).map(([n]) => `${n} --help`);
}

export type Sortie = { status: number | null; stdout?: string; stderr?: string; error?: Error };
/** Sortie et erreur d'un processus, en un texte. */
export const texteSortie = (r: Sortie) => `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`.trim();
/** La fin d'une sortie longue : ce qu'un refus montre. */
export const queueSortie = (s: string) => (s.length > SORTIE_MAX ? `…${s.slice(-SORTIE_MAX)}` : s);
const refus = (etape: string, r: Sortie) =>
  new RafError(`release : la fumée du paquet installé est rouge, rien n'est écrit — ${etape} (code ${r.status ?? r.error?.message ?? '?'})\n${queueSortie(texteSortie(r))}`);

/**
 * Les dossiers système gardés dans le PATH : bash, git et les outils de base des scripts de fumée. Le PATH appelant n'est pas repris :
 * il porte un cadence et un raf globaux (~/.local/bin, le bin de nvm), qui répondraient à la place d'un bin absent du paquet.
 */
const PATH_SYSTEME = ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'];

/**
 * L'environnement des commandes : PATH réduit au node_modules/.bin du dossier d'installation, au node qui lance la release (seul
 * dans son dossier : celui de nvm porte aussi les paquets globaux) et aux dossiers système ; NODE_PATH vide (rien du node_modules
 * du dépôt) ; ni variables CADENCE_* d'une session ou d'un run, ni GIT_* d'un hook (elles viseraient un autre dépôt),
 * ni la configuration d'un npm parent.
 */
function environnement(bin: string, nodeSeul: string, paquet: string, root: string): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(sansNpmParent(process.env)).filter(([k]) => !k.startsWith('CADENCE_') && !k.startsWith('GIT_')));
  const PATH = [bin, nodeSeul, ...PATH_SYSTEME].join(':');
  return { ...env, PATH, NODE_PATH: '', CADENCE_FUMEE_PAQUET: paquet, CADENCE_FUMEE_RACINE: root };
}

/**
 * Un npm parent (`npm publish --dry-run`, `npm run release -- --ignore-scripts`…) passe sa configuration à ses scripts en
 * `npm_config_*` minuscules, que le npm enfant lit comme la sienne : sous `npm_config_dry_run=true`, `npm pack` écrit le nom du tarball,
 * sort en 0 et ne l'écrit pas (la suite jouée dans `npm publish --dry-run` en devient rouge). Les npm de la fumée et ses commandes
 * repartent sans elles ; seuls restent les emplacements (fichiers de configuration, cache, registre), d'où viennent l'accès au registre.
 * Les `NPM_CONFIG_*` majuscules sont posées par l'utilisateur ou son outil (setup-node), pas héritées d'un npm parent : gardées.
 */
const NPM_GARDEES = new Set(['npm_config_userconfig', 'npm_config_globalconfig', 'npm_config_cache', 'npm_config_registry']);
function sansNpmParent(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('npm_') || NPM_GARDEES.has(k)));
}

/** Les node_modules non suivis du dépôt, liés dans le worktree : `prepare` (tsc) y trouve ses outils sans `npm ci`. */
function lierDependances(root: string, wt: string): void {
  const r = spawnSync('find', [root, '-maxdepth', '3', '-name', '.git', '-prune', '-o', '-name', 'node_modules', '-prune', '-print'], { encoding: 'utf8' });
  for (const d of (r.stdout ?? '').split('\n').filter(Boolean)) {
    const cible = join(wt, d.slice(root.length + 1));
    if (existsSync(cible) || !existsSync(join(cible, '..'))) continue;
    symlinkSync(d, cible, 'dir');
  }
}

/** Fait le paquet de HEAD, l'installe dans un dossier vide et joue `commandes` ; lève au premier rouge, avec la commande et sa sortie. */
export function fumerPaquet(root: string, commandes: string[], out: (l: string) => void): void {
  const tmp = mkdtempSync(join(tmpdir(), 'cadence-fumee-'));
  const source = join(tmp, 'source');
  const git = (...a: string[]) => gitSpawnSync(a, { cwd: root, encoding: 'utf8' });
  const envNpm = sansNpmParent(process.env);
  try {
    const wt = git('worktree', 'add', '-q', '--detach', source, 'HEAD');
    if (wt.status !== 0) throw refus('git worktree add de HEAD', wt);
    lierDependances(root, source);
    const pack = spawnSync('npm', ['pack', '--pack-destination', tmp], { cwd: source, env: envNpm, encoding: 'utf8', maxBuffer: 64 << 20, timeout: FUMEE_MS });
    if (pack.status !== 0) throw refus('$ npm pack', pack);
    const fichier = readdirSync(tmp).find((f) => f.endsWith('.tgz'));
    if (!fichier) throw refus('$ npm pack (aucun .tgz produit)', pack);
    const pkg = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')) as Record<string, any>;
    const installe = join(tmp, 'installe');
    mkdirSync(installe);
    writeFileSync(join(installe, 'package.json'), '{ "name": "fumee", "private": true }\n');
    const npmI = spawnSync('npm', ['install', '--no-audit', '--no-fund', '--prefer-offline', join(tmp, fichier)], { cwd: installe, env: envNpm, encoding: 'utf8', maxBuffer: 64 << 20, timeout: FUMEE_MS });
    if (npmI.status !== 0) throw refus(`$ npm install ${fichier} (dans un dossier vide)`, npmI);
    const bin = join(installe, 'node_modules', '.bin');
    // npm installe sans un mot un paquet dont un bin déclaré manque (fichier absent de HEAD) : aucun lien dans .bin, rien ne le dit.
    for (const [n, f] of binsDeclares(pkg)) {
      if (!existsSync(join(bin, n))) throw refus(`bin ${n} déclaré dans package.json absent de node_modules/.bin du paquet installé`, { status: null, error: new Error(`${f} n'est pas dans ${fichier}`) });
    }
    out(`fumée du paquet : ${fichier} installé dans un dossier vide`);
    const nodeSeul = join(tmp, 'node-seul');
    mkdirSync(nodeSeul);
    symlinkSync(process.execPath, join(nodeSeul, 'node'));
    const env = environnement(bin, nodeSeul, join(installe, 'node_modules', pkg.name), root);
    commandes.forEach((c, i) => {
      const cwd = join(tmp, `essai-${i + 1}`);
      mkdirSync(cwd);
      const r = spawnSync('bash', ['-c', c], { cwd, env, encoding: 'utf8', maxBuffer: 64 << 20, timeout: FUMEE_MS });
      if (r.status !== 0) throw refus(`$ ${c}`, r);
      out(`  ✓ ${c}`);
    });
  } finally {
    git('worktree', 'remove', '--force', source);
    rmSync(tmp, { recursive: true, force: true });
    git('worktree', 'prune');
  }
}
