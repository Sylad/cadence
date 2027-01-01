// L1377 : porte.gate.install jouée sur cette machine, dans la copie où la porte va jouer : le worktree d'un `cadence run` (v2/src/run/run.ts) et la copie
// jetable de `cadence verify --gate` (src/verify/verify-gate.ts). Avant, seule la porte sur un hôte la jouait (src/porte/remote-gate.ts) : vécu du 01-01
// (UXW-58), trois suites sorties en 127 faute d'outil installé, et une passe de correction ouverte pour un rouge sans rapport avec le lot.
// Comme sur l'hôte, la commande part d'un dossier sans dépendances : node_modules et .venv repris de l'arbre principal sont mis de côté le temps qu'elle
// joue (liés en dur, ou scripts d'une .venv qui visent l'arbre principal : une installation par-dessus y écrirait). JavaScript sans dépendance ; sa
// déclaration est preparation-copie.d.mts.
import { existsSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dossiersDeDependances } from './copie-run.mjs';
import { sansSecrets } from './ecarts-lockfile.mjs';
import { garderLiensVivants } from './liens-sortants.mjs';
import { jouerSousPlafond, lignePlafondAtteint, plafondDuRun } from './plafond-memoire.mjs';
import { cadenceYaml } from './porte-du-run.mjs';
import { marquer } from './verrou-lot.mjs';

/** Le délai de la commande dans un run : celui d'une commande de la porte (PORTE_MS, GATE_TIMEOUT_MS). */
const DELAI_MS = 30 * 60_000;
const MIS_DE_COTE = '.avant-install';
/** Le code d'un shell qui ne trouve pas la commande. */
const INTROUVABLE = 127;

/** Vrai quand tous les rouges de `codes` (un code de sortie par commande de la porte) sont des outils introuvables : aucune suite n'a rien jugé. */
export const sansOutil = (codes) => codes.some((c) => c === INTROUVABLE) && codes.every((c) => c === 0 || c === INTROUVABLE);

/** Une ligne pour la cause : les premières lignes d'erreur de npm (sa dernière ne nomme que son journal), sinon la dernière ligne, comme remote-gate.ts. */
function derniereCause(sortie) {
  const lignes = sansSecrets(sortie).split('\n').map((l) => l.trim()).filter(Boolean), npm = lignes.filter((l) => /^npm (?:error|ERR!) \S/.test(l));
  return npm.length ? npm.slice(0, 3).join(' ; ') : lignes.at(-1) ?? 'aucune sortie';
}

/** node_modules et .venv de `racine` mis de côté ; rend `finir(ok)` : réussie, seuls ceux que la commande n'a pas refaits reviennent ; en échec, tous. */
function mettreDeCote(racine, principal) {
  for (const a of dossiersDeDependances(racine, MIS_DE_COTE)) remettre(join(racine, a)); // laissés par une préparation tuée
  const noms = dossiersDeDependances(racine);
  for (const n of noms) renameSync(join(racine, n), join(racine, n + MIS_DE_COTE));
  return (ok) => {
    for (const n of noms) {
      const neuf = join(racine, n), ancien = neuf + MIS_DE_COTE;
      if (!ok || !existsSync(neuf)) { remettre(ancien); continue; }
      if (n.endsWith('node_modules')) garderLiensVivants([ancien, join(principal, n)], neuf, principal); // L1239 : un lien file: que npm repose mort
      rmSync(ancien, { recursive: true, force: true });
    }
  };
}
function remettre(ancien) {
  const nom = ancien.slice(0, -MIS_DE_COTE.length);
  if (!existsSync(dirname(nom))) return;
  rmSync(nom, { recursive: true, force: true });
  renameSync(ancien, nom);
}

