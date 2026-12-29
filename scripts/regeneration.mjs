// La clé `run.regenerate` de cadence.yaml : les commandes de régénération que `cadence run` joue avant sa porte, déclarées par le
// projet, jamais devinées d'un nom de script (`scripts.news` du package.json racine manque aux dépôts qui déclarent `news` dans frontend/,
// et un projet dont `news` fait autre chose le verrait joué). Lue avec le même code par cadence run
// (v2/src/run/regenerer.ts) et par la validation de cadence.yaml (src/config/config-set.ts, validateConfig) : un fichier que l'une accepte, l'autre l'accepte.
// JavaScript sans dépendance, comme scripts/references.mjs : src et v2 l'importent hors de leur rootDir. Il lit la valeur déjà analysée (pas de yaml ici).
import { totalmem } from 'node:os'; // le défaut de run.memoryMax suit la mémoire de la machine
import { verifierOutils } from './chargement-session.mjs';

const FORME = 'run: { purgeAfterDays: <jours>, worktreeOutside: <true|false>, regenerate: [{ command: <commande>, dir: <dossier du dépôt> }], fastGate: <true|{ command, dir, full, citeMax }>, union: [<motif de chemin>], links: [<dossier non suivi>], escalationCostCap: <dollars|false>, compactLossPercent: <pourcentage|false>, memoryMax: <taille|false>, loop: <true|false|{ passes: <1|2>, deliver: <true|false> }>, privateContract: <true|false>, session: { parentClaudeMd, userClaudeMd, keepAgents, keepSkills, keepMcpServers, keepTools, bashOutputMax, compactWindow, freshFix } }';
const CLES_RUN = ['purgeAfterDays', 'worktreeOutside', 'regenerate', 'fastGate', 'union', 'links', 'escalationCostCap', 'compactLossPercent', 'memoryMax', 'loop', 'privateContract', 'session']; // privateContract : ici, lue par scripts/contrat-prive.mjs ; loop : ici, lue par v2/src/run/boucle.ts ; les clés de run: lues ailleurs : v2/src/run/purger.ts, v2/src/socle.ts ; fastGate : scripts/porte-rapide.mjs ; session : ici, lue par v2/src/socle.ts ; union : ici, lue par v2/src/run/union.ts ; links : ici, lue par scripts/copie-run.mjs ; escalationCostCap : ici, lue par v2/src/run/plafond.ts ; compactLossPercent : ici, lue par scripts/compactages-run.mjs ; memoryMax : ici, lue par scripts/plafond-memoire.mjs
/** Trailer des commits de régénération de cadence run : lu par v2/src/run/regenerer.ts et par scripts/maquette-validee.mjs (leurs fichiers d'écran). */
export const TRAILER_REGENERATION = 'Cadence-Run-Regeneration';
/** Trailer du commit de gel, `<trailer>: <id du run>` : écrit par scripts/gel-du-run.mjs ; ici pour être lu sans charger tout ce module. */
export const TRAILER_GEL = 'Cadence-Run-Gel';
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

/** Une clé sous `run:` qui n'en est pas une lève, avec la liste de celles attendues. */
function clesConnues(run) {
  for (const k of Object.keys(run)) if (!CLES_RUN.includes(k)) throw new Error(`run.${k} inconnu (attendu : ${CLES_RUN.join(', ')})`);
}

/**
 * `valeur` : ce que le YAML donne sous `run:` (undefined ou null quand la clé manque). Rend la liste { command, dir } de `run.regenerate`, vide
 * sans la clé ; une forme mal formée lève une Error dont le message commence par `fichier : ` et nomme la clé fautive.
 */
