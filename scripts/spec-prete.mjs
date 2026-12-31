// L1327 : une spec d'écran est « prête » quand `cadence spec pret` a passé la fiche au programme, aux relecteurs du projet, puis à une lecture à
// l'aveugle sans question. Ce module dit ce que contient une spec (la fiche, sa maquette et les fichiers qu'elles nomment), où est écrit le résultat et
// s'il vaut encore : le résultat porte l'empreinte de chaque fichier, et toute modification l'annule. Il sert à la commande (src/spec-pret.ts), qui écrit
// le résultat, et à la garde de cadence run (garde-spec.mjs), qui le lit. JavaScript, comme maquette-du-run.mjs : v2 l'importe hors de son rootDir.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import { gitSpawnSync } from './git-tampon.mjs';
import { argShell } from './porte-rapide.mjs';

const estObjet = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const posix = (p) => p.split(sep).join('/');

/** Le résultat de `cadence spec pret`, à côté de la fiche : `fiche.yaml` → `fiche.pret.json`. */
export const resultatDe = (fiche) => `${fiche.replace(/\.ya?ml$/i, '')}.pret.json`;

/** Le chemin de `f` relatif au dépôt quand c'est un fichier qui s'y trouve vraiment (lien symbolique suivi), sinon null. */
function dansLeDepot(repo, f) {
  try {
    const racine = realpathSync(repo), rel = relative(racine, realpathSync(f));
    return statSync(f).isFile() && !rel.startsWith('..') && !isAbsolute(rel) ? posix(relative(resolve(repo), resolve(f))) : null;
  } catch { return null; }
}

/** Ce qu'une page, une feuille de style ou un script charge : `src`, `poster`, `srcset`, `<link href>`, `<image href>`, `<use href>`, `<object data>`, `url()`, `@import`,
 * import de module. Un lien `<a href>` n'est pas suivi. */
