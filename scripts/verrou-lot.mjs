// L963 : la porte d'un lot qui change un verrou de dépendances (package-lock.json) joue sur des node_modules installés depuis ce verrou.
// Vécu finance L168 (29-11) : porte verte, CI rouge sur react-router 1.170 — la lecture des écarts (scripts/environnement-porte.mjs) compare les
// versions du verrou à celles qu'elle trouve installées ; elle ne voit ni un paquet de trop, ni un verrou que npm ci refuse (package.json désaccordé),
// ni ce qu'un « npm install » de la session a laissé. La CI, elle, joue npm ci depuis le verrou. Un verrou changé contre la référence (la cible du
// run, origin/main pour verify --gate) fait donc jouer npm ci avant la porte, sauf si node_modules porte la marque d'un npm ci de la porte
// fait depuis ce verrou exact. La marque vit dans node_modules et tient à ce node_modules (revue L963) : une marque commune au dépôt, hors de
// node_modules, faisait sauter npm ci à une copie jetable de verify --gate dont les node_modules, recopiés de l'arbre principal, ne venaient pas
// de ce verrou. JavaScript sans dépendance, lu par environnement-porte.mjs ; sa déclaration est verrou-lot.d.mts.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Dans node_modules, l'empreinte du verrou depuis lequel la porte y a joué npm ci et du node_modules qui en est sorti. */
export const MARQUE = '.cadence-verrou';
/** Les références essayées par verify --gate, dans l'ordre : la première qui existe est celle du lot. */
const REFERENCES = ['origin/HEAD', 'origin/main', 'main', 'origin/master', 'master'];

const lire = (f) => {
  try {
    return readFileSync(f);
  } catch {
    return null;
  }
};
/**
 * L'empreinte d'un node_modules installé depuis le verrou de `dossier` : package-lock.json et package.json (npm ci les juge ensemble), et
 * node_modules/.package-lock.json, que npm réécrit à chaque installation (revue L963) : un npm install fait ensuite dans ce node_modules, même
 * revenu ensuite au même verrou, ne porte plus la marque.
 */
function empreinte(dossier) {
  const h = createHash('sha256');
  for (const f of ['package-lock.json', 'package.json', join('node_modules', '.package-lock.json')]) h.update(lire(join(dossier, f)) ?? '').update('\0');
  return h.digest('hex');
}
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
  if (!verrou || lire(join(dossier, 'node_modules', MARQUE))?.toString().trim() === empreinte(dossier)) return null;
  if (!existe(racine, reference)) return null;
  const chemin = relative(racine, join(dossier, 'package-lock.json')).split(sep).join('/');
  const r = spawnSync('git', ['show', `${reference}:./${chemin}`], { cwd: racine, maxBuffer: 1 << 28 });
  return r.status === 0 && r.stdout.equals(verrou) ? null : reference;
}

/** Après un npm ci réussi de la porte : node_modules marqué de l'empreinte du verrou. La marque d'un node_modules copié par liens durs
 * (cp -al, worktree d'un run) est retirée avant d'être écrite, jamais écrite à travers le lien dans celle de l'arbre principal. */
export function marquer(dossier) {
  const f = join(dossier, 'node_modules', MARQUE);
  if (!existsSync(join(dossier, 'package-lock.json')) || !existsSync(join(dossier, 'node_modules'))) return;
  rmSync(f, { force: true });
  writeFileSync(f, `${empreinte(dossier)}\n`);
}

/** Une sortie de npm ci qui dit le verrou lui-même refusé (désaccord avec package.json, version introuvable) : la CI échouera pareil. */
const REFUS_DU_VERROU = /EUSAGE|in sync|Missing: .+ from lock file|Invalid: lock file|ERESOLVE|ETARGET|ENOVERSIONS|No matching version/;
export const verrouRefuse = (sortie) => REFUS_DU_VERROU.test(sortie);
