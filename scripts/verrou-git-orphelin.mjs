// Un index.lock orphelin à l'intégration d'un cadence run (v2/src/run/integration.ts, gitAvecReessai) : laissé par un git tué, il rend le lot
// refus-integration ; les essais de gitAvecReessai ne peuvent rien contre un verrou que personne ne
// rendra. Orphelin : un index.lock vide, plus vieux que 2 min, qu'aucun processus git vivant ne tient. Tout autre verrou est laissé, et le refus dit pourquoi.
// JavaScript sans dépendance, comme scripts/plafond-escalade.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, sep } from 'node:path';

/** Âge au-delà duquel un index.lock vide, qu'aucun git vivant ne tient, est orphelin (une écriture de l'index dure bien moins). */
export const AGE_VERROU_ORPHELIN_MS = 120_000;

const lireOu = (lire, sinon) => { try { return lire(); } catch { return sinon; } };
const PARTI = Symbol('parti');
/** La cible du lien `f` ; PARTI s'il n'existe plus (ENOENT, ou ESRCH : le processus est mort entre deux lectures), null s'il est illisible. */
const lienOu = (f) => { try { return readlinkSync(f); } catch (e) { return e?.code === 'ENOENT' || e?.code === 'ESRCH' ? PARTI : null; } };
/** Le nombre d'espaces de pid du processus (ligne NSpid de status) ; 0 s'il ne se lit pas. */
const niveauxPid = (status) => {
  const ligne = lireOu(() => readFileSync(status, 'utf8'), '').split('\n').find((l) => l.startsWith('NSpid:'));
  return ligne ? ligne.slice('NSpid:'.length).trim().split(/\s+/).length : 0;
};

/**
 * Les pids des processus git vivants (git, git-*) qui tiennent le dépôt : leur dossier courant est dans l'arbre `repo` ou dans `gitDir` (le dossier du
 * verrou), ou leur commande les nomme (`git -C <repo>`). Dans le doute, un git compte : dossier courant illisible (processus d'un autre utilisateur), et
 * sans /proc (macOS) la liste est [-1] : un verrou n'est jamais retiré sous un git qui pourrait l'écrire. `proc` : pour les tests ; `soi` : le status de ce
 * processus. L958 : un git au dossier courant illisible mais dans un espace de pid imbriqué sous le nôtre (un conteneur : sur la machine de la porte,
 * Rancher lance un git root toutes les 10 s) ne compte que si sa commande nomme le dépôt ; il rougissait le test d'intégration de L966.
 */
export function gitsVivants(repo, gitDir, proc = '/proc', soi = '/proc/self/status') {
  const lieux = [repo, gitDir].map((d) => lireOu(() => realpathSync(d), d));
  const pids = lireOu(() => readdirSync(proc).filter((d) => /^\d+$/.test(d)), null);
  if (pids === null) return [-1];
  const nous = niveauxPid(soi);
  return pids.filter((pid) => {
    if (!/^git(-|$)/.test(lireOu(() => readFileSync(`${proc}/${pid}/comm`, 'utf8').trim(), ''))) return false;
    // ENOENT, ESRCH : le processus est parti (ou zombie) entre deux lectures, il ne tient rien ; autre erreur (EACCES, autre utilisateur) : illisible
    const cwd = lienOu(`${proc}/${pid}/cwd`);
    if (cwd === PARTI) return false;
    const commande = lireOu(() => readFileSync(`${proc}/${pid}/cmdline`, 'utf8').split('\0').join(' '), '');
    if (lieux.some((l) => commande.includes(l))) return true;
    if (cwd !== null) return lieux.some((l) => `${cwd}${sep}`.startsWith(`${l}${sep}`));
    const niveaux = niveauxPid(`${proc}/${pid}/status`);
    return !(nous > 0 && niveaux > nous); // illisible : vivant, sauf dans un conteneur sous le nôtre
  }).map(Number);
}

/** Le chemin du verrou git que nomme un échec de git (« Unable to create '/…/index.lock' », toujours absolu), ou null (un chemin relatif n'est pas lu). */
export function verrouNomme(stderr) {
  return /Unable to create '(\/[^']*\.lock)'/i.exec(stderr)?.[1] ?? null;
}

/** Pourquoi ce verrou git n'est pas orphelin (« récent de 12 s », « non vide (3 octets) », « tenu par git pid 123 »…), ou null s'il l'est et peut être retiré. */
export function pourquoiPasOrphelin(lock, repo, maintenant = Date.now(), proc = undefined) {
  const st = lireOu(() => statSync(lock), null);
  if (!st) return 'déjà retiré';
  if (basename(lock) !== 'index.lock') return 'pas un index.lock';
  if (st.size > 0) return `non vide (${st.size} octets)`;
  const age = maintenant - st.mtimeMs;
  if (age < AGE_VERROU_ORPHELIN_MS) return `récent de ${Math.max(0, Math.round(age / 1000))} s`;
  const pids = gitsVivants(repo, dirname(lock), proc);
  if (!pids.length) return null;
  return `tenu par ${pids[0] < 0 ? 'un git peut-être vivant (/proc illisible)' : `git pid ${pids.join(', ')}`}`;
}

/**
 * La boucle de gitAvecReessai (v2/src/run/integration.ts) : `jouer` est rejoué tant qu'il échoue sur un verrou git (`o.motif`), au plus `o.essais` fois,
 * après une pause `o.pause`. Un index.lock orphelin est retiré une fois (une ligne au journal), sans pause ni essai compté ; un verrou laissé est nommé
 * à la fin de stderr, avec la commande qui le retire et, si `o.id` est donné, la reprise du run.
 */
export function reessayerSurVerrou(jouer, o) {
  let r = jouer(), retire = false;
  for (let essai = 1; r.status !== 0 && o.motif.test(`${r.stderr}`) && essai <= o.essais; essai++) {
    const l = verrouNomme(`${r.stderr}`);
    if (!retire && l && pourquoiPasOrphelin(l, o.cwd) === null) {
      rmSync(l, { force: true }); retire = true; essai--;
      o.out(`git ${o.commande} : ${l} orphelin retiré (vide, plus de 2 min, aucun git vivant dans ${o.cwd}) (L966)`);
    } else {
      o.out(`git ${o.commande} : verrou git d'un autre processus (${`${r.stderr}`.trim().split('\n')[0]}), nouvel essai ${essai}/${o.essais} (L865)`);
      o.attendre(o.pause);
    }
    r = jouer();
  }
  const l = r.status === 0 ? null : verrouNomme(`${r.stderr}`);
  if (!l) return r;
  const reprise = o.id ? `, puis : cadence run --reponse ${o.id} "intègre"` : '';
  const laisse = `verrou git ${l} laissé (${pourquoiPasOrphelin(l, o.cwd) ?? 'orphelin'})`;
  return { ...r, stderr: `${`${r.stderr}`.trim()}\n${laisse} : quand aucun git ne tourne plus dans ${o.cwd}, retire-le (rm '${l}')${reprise} (L966)` };
}
