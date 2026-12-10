// L922/t11 (S4) : la connexion de Claude Code vérifiée avant d'ouvrir la session d'un run. Vécu : un run en échec en 4 s, la connexion du CLI avait
// expiré, et rien ne le disait. `cadence run` joue `claude auth status` (une réussite est retenue 6 h) ; une connexion perdue rend le run en état
// « connexion », sans worktree ni session, 0 $, avec le geste ; `lead tour` le signale. Seule `gardes.connexion: on` (cadence.yaml) l'allume.
// JavaScript sans dépendance, importé par scripts/environnement-run.mjs (le refus au lancement) et v2/src/run/clore.ts ; sa déclaration est connexion-run.d.mts.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** La commande de vérification par défaut ; CADENCE_CONNEXION la remplace (les tests, un autre CLI). */
export const COMMANDE_CONNEXION = 'claude auth status';
/** Une réussite retenue évite de relancer le CLI à chaque run. */
const CACHE_MS = 6 * 3600_000;
/** Ce qu'un CLI déconnecté dit (sortie ou erreur) : seule une de ces formes rend le run ; une autre sortie en échec ne bloque pas. */
const DECONNECTE = [/not logged in/i, /logged ?in"?\s*:\s*false/i, /not authenticated/i, /\/login\b/i, /log ?in again/i, /(?:session|token) (?:has )?expired/i,
  /invalid api key/i, /unauthori[sz]ed/i];
const deconnecte = (ligne) => DECONNECTE.some((re) => re.test(ligne));

/**
 * `gardes.connexion` d'un texte de cadence.yaml, lu ligne à ligne (bloc indenté, ou forme en ligne `gardes: { … }`) : true pour `on`, false sinon,
 * null quand le texte n'a pas de clé `gardes:`.
 */
function connexionDans(texte) {
  let dansGardes = false;
  let vu = false;
  for (const ligne of texte.split('\n')) {
    if (/^gardes\s*:/.test(ligne)) {
      if (ligne.includes('{')) return /\bconnexion:\s*(?:on|true)\b/.test(ligne);
      dansGardes = true;
      vu = true;
    } else if (/^\S/.test(ligne)) dansGardes = false;
    else if (dansGardes && /^\s+connexion:\s*(?:on|true)\b/.test(ligne)) return true;
  }
  return vu ? false : null;
}

/**
 * Vrai quand le cadence.yaml le plus proche de `repo` qui porte `gardes:` (en remontant : un projet sans la clé suit son dossier de lead) demande la
 * vérification par `gardes.connexion: on` ; opt-in (revue L922/t13) : sans la clé, rien n'est vérifié. Lu sans dépendance.
 */
export function connexionActive(repo) {
  for (let d = repo; ; d = dirname(d)) {
    const f = join(d, 'cadence.yaml');
    const v = existsSync(f) ? connexionDans(readFileSync(f, 'utf8')) : null;
    if (v !== null) return v;
    if (dirname(d) === d) return false;
  }
}

const lancerSysteme = (commande) => {
  const r = spawnSync('sh', ['-c', commande], { encoding: 'utf8', timeout: 20_000 });
  return { code: r.status ?? (r.error ? 127 : 1), sortie: `${r.stdout ?? ''}\n${r.stderr ?? ''}` };
};

/**
 * La connexion vue avant un run : `{ ok: true }`, ou `{ ok: false, raison }` quand le CLI se dit déconnecté. Un CLI absent, une commande inconnue ou
 * une sortie non reconnue ne bloquent pas (`ok`, avec `note`) : la vérification ne doit jamais empêcher un run qui aurait marché.
 * `o` : { cache (fichier), maintenant (ms), lancer, commande }.
 */
export function verifierConnexion(o = {}) {
  const maintenant = o.maintenant ?? Date.now(), commande = o.commande ?? process.env.CADENCE_CONNEXION ?? COMMANDE_CONNEXION;
  if (o.cache && reussiteRetenue(o.cache, commande, maintenant)) return { ok: true };
  const r = (o.lancer ?? lancerSysteme)(commande);
  const ligne = r.sortie.split('\n').find(deconnecte);
  if (ligne) return { ok: false, raison: `« ${commande} » : ${ligne.trim().slice(0, 200)}` };
  if (r.code !== 0) return { ok: true, note: `connexion non vérifiée (« ${commande} » sort en ${r.code})` };
  if (o.cache) retenir(o.cache, { ok: true, commande, a: maintenant });
  return { ok: true };
}

/** Vrai quand le cache tient une réussite de la même commande, de moins de 6 h. */
function reussiteRetenue(cache, commande, maintenant) {
  try {
    const c = JSON.parse(readFileSync(cache, 'utf8'));
    return c.ok === true && c.commande === commande && c.a <= maintenant && maintenant - c.a < CACHE_MS;
  } catch {
    return false;
  }
}

function retenir(cache, valeur) {
  try {
    mkdirSync(dirname(cache), { recursive: true });
    writeFileSync(cache, JSON.stringify(valeur));
  } catch { /* non retenue : revérifiée au prochain run */ }
}

/** Le geste d'un run rendu pour la connexion. */
export const GESTE_CONNEXION = 'se reconnecter (claude, puis /login ; ou claude auth login), puis relancer la même commande cadence run';

/** --reponse : un run rendu pour la connexion n'a lancé aucune session, rien à reprendre (lève) ; sinon rien. */
export function refusReponseConnexion(e) {
  if (e.etat === 'connexion') throw new Error(`cadence run : ${e.id} n'a lancé aucune session (connexion de Claude Code perdue, L922) : rien à reprendre ; ${GESTE_CONNEXION}`);
}

/** --liste : un run rendu pour la connexion n'a ni branche ni worktree, son état le dit au lieu d'un « commits absents : inconnu ». */
export const listeConnexion = (e) => (e.connexion_au_lancement ? `connexion (L922 : aucune session lancée, ni worktree ni branche ; ${GESTE_CONNEXION}, puis cadence run --clore ${e.id})` : null);


/**
 * La raison d'une connexion perdue au départ d'un run, ou null pour lancer. `a` : les arguments du run (exec, connexion, out). Rien n'est vérifié
 * sans `gardes.connexion: on`, ni avec un exécuteur de test sans vérification simulée (`a.connexion`). La réussite est retenue dans
 * `<CADENCE_HOME>/connexion.json` (hors du dossier des runs, dont chaque .json est un état).
 */
export function connexionPerdue(repo, a, env = process.env) {
  if ((a.exec && !a.connexion) || !connexionActive(repo)) return null;
  const v = (a.connexion ?? verifierConnexion)({ cache: join(env.CADENCE_HOME || join(env.HOME || homedir(), '.cadence', 'orchestrate'), 'connexion.json') });
  if (v.note) a.out(`cadence run : ${v.note}`);
  return v.ok ? null : v.raison;
}

/**
 * Le run `e` refusé au lancement pour une connexion perdue (L922/t11) : `retirer` enlève worktree, branche et réglages, l'état est sauvé en
 * « connexion » (0 $, aucune session) et sa ligne de fin dite avec le geste, comme un run refusé pour son environnement.
 */
export function refuserPourConnexion(e, raison, o) {
  const detail = `connexion de Claude Code perdue : ${raison} ; ${GESTE_CONNEXION}`;
  const r = { ...e, etat: 'connexion', detail, cout_usd: 0, connexion_au_lancement: true };
  o.retirer(r);
  o.out(`cadence run ${r.id} : connexion · 0 s · 0.00 $\n${detail}`);
  return o.sauver(r);
}
