// La clé `run.regenerate` de cadence.yaml (L781, revue r1) : les commandes de régénération que `cadence run` joue avant sa porte, déclarées par le
// projet, jamais devinées d'un nom de script (la 1re version lisait `scripts.news` du package.json racine : warhammer40k et cinq autres dépôts, qui
// déclarent `news` dans frontend/, n'avaient rien ; un projet dont `news` fait autre chose l'aurait vu joué). Lue avec le même code par cadence run
// (v2/src/run/regenerer.ts) et par la validation de cadence.yaml (src/config-set.ts, validateConfig) : un fichier que l'une accepte, l'autre l'accepte.
// JavaScript sans dépendance, comme scripts/references.mjs : src et v2 l'importent hors de leur rootDir. Il lit la valeur déjà analysée (pas de yaml ici).
import { totalmem } from 'node:os'; // L1056 (revue r2) : le défaut de run.memoryMax suit la mémoire de la machine

const FORME = 'run: { purgeAfterDays: <jours>, worktreeOutside: <true|false>, regenerate: [{ command: <commande>, dir: <dossier du dépôt> }], fastGate: <true|{ command, dir, full }>, union: [<motif de chemin>], escalationCostCap: <dollars|false>, memoryMax: <taille|false>, session: { parentClaudeMd, userClaudeMd, keepAgents, keepSkills, keepMcpServers } }';
const CLES_RUN = ['purgeAfterDays', 'worktreeOutside', 'regenerate', 'fastGate', 'union', 'escalationCostCap', 'memoryMax', 'session']; // les clés de run: lues ailleurs : v2/src/run/purger.ts, v2/src/socle.ts ; fastGate : scripts/porte-rapide.mjs (L838) ; session : ici (L936), lue par v2/src/socle.ts ; union : ici (L970), lue par v2/src/run/union.ts ; escalationCostCap : ici (L971), lue par v2/src/run/plafond.ts ; memoryMax : ici (L1056), lue par scripts/plafond-memoire.mjs
const estObjet = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const texte = (v) => typeof v === 'string' && v.trim() !== '';

/** Un dossier relatif au dépôt, sans sortie par « .. » ; « . » est la racine. */
function dossier(v, ou) {
  if (!texte(v)) throw new Error(`${ou} : dossier relatif au dépôt attendu`);
  const d = v.trim().replace(/\\/g, '/').replace(/\/+$/, '') || '.';
  if (d.startsWith('/') || /^[A-Za-z]:/.test(d) || d.startsWith('~') || d.split('/').includes('..'))
    throw new Error(`${ou} : « ${v} » sort du dépôt (dossier relatif au dépôt attendu, sans « .. »)`);
  return d;
}

/**
 * `valeur` : ce que le YAML donne sous `run:` (undefined ou null quand la clé manque). Rend la liste { command, dir } de `run.regenerate`, vide
 * sans la clé ; une forme mal formée lève une Error dont le message commence par `fichier : ` et nomme la clé fautive.
 */