export function lireRegeneration(valeur, fichier) {
  if (valeur == null) return [];
  try {
    if (!estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    clesConnues(valeur);
    sessionRun(valeur.session);
    unionRun(valeur.union);
    liensRun(valeur.links);
    plafondRun(valeur.escalationCostCap);
    seuilCompactageRun(valeur.compactLossPercent);
    memoireRun(valeur.memoryMax);
    boucleRun(valeur.loop);
    contratPriveRun(valeur.privateContract);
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

// `run.session`, ce que le socle d'une session de cadence run garde de la configuration de l'utilisateur (v2/src/socle.ts). Défauts :
// le CLAUDE.md des dossiers au-dessus du dépôt coupé (destiné au lead), celui de l'utilisateur gardé ; agents de l'utilisateur et des plugins gardés
// coupés ; L1312 : aucun skill, aucun serveur MCP, les seuls outils de base (scripts/chargement-session.mjs) ; sauf ce qui est nommé ici.
// L938 (D-45, piste 3) : le contexte d'une session bornée. `bashOutputMax` (caractères gardés d'une sortie Bash, BASH_MAX_OUTPUT_LENGTH de Claude Code,
// 30 000 par défaut chez lui), `compactWindow` (la fenêtre, en jetons, sur laquelle Claude Code décide du compactage automatique,
// CLAUDE_CODE_AUTO_COMPACT_WINDOW : sur une fenêtre de 1M, il ne compactait jamais un run), `false` : le défaut de Claude Code ;
// `freshFix` : la correction après porte rouge d'un run léger dans une session neuve, avec un résumé du travail (v2/src/run/correction.ts).
const CLES_SESSION = ['parentClaudeMd', 'userClaudeMd', 'keepAgents', 'keepSkills', 'keepMcpServers', 'keepTools', 'bashOutputMax', 'compactWindow', 'freshFix'];
const FORME_SESSION = 'run.session: { parentClaudeMd: <true|false>, userClaudeMd: <true|false>, keepAgents: [<nom>], keepSkills: [<nom>], keepMcpServers: [<nom>], keepTools: [<outil>], '
  + 'bashOutputMax: <caractères|false>, compactWindow: <jetons|false>, freshFix: <true|false> }';
const SORTIE_BASH_DEFAUT = 15_000;
const FENETRE_COMPACTAGE_DEFAUT = 160_000;
/** Un entier au moins égal à `min`, ou false (le défaut de Claude Code, rien n'est posé : null). */
const borne = (s, k, d, min) => {
  if (s[k] == null) return d;
  if (s[k] === false) return null;
  if (!Number.isInteger(s[k]) || s[k] < min) throw new Error(`run.session.${k} : un entier ≥ ${min}, ou false (le défaut de Claude Code) attendu (reçu « ${String(s[k])} »)`);
  return s[k];
};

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
  if (s == null) return sessionRun({}); // chaque clé à son défaut
  if (!estObjet(s)) throw new Error(`run.session doit être un objet ${FORME_SESSION}`);
  const inconnue = Object.keys(s).find((k) => !CLES_SESSION.includes(k));
  if (inconnue) throw new Error(`run.session.${inconnue} inconnu (attendu : ${CLES_SESSION.join(', ')})`);
  return { parentClaudeMd: booleen(s, 'parentClaudeMd', false), userClaudeMd: booleen(s, 'userClaudeMd', true),
    keepAgents: noms(s, 'keepAgents'), keepSkills: noms(s, 'keepSkills'), keepMcpServers: noms(s, 'keepMcpServers'),
    keepTools: verifierOutils(noms(s, 'keepTools')),
    bashOutputMax: borne(s, 'bashOutputMax', SORTIE_BASH_DEFAUT, 1000), compactWindow: borne(s, 'compactWindow', FENETRE_COMPACTAGE_DEFAUT, 50_000),
    freshFix: booleen(s, 'freshFix', true) };
}

/**
 * `valeur` : ce que le YAML donne sous `run:`. Rend les options de `run.session`, leurs défauts sans la clé ; une forme
 * mal formée lève une Error `fichier : …`.
 */
export function lireSessionRun(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return sessionRun(valeur?.session);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// Les fichiers où chaque lot ajoute ses lignes à la fin, fusionnés par union (`merge=union`) au rebase de cadence run : deux lots qui y
// ajoutent chacun une ligne ne se disputent pas le fichier (sans union : 32 passes « résolution du conflit au rebase » sur 273 runs, 28 sur la carte,
// 12 sur RELEASE_NOTES.md). Par défaut la seule carte, dont cadence connaît le format (ajouts à la fin, sans section de version) ; RELEASE_NOTES.md, que
// cadence ne lit ni n'écrit et dont le format varie, est laissé à `run.union` du projet qui sait qu'il ne fait qu'y ajouter (une entrée
// ajoutée à la fin passerait sans conflit sous une version publiée renommée, « ## Unreleased » → « ## 1.2.0 »). Jamais CHANGELOG.md : il a ses sections.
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

/**
 * `valeur` : ce que le YAML donne sous `run:`. Rend FICHIERS_UNION puis les motifs de `run.union`, sans doublon ; une
 * forme mal formée lève une Error `fichier : …`.
 */
export function lireUnion(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return [...new Set([...FICHIERS_UNION, ...unionRun(valeur?.union)])];
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// L1116 (D-78) : les dossiers non suivis de l'arbre principal (un cache de documents de référence, `docs/refdocs` de maritime) que `cadence run`
// lie dans son worktree par un lien symbolique, comme node_modules et .venv y sont liés en dur : sans lui, un run ne voit pas le cache et pose ce
// qu'il acquiert ailleurs (porte qa-drift rouge les 08 et 09-12). Chemins exacts relatifs au dépôt, sans « .. », motif, « . » ni dossier .git.
function liensRun(v) {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new Error('run.links : liste de dossiers relatifs au dépôt attendue (docs/refdocs)');
  return [...new Set(v.map((x, i) => {
    const ou = `run.links[${i}]`;
    if (!texte(x)) throw new Error(`${ou} : chemin relatif au dépôt attendu (reçu « ${String(x)} »)`);
    let d = x.trim().replace(/\\/g, '/');
    while (d.endsWith('/')) d = d.slice(0, -1);
    const parts = d.split('/');
    if (!d || d.startsWith('/') || /^[A-Za-z]:/.test(d) || d.startsWith('~') || parts.includes('..')) throw new Error(`${ou} : « ${x} » sort du dépôt (chemin relatif au dépôt attendu, sans « .. »)`);
    if (/[*?[]/.test(d)) throw new Error(`${ou} : « ${x} » : chemin exact attendu, pas un motif`);
    if (parts.some((c) => c === '' || c === '.') || parts[0] === '.git') throw new Error(`${ou} : « ${x} » : un dossier du dépôt attendu (ni « . », ni « // », ni .git)`);
    return d;
  }))];
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend les chemins de `run.links`, sans doublon, vide sans la clé ; une forme mal formée lève une Error `fichier : …`. */
export function lireLiens(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return liensRun(valeur?.links);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// Au-delà de ce coût cumulé par lot (tous ses runs, en dollars de Claude Code), cadence run n'escalade plus vers Fable.
// Raison : 21 runs escaladés = 26 % de la dépense pour 8 % des runs ; un seul lot a coûté 286 $ en 7 runs. Défaut 40 $
// : un lot coûte 1,5 à 5 $ en médiane (docs/etudes/2026-11-25-temps-lot-prod-et-tests.md), le plafond n'arrête que ceux
// qui ont déjà coûté dix fois plus. `false` : aucun plafond.
export const PLAFOND_ESCALADE_DEFAUT = 40;
function plafondRun(v) {
  if (v == null) return PLAFOND_ESCALADE_DEFAUT;
  if (v === false) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new Error(`run.escalationCostCap : un montant en dollars, plus grand que 0, ou false (aucun plafond) attendu (reçu « ${String(v)} »)`);
  return v;
}

/**
 * `valeur` : ce que le YAML donne sous `run:`. Rend le plafond de coût d'un lot avant l'escalade vers Fable, en dollars
 * (défaut sans la clé), null pour `false` ; une forme mal formée lève une Error `fichier : …`.
 */
export function lirePlafondEscalade(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return plafondRun(valeur?.escalationCostCap);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// L1304 (#106) : au-delà de cette part de la durée d'un run, en %, ses minutes de compactage sont du temps perdu (scripts/compactages-run.mjs), dites par
// la ligne de fin de cadence run, cadence inspect et cadence perf. `false` : jamais du temps perdu, toujours comptées.
export const SEUIL_COMPACTAGE_DEFAUT = 10;
function seuilCompactageRun(v) {
  if (v == null) return SEUIL_COMPACTAGE_DEFAUT;
  if (v === false) return null;
  if (typeof v !== 'number' || !(v > 0 && v <= 100)) throw new Error(`run.compactLossPercent : un pourcentage de la durée du run, plus grand que 0 et au plus 100, ou false (jamais du temps perdu) attendu (reçu « ${String(v)} »)`);
  return v;
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend le seuil en % (défaut sans la clé), null pour `false` ; une forme mal formée lève une Error `fichier : …`. */
export function lireSeuilCompactage(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return seuilCompactageRun(valeur?.compactLossPercent);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// Plafond mémoire de chaque session de cadence run et de chaque commande de porte, appliqué par systemd-run (scripts/plafond-memoire.mjs). Une taille de
// MemoryMax= de systemd (octets, en texte ou en nombre YAML, ou suffixe K, M, G, T, base 1024) ou un pourcentage de la mémoire de la machine ;
// `false` : aucun plafond.
// Un mutant d'un test de mutation peut prendre 12 Go et faire tomber la machine (OOM de WSL à 24 Go).
// Défaut : 8G, au-dessus d'une porte de cadence (vitest à 8 workers) qui tient sous 4 Go ; sur une machine de moins de 16 Go,
// la moitié de sa mémoire (50%, que systemd compte sur la mémoire physique) : 8G fixe y laisse la machine tomber avant le plafond.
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

// L947 (D-47) : la boucle que cadence run enchaîne seul après sa porte verte (v2/src/run/boucle.ts) : revue de code et revue UX d'un lot visible
// en sous-agents de la même session, correction des écarts dans cette session (au plus `passes` passes), verdicts `raf review|ux` posés, puis, si
// `deliver:` est déclaré et `deliver` n'est pas false, push, `cadence deliver` et QA. Sans la clé (ou `false`) : aucune boucle, le run de toujours ;
// `true` : 2 passes et la livraison. La boucle reste à mesurer sur 5 lots (gestes du lead, verdicts conformes au premier coup, défauts en QA, coût).
export const PASSES_BOUCLE_MAX = 2;
const CLES_BOUCLE = ['passes', 'deliver'];
function boucleRun(v) {
  if (v == null || v === false) return null;
  if (v === true) return { passes: PASSES_BOUCLE_MAX, deliver: true };
  if (!estObjet(v)) throw new Error(`run.loop : true, false ou { passes: <1|2>, deliver: <true|false> } attendu (reçu « ${String(v)} »)`);
  const inconnue = Object.keys(v).find((k) => !CLES_BOUCLE.includes(k));
  if (inconnue) throw new Error(`run.loop.${inconnue} inconnu (attendu : ${CLES_BOUCLE.join(', ')})`);
  if (v.passes != null && !(Number.isInteger(v.passes) && v.passes >= 1 && v.passes <= PASSES_BOUCLE_MAX))
    throw new Error(`run.loop.passes : 1 ou ${PASSES_BOUCLE_MAX} attendu (reçu « ${String(v.passes)} ») : au-delà, le lead reprend la main`);
  if (v.deliver != null && typeof v.deliver !== 'boolean') throw new Error(`run.loop.deliver : true ou false attendu (reçu « ${String(v.deliver)} »)`);
  return { passes: v.passes ?? PASSES_BOUCLE_MAX, deliver: v.deliver ?? true };
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend les options de la boucle (`run.loop`), null sans elle ; une forme mal formée lève une Error `fichier : …`. */
export function lireBoucle(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    return boucleRun(valeur?.loop);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}

// L1322 : le contrat du lot commité sans la demande ni ses citations, pour un dépôt partagé (scripts/contrat-prive.mjs). Défaut false, sans la clé
// seulement : une clé laissée vide (null) ne coupe pas la confidentialité en silence, elle est refusée.
function contratPriveRun(v) {
  if (v === undefined) return false;
  if (typeof v !== 'boolean') throw new Error(`run.privateContract : true ou false attendu (reçu « ${String(v)} »)`);
  return v;
}

/** `valeur` : ce que le YAML donne sous `run:`. Rend `run.privateContract` (false sans la clé) ; une forme mal formée ou une clé inconnue sous `run:`
 * (« privateContracts ») lève une Error `fichier : …` : lue avant le contrat, une clé mal nommée ne le laisse pas partir en clair. */
export function lireContratPrive(valeur, fichier) {
  try {
    if (valeur != null && !estObjet(valeur)) throw new Error(`run doit être un objet ${FORME}`);
    clesConnues(valeur ?? {});
    return contratPriveRun(valeur?.privateContract);
  } catch (e) {
    throw new Error(`${fichier} : ${e.message}`);
  }
}