const CHARGE = [
  /\s(?:src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi,
  /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]+))\s*\)/gi,
  /@import\s+(?:"([^"]*)"|'([^']*)')/gi,
  /\b(?:from|import)\s*(?:\(\s*)?(?:"(\.{1,2}\/[^"]*)"|'(\.{1,2}\/[^']*)')/g,
];
const BALISE_LIEE = /<(?:link|image|feImage|use|object)\b[^<>]*/gi;
const HREF = /\s(?:xlink:href|href|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const SRCSET = /\s(?:image)?srcset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
/** Les adresses d'un `srcset` : « a.png 1x, b.png 2x », la virgule collée ou non au descripteur ; une virgule au milieu d'une adresse en fait partie. */
function adressesSrcset(valeur) {
  const out = [];
  let adresse = true;
  for (const mot of valeur.split(/\s+/).filter(Boolean)) {
    const suite = adresse ? mot : mot.includes(',') ? mot.slice(mot.indexOf(',') + 1) : null;
    if (suite) out.push(suite.replace(/,$/, ''));
    adresse = suite === '' || !!suite?.endsWith(',');
  }
  return out;
}
const TEXTE = new Set(['.html', '.htm', '.css', '.svg', '.js', '.mjs']);
/** Les chemins locaux que `texte` charge ; une adresse (`https:`, `data:`, `//`), une ancre et un chemin absolu du site ne sont pas des fichiers de la spec. */
function charges(texte) {
  const valeur = (m) => (m[1] ?? m[2] ?? m[3] ?? '').trim();
  const lus = [...CHARGE.flatMap((r) => [...texte.matchAll(r)]), ...(texte.match(BALISE_LIEE) ?? []).flatMap((l) => [...l.matchAll(HREF)])].map(valeur);
  const liens = [...lus, ...[...texte.matchAll(SRCSET)].flatMap((m) => adressesSrcset(valeur(m)))].map((l) => l.split(/[?#]/)[0]);
  return [...new Set(liens)].filter((l) => l && !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(l));
}
const decode = (l) => { try { return decodeURIComponent(l); } catch { return l; } };

/** `depart` et tout ce qu'il charge, de proche en proche ; `manquants` : les liens qui ne mènent à aucun fichier du dépôt. */
function suivre(repo, depart, vus, manquants) {
  const f = dansLeDepot(repo, join(repo, depart));
  if (!f) { manquants.add(depart); return; }
  if (vus.has(f)) return;
  vus.add(f);
  if (!TEXTE.has(extname(f).toLowerCase())) return;
  for (const l of charges(readFileSync(join(repo, f), 'utf8'))) suivre(repo, posix(relative(repo, resolve(repo, dirname(f), decode(l)))), vus, manquants);
}

const CAPTURE = /^maquette.*\.(?:png|jpe?g|webp)$/i;
/** Les captures de la maquette `m` : les images `maquette*` de son dossier. */
const captures = (repo, m) => readdirSync(join(repo, dirname(m))).filter((f) => CAPTURE.test(f)).map((f) => posix(join(dirname(m), f)));

/** La fiche lue, ou l'erreur qui empêche de la lire. */
export function lireFiche(repo, fiche) {
  try {
    const doc = parse(readFileSync(join(repo, fiche), 'utf8'));
    return estObjet(doc) ? { doc } : { erreur: 'la fiche n\'est pas un objet YAML' };
  } catch (e) { return { erreur: String(e.message).split('\n')[0] }; }
}

/**
 * Les fichiers de la spec, relatifs au dépôt et triés : la fiche, sa maquette (`ecran.maquette`, `ecran.maquette_ecran`), les captures à côté et tout ce que
 * la maquette charge. C'est ce que reçoit la lecture à l'aveugle, et ce que l'empreinte couvre. `maquettes` : celles qui existent.
 */
export function piecesSpec(repo, fiche) {
  const { doc, erreur } = lireFiche(repo, fiche), vus = new Set([posix(fiche)]), manquants = new Set();
  const nommees = [doc?.ecran?.maquette, doc?.ecran?.maquette_ecran].filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim().split('#')[0]);
  for (const m of nommees) suivre(repo, posix(m), vus, manquants);
  const maquettes = [...new Set(nommees.map((m) => dansLeDepot(repo, join(repo, m))).filter(Boolean))];
  for (const c of maquettes.flatMap((m) => captures(repo, m))) suivre(repo, c, vus, manquants);
  return { fichiers: [...vus].sort(), maquettes, manquants: [...manquants].sort(), ...(erreur ? { erreur } : {}) };
}

/** L'empreinte (sha256) de chaque fichier, par chemin. */
export const empreinteSpec = (repo, fichiers) => Object.fromEntries(fichiers.map((f) => [f, createHash('sha256').update(readFileSync(join(repo, f))).digest('hex')]));

/** Les fichiers dont l'empreinte diffère : changés, ajoutés ou retirés depuis. */
export function changesDepuis(avant, apres) {
  return [...new Set([...Object.keys(avant), ...Object.keys(apres)])].filter((f) => avant[f] !== apres[f]).sort();
}

const ETATS = ['prete', 'relecture', 'relue', 'questions', 'humain'];
/** Le résultat écrit par `cadence spec pret` : null sans fichier, `{ erreur }` quand il ne se lit pas ou n'en est pas un. */
export function lireResultat(repo, fiche) {
  const f = join(repo, resultatDe(fiche));
  if (!existsSync(f)) return null;
  let r;
  try { r = JSON.parse(readFileSync(f, 'utf8')); } catch { return { erreur: 'n\'est pas du JSON' }; }
  if (!estObjet(r) || r.version !== 1 || !ETATS.includes(r.etat) || !estObjet(r.empreinte)) return { erreur: 'n\'est pas un résultat de cadence spec pret' };
  if (r.etat === 'prete' && !(Array.isArray(r.lecture?.questions) && r.lecture.questions.length === 0)) return { erreur: 'dit « prête » sans lecture à l\'aveugle à zéro question' };
  return r;
}

const EN_SUSPENS = {
  relecture: 'la relecture des experts a rendu des défauts à corriger',
  relue: 'relue par les experts, pas encore lue à l\'aveugle',
  questions: 'la lecture à l\'aveugle a rendu des questions sans réponse dans la fiche',
  humain: 'des questions restent après deux lectures à l\'aveugle : c\'est à l\'humain de trancher',
};
/** La spec de `fiche` est-elle prête ? `manque` dit pourquoi elle ne l'est pas ; `resultat` : le résultat écrit, quand il se lit. */
export function etatPret(repo, fiche) {
  const pieces = piecesSpec(repo, fiche), r = lireResultat(repo, fiche), non = (manque) => ({ prete: false, manque, pieces, ...(r && !r.erreur ? { resultat: r } : {}) });
  if (pieces.erreur) return non(`fiche illisible (${pieces.erreur})`);
  if (!r) return non('cadence spec pret n\'a jamais été joué');
  if (r.erreur) return non(`${basename(resultatDe(fiche))} ${r.erreur}`);
  if (r.etat === 'humain') return non(EN_SUSPENS.humain);
  const changes = changesDepuis(r.empreinte, empreinteSpec(repo, pieces.fichiers));
  if (changes.length) return non(`modifiée depuis ${r.etat === 'prete' ? 'qu\'elle a été déclarée prête' : 'la dernière passe'} : ${changes.join(', ')}`);
  return r.etat === 'prete' ? { prete: true, pieces, resultat: r } : non(EN_SUSPENS[r.etat]);
}

/** Le chemin `f` du dépôt tel qu'il se tape depuis `cwd` : une commande conseillée se joue là où on l'a lue. */
export const depuisIci = (repo, cwd, f) => posix(relative(realpathSync(cwd), join(realpathSync(repo), f)));

/** Les fichiers que HEAD ne tient pas tels quels (modifiés, non suivis, ignorés). */
function nonCommites(repo, fichiers) {
  const noms = (...args) => { const r = gitSpawnSync(['--literal-pathspecs', ...args, '--', ...fichiers], { cwd: repo, encoding: 'utf8' }); return r.status === 0 ? r.stdout.split('\0').filter(Boolean) : null; };
  const tenus = noms('ls-tree', '-r', '-z', '--name-only', '--full-tree', 'HEAD'), changes = noms('diff', '--name-only', '--no-renames', '-z', 'HEAD');
  return tenus && changes ? fichiers.filter((f) => !tenus.includes(f) || changes.includes(f)) : fichiers;
}

/**
 * Ce qui reste à commiter de `fichiers`, ou null : `commande`, à jouer telle quelle depuis `cwd`, ne commite qu'eux ; `ignores` : ceux que .gitignore écarte
 * (d'où `git add -f` : sans eux au commit, le worktree du run n'aurait pas la spec).
 */
export function aCommiter(repo, cwd, fichiers, message) {
  const non = nonCommites(repo, fichiers);
  if (!non.length) return null;
  const r = gitSpawnSync(['check-ignore', '-z', '--stdin'], { cwd: repo, encoding: 'utf8', input: non.join('\0') });
  const ignores = r.status === 0 ? r.stdout.split('\0').filter(Boolean) : [], noms = non.map((f) => argShell(depuisIci(repo, cwd, f))).join(' ');
  return { fichiers: non, ignores, commande: `git add ${ignores.length ? '-f ' : ''}-- ${noms} && git commit -m ${argShell(message)} -- ${noms}` };
}