export function lireRegeneration(valeur, fichier) {
  if (valeur == null) return [];
  try {
    if (!estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    for (const k of Object.keys(valeur)) if (!CLES_RUN.includes(k)) throw new Error(`run.${k} inconnu (attendu : ${CLES_RUN.join(', ')})`);
    sessionRun(valeur.session);
    unionRun(valeur.union);
    plafondRun(valeur.escalationCostCap);
    memoireRun(valeur.memoryMax);
    const r = valeur.regenerate;
    if (r == null) return [];
    if (!Array.isArray(r) || r.length === 0) throw new Error('run.regenerate : liste non vide de { command, dir } attendue');
    return r.map((e, i) => {
      const ou = `run.regenerate[${i}]`;
      if (!estObjet(e)) throw new Error(`${ou} : objet { command, dir } attendu`);
      for (const k of Object.keys(e)) if (k !== 'command' && k !== 'dir') throw new Error(`${ou}.${k} inconnu (attendu : command, dir)`);
      if (!texte(e.command)) throw new Error(`${ou}.command : commande non vide attendue`);
      return { command: e.command.trim(), dir: e.dir == null ? '.' : dossier(e.dir, `${ou}.dir`) };
    });
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// L936 (D-45) : `run.session`, ce que le socle d'une session de cadence run garde de la configuration de l'utilisateur (v2/src/socle.ts). Défauts :
// le CLAUDE.md des dossiers au-dessus du dépôt coupé (destiné au lead), celui de l'utilisateur gardé ; agents, skills et serveurs MCP de l'utilisateur
// et des plugins gardés coupés, sauf ceux nommés ici (et, pour un skill, ceux que la demande, le brief ou un CLAUDE.md gardé citent).
const CLES_SESSION = ['parentClaudeMd', 'userClaudeMd', 'keepAgents', 'keepSkills', 'keepMcpServers'];
const FORME_SESSION = 'run.session: { parentClaudeMd: <true|false>, userClaudeMd: <true|false>, keepAgents: [<nom>], keepSkills: [<nom>], keepMcpServers: [<nom>] }';

const booleen = (s, k, d) => {
  if (s[k] == null) return d;
  if (typeof s[k] !== 'boolean') throw new Error(`run.session.${k} : true ou false attendu (reçu « ${String(s[k])} »)`);
  return s[k];
};
const noms = (s, k) => {
  if (s[k] == null) return [];
  if (!Array.isArray(s[k]) || !s[k].every(texte)) throw new Error(`run.session.${k} : liste de noms attendue`);
  return s[k].map((n) => n.trim());
};

function sessionRun(s) {
  if (s == null) return { parentClaudeMd: false, userClaudeMd: true, keepAgents: [], keepSkills: [], keepMcpServers: [] };
  if (!estObjet(s)) throw new Error(`run.session doit être un objet ${FORME_SESSION}`);
  const inconnue = Object.keys(s).find((k) => !CLES_SESSION.includes(k));
  if (inconnue) throw new Error(`run.session.${inconnue} inconnu (attendu : ${CLES_SESSION.join(', ')})`);
  return { parentClaudeMd: booleen(s, 'parentClaudeMd', false), userClaudeMd: booleen(s, 'userClaudeMd', true),
    keepAgents: noms(s, 'keepAgents'), keepSkills: noms(s, 'keepSkills'), keepMcpServers: noms(s, 'keepMcpServers') };
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend les options de `run.session`, leurs défauts sans la clé ; une forme mal formée lève une Error `fichier : …`. */
export function lireSessionRun(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return sessionRun(valeur?.session);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// L970 (D-51) : les fichiers où chaque lot ajoute ses lignes à la fin, fusionnés par union (`merge=union`) au rebase de cadence run : deux lots qui y
// ajoutent chacun une ligne ne se disputent plus le fichier (32 passes « résolution du conflit au rebase » sur 273 runs du compte pro, 28 sur la carte,
// 12 sur RELEASE_NOTES.md). Par défaut la seule carte, dont cadence connaît le format (ajouts à la fin, sans section de version) ; RELEASE_NOTES.md, que
// cadence ne lit ni n'écrit et dont le format varie, est laissé à `run.union` du projet qui sait qu'il ne fait qu'y ajouter (revue L970, M1 : une entrée
// ajoutée à la fin passait sans conflit sous une version publiée renommée, « ## Unreleased » → « ## 1.2.0 »). Jamais CHANGELOG.md : il a ses sections (L568).
export const FICHIERS_UNION = ['.cadence/carte.md'];

/** Un motif de .gitattributes sans espace ni guillemet (git les citerait autrement), ni négation, ni commentaire, ni sortie par « .. ». */
function motifUnion(v, ou) {
  if (typeof v !== 'string' || !/^[^\s!#"\\][^\s"\\]*$/.test(v)) throw new Error(`${ou} : motif de chemin attendu, sans espace, guillemet ni « \\ », ne commençant ni par « ! » ni par « # » (reçu « ${String(v)} »)`);
  if (v.split('/').includes('..')) throw new Error(`${ou} : « ${v} » sort du dépôt (motif relatif au dépôt attendu, sans « .. »)`);
  if (/^CHANGELOG\.md$/i.test(v.split('/').at(-1))) throw new Error(`${ou} : « ${v} » : CHANGELOG.md n'est jamais fusionné par union, il a ses sections (L568, docs/orchestrate-worktrees.md)`);
  return v;
}
function unionRun(u) {
  if (u == null) return [];
  if (!Array.isArray(u)) throw new Error('run.union : liste de motifs de chemin attendue');
  return u.map((v, i) => motifUnion(v, `run.union[${i}]`));
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend FICHIERS_UNION puis les motifs de `run.union`, sans doublon ; une forme mal formée lève une Error `fichier : …`. */
export function lireUnion(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return [...new Set([...FICHIERS_UNION, ...unionRun(valeur?.union)])];
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// L971 (avis du compte pro, revue D-30 du 30-11) : au-delà de ce coût cumulé par lot (tous ses runs, en dollars de Claude Code), cadence run n'escalade
// plus vers Fable (L726). Vécu : 21 runs escaladés = 26 % de la dépense pour 8 % des runs ; L213 du pro, 286 $ en 7 runs. Défaut 40 $ : un lot coûte
// 1,5 à 5 $ en médiane (docs/etudes/2026-11-25-temps-lot-prod-et-tests.md), le plafond n'arrête que ceux qui ont déjà coûté dix fois plus. `false` : aucun plafond.
export const PLAFOND_ESCALADE_DEFAUT = 40;
function plafondRun(v) {
  if (v == null) return PLAFOND_ESCALADE_DEFAUT;
  if (v === false) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new Error(`run.escalationCostCap : un montant en dollars, plus grand que 0, ou false (aucun plafond) attendu (reçu « ${String(v)} »)`);
  return v;
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend le plafond de coût d'un lot avant l'escalade vers Fable, en dollars (défaut sans la clé), null pour `false` ;
 * une forme mal formée lève une Error `fichier : …`. */
export function lirePlafondEscalade(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return plafondRun(valeur?.escalationCostCap);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// L1056 (retour du compte pro du 03-12 : un mutant du test de mutation de canopy-charts a pris 12 Go et fait tomber le PC, OOM de WSL à 24 Go) : plafond
// mémoire de chaque session de cadence run et de chaque commande de porte, appliqué par systemd-run (scripts/plafond-memoire.mjs). Une taille de MemoryMax=
// de systemd (octets, en texte ou en nombre YAML, ou suffixe K, M, G, T, base 1024) ou un pourcentage de la mémoire de la machine ; `false` : aucun plafond.
// Défaut (revue r2) : 8G, la parade du pro, au-dessus d'une porte de cadence (vitest à 8 workers) qui tient sous 4 Go ; sur une machine de moins de 16 Go,
// la moitié de sa mémoire (50%, que systemd compte sur la mémoire physique) : 8G fixe y laissait la machine tomber avant le plafond.
const SEUIL_DEFAUT_FIXE = 16 * 2 ** 30;
/** Le plafond par défaut d'une machine de `totale` octets de mémoire (défaut : celle-ci) : min(8G, 50 %). */
export const plafondMemoireDefaut = (totale = totalmem()) => (totale >= SEUIL_DEFAUT_FIXE ? '8G' : '50%');
const TAILLE_MEMOIRE = /^(?:[1-9]\d*[KMGT]?|(?:[1-9]\d?|100)%)$/;
function memoireRun(v, totale) {
  if (v == null) return plafondMemoireDefaut(totale);
  if (v === false) return null;
  if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v); // revue r2 : des octets écrits en nombre YAML (memoryMax: 8589934592)
  if (typeof v !== 'string' || !TAILLE_MEMOIRE.test(v.trim())) throw new Error(`run.memoryMax : une taille (8G, 512M, octets) ou un pourcentage de la mémoire (50%), ou false (aucun plafond) attendu (reçu « ${String(v)} »)`);
  return v.trim();
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend le plafond mémoire d'une session ou d'une commande de porte (défaut sans la clé, selon `totale`, la
 * mémoire de la machine), null pour `false` ; une forme mal formée lève une Error `fichier : …`. */
export function lirePlafondMemoire(valeur, fichier, totale = totalmem()) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return memoireRun(valeur?.memoryMax, totale);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}
