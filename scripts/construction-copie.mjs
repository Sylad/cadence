// L1377 : porte.gate.install construit-elle quelque chose depuis les sources de sa copie ? Si oui, un source corrigé doit la faire rejouer : la porte jugerait
// sinon le dist/ d'avant la correction. JavaScript sans dépendance.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dossiersDeDependances } from './copie-run.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

/** Les scripts que npm joue de lui-même à l'installation. */
const CYCLE = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];
/** Ce qui n'est pas une sortie de construction. */
const ECARTES = ['.git', '.cadence-run', '.cadence-avant-install', 'node_modules', '.venv', '__pycache__'];

/** Les venvs de `d` (cinq niveaux au plus), quel que soit leur nom. */
export const venvsDe = (d) => spawnSync('find', [d, '-maxdepth', '5', '-name', 'pyvenv.cfg', '-print0'], { encoding: 'utf8' }).stdout.split('\0').filter(Boolean).map(dirname);

const lireJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; } };
const entrees = (d) => { try { return readdirSync(d); } catch { return []; } };

/** npm joue un script de cycle de vie d'un package.json suivi. */
const scriptNpm = (racine, commande, suivis) => !commande.includes('--ignore-scripts')
  && suivis.filter((f) => /(^|\/)package\.json$/.test(f)).some((f) => CYCLE.some((s) => lireJson(join(racine, f))?.scripts?.[s]));

/** La commande a écrit, depuis `temoin`, un fichier non suivi dans un sous-dossier, hors dépendances et venvs (un journal à la racine n'est pas une sortie).
 * Par ctime : un `cp -p` de la commande garde la date de modification du source. */
function sortieEcrite(racine, temoin, venvs, suivis) {
  const ecartes = ECARTES.flatMap((n) => ['-o', '-name', n]).slice(1);
  const r = spawnSync('find', [racine, '(', ...ecartes, ')', '-prune', '-o', '-type', 'f', '-cnewer', temoin, '-print0'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  return r.stdout.split('\0').filter(Boolean).map((f) => relative(racine, f))
    .some((f) => f.includes('/') && !suivis.has(f) && !venvs.some((v) => join(racine, f).startsWith(`${v}/`)));
}

/** Vrai quand `url` (file://) vise la copie `racine` ou un de ses dossiers. */
function viseLaCopie(racine, url) {
  if (!url?.startsWith('file://')) return false;
  const vise = fileURLToPath(url);
  return [racine, realpathSync(racine)].some((r) => vise === r || vise.startsWith(`${r}/`));
}
/** Une venv porte la copie d'un dossier de la copie (« pip install . », sans -e). */
const sourceCopiee = (racine, venvs) => venvs.some((v) => entrees(join(v, 'lib')).some((python) => {
  const site = join(v, 'lib', python, 'site-packages');
  return entrees(site).filter((p) => p.endsWith('.dist-info')).some((p) => {
    const origine = lireJson(join(site, p, 'direct_url.json'));
    return Boolean(origine?.dir_info) && !origine.dir_info.editable && viseLaCopie(racine, origine.url);
  });
}));

/** Vrai quand la commande qui vient d'être jouée a construit depuis les sources de `racine` (`temoin` : fichier écrit juste avant elle) : un script de cycle de
 * vie de npm, une sortie écrite, ou une copie des sources dans une venv. Des dépendances seules ne le sont pas. */
export function construitDepuisLesSources(racine, commande, temoin) {
  const suivis = new Set(gitSpawnSync(['ls-files', '-z'], { cwd: racine, encoding: 'utf8' }).stdout.split('\0').filter(Boolean));
  const venvs = [...new Set([...venvsDe(racine), ...dossiersDeDependances(racine).filter((d) => d.endsWith('.venv')).map((d) => join(racine, d))])];
  return scriptNpm(racine, commande, [...suivis]) || sortieEcrite(racine, temoin, venvs, suivis) || sourceCopiee(racine, venvs);
}
