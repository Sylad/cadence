// L963 : la porte d'un lot qui change un verrou de dépendances (package-lock.json) joue sur des node_modules installés depuis ce verrou.
// Vécu finance L168 (29-11) : porte verte, CI rouge sur react-router 1.170 — la lecture des écarts (scripts/environnement-porte.mjs) compare les
// versions du verrou à celles qu'elle trouve installées ; elle ne voit ni un paquet de trop, ni un verrou que npm ci refuse (package.json désaccordé),
// ni ce qu'un « npm install » de la session a laissé. La CI, elle, joue npm ci depuis le verrou. Un verrou changé contre la référence (la cible du
// run, origin/main pour verify --gate) fait donc jouer npm ci avant la porte, sauf si node_modules porte la marque d'un npm ci de la porte
// fait depuis ce verrou exact. JavaScript sans dépendance, lu par environnement-porte.mjs ; sa déclaration est verrou-lot.d.mts.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Dans node_modules, l'empreinte du package-lock.json depuis lequel la porte a joué npm ci. */
export const MARQUE = '.cadence-verrou';
/** Les références essayées par verify --gate, dans l'ordre : la première qui existe est celle du lot. */
const REFERENCES = ['origin/HEAD', 'origin/main', 'main', 'origin/master', 'master'];

const empreinte = (contenu) => createHash('sha256').update(contenu).digest('hex');
const lire = (f) => {
  try {
    return readFileSync(f);
  } catch {
    return null;
  }
};
const existe = (racine, ref) => spawnSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: racine }).status === 0;

/** La référence contre laquelle verify --gate lit les verrous changés : origin/HEAD, origin/main, main, origin/master ou master ; null hors d'un dépôt. */
export function referenceParDefaut(racine) {
  return REFERENCES.find((r) => existe(racine, r)) ?? null;
}

/**
 * Le package-lock.json de `dossier` changé contre `reference`, sans node_modules installé depuis lui par la porte (marque absente ou d'un autre
 * verrou) : rend `reference`, sinon null. Un dossier sans node_modules n'est pas jugé (aucune installation locale à refaire) ; une référence
 * illisible non plus ; un verrou absent à la référence (projet neuf) est changé.
 */
export function verrouChange(racine, dossier, reference) {
  if (!reference || !existsSync(join(dossier, 'node_modules'))) return null;
  const verrou = lire(join(dossier, 'package-lock.json'));
  if (!verrou || lire(join(dossier, 'node_modules', MARQUE))?.toString().trim() === empreinte(verrou)) return null;
  if (!existe(racine, reference)) return null;
  const chemin = relative(racine, join(dossier, 'package-lock.json')).split(sep).join('/');
  const r = spawnSync('git', ['show', `${reference}:./${chemin}`], { cwd: racine, maxBuffer: 1 << 28 });
  return r.status === 0 && r.stdout.equals(verrou) ? null : reference;
}

/** Après un npm ci réussi de la porte : node_modules marqué de l'empreinte du verrou. La marque d'un node_modules copié par liens durs
 * (cp -al, worktree d'un run) est retirée avant d'être écrite, jamais écrite à travers le lien dans celle de l'arbre principal. */
export function marquer(dossier) {
  const verrou = lire(join(dossier, 'package-lock.json')), f = join(dossier, 'node_modules', MARQUE);
  if (!verrou || !existsSync(join(dossier, 'node_modules'))) return;
  rmSync(f, { force: true });
  writeFileSync(f, `${empreinte(verrou)}\n`);
}

/** Une sortie de npm ci qui dit le verrou lui-même refusé (désaccord avec package.json, version introuvable) : la CI échouera pareil. */
const REFUS_DU_VERROU = /EUSAGE|in sync|Missing: .+ from lock file|Invalid: lock file|ERESOLVE|ETARGET|ENOVERSIONS|No matching version/;
export const verrouRefuse = (sortie) => REFUS_DU_VERROU.test(sortie);