/** Ce que la préparation rend et dit : `{ commande, cause? }`, une ligne par `out`. `r` : `{ code, sortie }` de la commande. */
function conclure({ qui, racine, commande, out }, r, ms) {
  const duree = `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
  if (r.code === 0) {
    if (commande === 'npm ci') marquer(racine); // L963 : installé depuis ce verrou, la porte ne rejoue pas npm ci
    out(`${qui} : porte.gate.install (« ${commande} ») jouée dans la copie : environnement préparé en ${duree}`);
    return { commande };
  }
  const cause = `porte.gate.install (« ${commande} ») en échec (code ${r.code}, ${duree}) : ${derniereCause(r.sortie)}`;
  out(`${qui} : environnement non préparé : ${cause}`);
  return { commande, cause };
}

/** Prépare la copie `racine` en jouant `commande` (absente : rien) par `jouer(commande)` (`{ code, output }`) : verify --gate, dont Ctrl-C arrête la commande. */
export async function preparerCopie(o, jouer) {
  if (!o.commande) return undefined;
  const finir = mettreDeCote(o.racine, o.principal), debut = Date.now();
  let r = { code: 1, output: '' };
  try { r = await jouer(o.commande); } finally { finir(r.code === 0); }
  return conclure(o, { code: r.code, sortie: r.output }, Date.now() - debut);
}

/** La commande d'un run, sous son plafond mémoire et un délai ; au délai, son groupe entier est tué (rien n'installe plus pendant la porte). */
function jouerDansLeRun(commande, cwd, delaiMs) {
  const memoire = plafondDuRun(cwd);
  const { r, plafond } = jouerSousPlafond(memoire, commande, { cwd, encoding: 'utf8', timeout: delaiMs, killSignal: 'SIGKILL', maxBuffer: 64 << 20, detached: true });
  try { process.kill(-r.pid, 'SIGKILL'); } catch { /* groupe déjà vide */ }
  const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (plafond) return { code: r.status || 137, sortie: `${sortie}\n${lignePlafondAtteint('la commande', memoire)}` };
  if (r.error?.code === 'ETIMEDOUT') return { code: 124, sortie: `${sortie}\ndélai dépassé (${Math.round(delaiMs / 1000)} s)` };
  return { code: r.status ?? 1, sortie: r.error ? `${sortie}\n${r.error.message}` : sortie };
}

/**
 * Avant la porte d'un run : porte.gate.install du cadence.yaml de son worktree, jouée une fois par commande (notée dans `e.preparation`, gardée d'une porte
 * à l'autre et par --reponse). Sans la clé, rien ; ni quand la porte ne jouera pas (`refus` du registre, aucune commande `cmds`). En échec, la ligne le dit et la porte joue avec les dépendances d'avant.
 */
export function preparerRun(e, out, { refus, cmds, delaiMs = DELAI_MS }) {
  if (refus || !cmds.length) return;
  const brut = cadenceYaml(e.worktree)?.porte?.gate?.install, commande = typeof brut === 'string' ? brut.trim() : '';
  if (!commande) { delete e.preparation; return; }
  if (e.preparation?.commande === commande) return;
  const finir = mettreDeCote(e.worktree, e.repo), debut = Date.now();
  let r = { code: 1, sortie: '' };
  try { r = jouerDansLeRun(commande, e.worktree, delaiMs); } finally { finir(r.code === 0); }
  e.preparation = conclure({ qui: 'porte du run', racine: e.worktree, commande, out }, r, Date.now() - debut);
}

/** Pourquoi un rouge de codes `codes` n'est pas un rouge du code, null s'il en est un, ou sans préparation (clé absente). */
export const ligneSansOutil = (preparation, codes) => (preparation && sansOutil(codes)
  ? `environnement non préparé : ${preparation.cause ?? `outil introuvable (code ${INTROUVABLE}) alors que porte.gate.install (« ${preparation.commande} ») a réussi : elle n'installe pas ce que la porte appelle`}` : null);

/**
 * Ce que la porte d'un run rend (`p` : ok, sortie, signal, et `code`, celui de sa commande rouge) et pourquoi son verdict ne se note pas (`excuses`). Rouge
 * faute d'outil : la cause en tête de la sortie, et `signal` à 127, le chemin sans correction de L932. La préparation est oubliée : la reprise la rejoue.
 */
export function rendrePorte(e, { code, ...p }, excuses, out) {
  const l = p.ok ? null : ligneSansOutil(e.preparation, [code]);
  if (!l) return { rendu: p, excuses };
  delete e.preparation;
  const dit = `porte du run : ${l} — aucune passe de correction (L1377) ; une fois l'environnement réparé : cadence run --reponse ${e.id} "environnement préparé"`;
  out(dit);
  return { rendu: { ok: false, sortie: `${dit}\n${p.sortie}`, signal: INTROUVABLE }, excuses: [...excuses, `un outil de la porte est introuvable (code ${INTROUVABLE})`] };
}
