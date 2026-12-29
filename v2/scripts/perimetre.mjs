// L1090 (veille #79, proposition 3 ; arXiv 2612.04613) : A/B au banc d'une consigne courte de périmètre. Un bras déclaré `perimetre: true` dans
// bras.yaml reçoit la consigne après la demande et les connaissances (v2/src/bench/bras.ts), aiguillé ou non ; cadence run ne la donne jamais.
// La taille du diff de chaque bras est mesurée après l'arrêt de ses processus (lancerBras) ; les rapports de banc et de séquence la donnent, avec un
// total sur les seuls bancs où les deux bras sont mesurés sans échec. Hors de v2/src (budget de lignes du banc et de la séquence, pleins sans note du lead
// pour les relever) mais dans l'empreinte du banc (PERIMETRE_GIT, v2/src/bench/cli.ts) et dans le contrôle des changements non commités.
// Détail : docs/v2/perimetre.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connaissancesDuBras, defPieges } from '../../scripts/connaissances-run.mjs';
import { consigneRecherche, defAgentsLecture } from './agents-lecture.mjs';

export const CONSIGNE_PERIMETRE = 'Périmètre : fais le changement minimal qui satisfait la demande, rien de non demandé.';

/** Le bloc ajouté à la demande d'un bras `perimetre: true` ; vide pour un autre bras. @param {{ perimetre?: boolean }} d */
export const consignePerimetre = (d) => (d.perimetre ? `\n\n${CONSIGNE_PERIMETRE}\n` : '');

/** La clé `perimetre` d'une entrée de bras.yaml : absente, rien ; `true`, la consigne ; toute autre valeur (`oui`, `false`, vide) fait refuser bras.yaml.
 * @param {string} nom @param {object} y */
export function defPerimetre(nom, y) {
  if (!Object.hasOwn(y, 'perimetre')) return {};
  const v = /** @type {{ perimetre?: unknown }} */ (y).perimetre;
  if (v === true) return { perimetre: true };
  throw new Error(`bras « ${nom} » : perimetre: ${JSON.stringify(v ?? null)} refusé ; seul true pose la consigne de périmètre (retirer la clé pour un bras sans elle)`);
}

/** Ce qui suit la demande d'un bras du banc : ses connaissances (L1016), la consigne de périmètre, puis celle de l'agent de recherche (L1125). Lu avant l'aiguillage, qui rend un autre bras.
 * @param {{ connaissances?: boolean; perimetre?: boolean; agents_lecture?: boolean }} d @param {string} clone */
export const apresLaDemande = (d, clone) => connaissancesDuBras(d, clone) + consignePerimetre(d) + consigneRecherche(d);
/** Les clés d'essai d'une entrée de bras.yaml : `connaissances` (L1016, toute autre valeur ignorée), `perimetre` et `agents_lecture` (L1125 ; toute autre valeur refusée).
 * @param {string} nom @param {object} y */
export const essais = (nom, y) => ({ ...defPieges(y), ...defPerimetre(nom, y), ...defAgentsLecture(nom, y) });

/** Le modèle de chaque bras de bras.yaml (`charger` : chargerBras de v2/src/bench/bras.ts), lu une fois ; `refus` : bras.yaml présent mais refusé
 * (perimetre: oui…), la ligne ⚠ qui nomme le bras, pour `bench statut`, `verifier-publication` et le banc complet ; absent, rien (ni modèle ni ligne).
 * @param {string} racine @param {(racine: string) => Record<string, { nom: string; modele: string }>} charger
 * @returns {{ modeles: Record<string, string>; refus: string[] }} */
export function modelesDesBras(racine, charger) {
  try { return { modeles: Object.fromEntries(Object.values(charger(racine)).map((d) => [d.nom, d.modele])), refus: [] }; } catch (e) {
    const f = join(racine, 'bras.yaml');
    return { modeles: {}, refus: existsSync(f) ? [`⚠ ${f} illisible : ${e instanceof Error ? e.message : String(e)}`] : [] };
  }
}

/** L'environnement de git sans variable GIT_* héritée (un hook de commit pose GIT_DIR et GIT_INDEX_FILE : git lirait alors un autre dépôt). */
const sansGit = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
/** @param {string} cwd @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
const git = (cwd, args, env = sansGit()) => execFileSync('git', args, { cwd, env, encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const message = (/** @type {unknown} */ e) => String(/** @type {{ stderr?: string }} */ (e).stderr || (e instanceof Error ? e.message : e)).trim().split('\n')[0];

/** Le commit HEAD du clone, ou '' (pas un dépôt, aucun commit) : la base du diff, lue avant le bras. @param {string} clone */
export function teteDe(clone) {
  try { return git(clone, ['rev-parse', '--verify', 'HEAD^{commit}']).trim(); } catch { return ''; }
}

/** Le diff `base..HEAD` du clone, commits seuls (le travail non commité est l'échec « travail non livré »). Les attributs git ne comptent pas :
 * ni `.gitattributes` (commité ou non), ni `.git/info/attributes`, ni la config de l'utilisateur ne font passer un texte pour binaire ou ne changent
 * un compte ; le diff se lit dans un dépôt nu vide qui emprunte les objets du clone. Renommage détecté (git, 50 %) : il compte ses lignes changées.
 * Un dossier qui n'est pas la racine de son propre dépôt (git remonterait au dépôt parent) est illisible, jamais un diff vide.
 * @param {string} clone @param {string | undefined} base
 * @returns {{ head: string; fichiers: number; ajoutees: number; retirees: number; binaires: number } | { erreur: string }} */
export function tailleDiff(clone, base) {
  let nu = '';
  try {
    const racine = git(clone, ['rev-parse', '--show-toplevel']).trim();
    if (realpathSync(racine) !== realpathSync(clone)) throw new Error(`pas la racine d'un dépôt git (git y lit ${racine})`);
    if (!base) throw new Error('base inconnue (aucun commit avant le bras)');
    const b = git(clone, ['rev-parse', '--verify', `${base}^{commit}`]).trim(), head = git(clone, ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
    const objets = git(clone, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']).trim();
    // Config globale et système coupées dès `git init`, sans modèle (`--template=`) : un `init.templateDir` de l'utilisateur poserait sinon son
    // `info/attributes` dans le dépôt nu (revue du 11-12) ; GIT_ATTR_NOSYSTEM : pas d'attributs du système (/etc/gitattributes) non plus.
    const env = { ...sansGit(), GIT_ALTERNATE_OBJECT_DIRECTORIES: objets, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' };
    nu = mkdtempSync(join(tmpdir(), 'perimetre-diff-')); git(nu, ['init', '-q', '--bare', '--template=', nu], env);
    const sortie = git(nu, ['--git-dir', nu, '-c', 'core.attributesFile=/dev/null', 'diff', '--numstat', '-z', '--find-renames', '--no-ext-diff', '--no-textconv', b, head], env);
    const t = { head, fichiers: 0, ajoutees: 0, retirees: 0, binaires: 0 }, champs = sortie.split('\0');
    for (let i = 0; i < champs.length; i++) {
      const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(champs[i]);
      if (!m) continue;
      if (m[3] === '') i += 2; // renommage : « a\td\t\0ancien\0nouveau »
      t.fichiers++;
      if (m[1] === '-') t.binaires++; else { t.ajoutees += Number(m[1]); t.retirees += Number(m[2]); }
    }
    return t;
  } catch (e) {
    return { erreur: `diff illisible dans ${clone} : ${message(e)}` };
  } finally { if (nu) rmSync(nu, { recursive: true, force: true }); }
}

const pluriel = (/** @type {number} */ n, /** @type {string} */ mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
/** @param {{ fichiers: number; ajoutees: number; retirees: number; binaires: number }} t */
const taille = (t) => `+${t.ajoutees} −${t.retirees} (${pluriel(t.fichiers, 'fichier')}${t.binaires ? `, dont ${pluriel(t.binaires, 'binaire')}` : ''})`;
/** Pourquoi une mesure ne compte pas au total, ou null ; `hors` : une cause propre à l'étape d'une séquence (pairesEtapes).
 * @param {{ echec: string | null; diff?: object; hors?: string } | undefined} m */
const horsTotal = (m) => (!m ? 'non joué' : m.echec !== null ? `en échec (${m.echec})` : m.hors ? m.hors : !m.diff ? 'diff non mesuré' : 'erreur' in m.diff ? String(m.diff.erreur) : null);
/** La case d'un bras : son diff (même en échec, il reste lisible), puis pourquoi il ne compte pas. @param {{ echec: string | null; diff?: object; hors?: string } | undefined} m */
const cellule = (m) => {
  const d = /** @type {any} */ (m?.diff), h = horsTotal(m);
  return [d && !('erreur' in d) ? taille(d) : '', h ? `hors total : ${h.replace(/\s*\n\s*/g, ' ')}` : ''].filter(Boolean).join(', ');
};

/** Les paires d'un rapport de séquence : une par étape jouée par l'un des bras, la mesure de chaque bras à cette étape. Sortent aussi du total
 * (`hors`, la cause) : l'étape dont la suite ou une mesure est en erreur (elle n'est pas « sans échec »), et toute étape qui SUIT un échec du bras —
 * la séquence continue avec son code tel quel, le travail de l'étape en échec (resté non commité, ou inachevé) peut passer dans les suivantes.
 * @param {Record<string, { k: number; mesure: { echec: string | null; diff?: object }; suite_en_erreur?: string | null; mesure_en_erreur?: string | null }[]>} etapes
 * @param {string} ref @param {string} cand */
export function pairesEtapes(etapes, ref, cand) {
  const ks = [...new Set([ref, cand].flatMap((b) => (etapes[b] ?? []).map((x) => x.k)))].sort((a, b) => a - b);
  const de = (/** @type {string} */ b, /** @type {number} */ k) => {
    const x = etapes[b]?.find((y) => y.k === k);
    if (!x) return undefined;
    const echecs = (etapes[b] ?? []).filter((y) => y.k < k && y.mesure.echec !== null).map((y) => y.k);
    const hors = echecs.length ? `suit son échec de l'étape ${Math.min(...echecs)} (le travail de cette étape a pu passer dans celle-ci)`
      : x.suite_en_erreur ? `suite en erreur (${x.suite_en_erreur})` : x.mesure_en_erreur ? `mesure en erreur (${x.mesure_en_erreur})` : undefined;
    return { echec: x.mesure.echec, ...(x.mesure.diff ? { diff: x.mesure.diff } : {}), ...(hors ? { hors } : {}) };
  };
  return ks.map((k) => ({ libelle: `étape ${k}`, ref: de(ref, k), cand: de(cand, k) }));
}

/**
 * La section « Taille du diff » d'un rapport : une ligne par banc (ou étape), puis le total des deux bras sur les SEULS bancs où les deux bras sont
 * mesurés sans échec. Un bras en échec (délai, travail non commité…) garde son diff dans sa ligne, mais son banc sort du total pour les DEUX bras :
 * sinon l'écart d'un échec passerait pour l'effet de la consigne. Les bancs hors total sont nommés, avec leur cause.
 * @param {{ libelle: string; ref?: { echec: string | null; diff?: object; hors?: string }; cand?: { echec: string | null; diff?: object; hors?: string } }[]} paires
 * @param {string} ref @param {string} cand @returns {string[]}
 */
export function lignesTailleDiff(paires, ref, cand) {
  if (!paires.some((p) => p.ref?.diff || p.cand?.diff)) return [];
  const somme = { [ref]: { fichiers: 0, ajoutees: 0, retirees: 0, binaires: 0 }, [cand]: { fichiers: 0, ajoutees: 0, retirees: 0, binaires: 0 } };
  const exclus = [], comptes = [];
  for (const p of paires) {
    const causes = [[ref, horsTotal(p.ref)], [cand, horsTotal(p.cand)]].filter(([, c]) => c !== null).map(([b, c]) => `${b} ${c}`);
    if (causes.length) { exclus.push(`- ${p.libelle} : ${causes.join(' ; ')}`); continue; }
    comptes.push(p.libelle);
    for (const [b, m] of [[ref, p.ref], [cand, p.cand]]) for (const k of /** @type {const} */ (['fichiers', 'ajoutees', 'retirees', 'binaires'])) somme[/** @type {string} */ (b)][k] += /** @type {any} */ (m).diff[k];
  }
  const lignes = (/** @type {string} */ b) => somme[b].ajoutees + somme[b].retirees;
  const rapport = lignes(ref) ? `${(lignes(cand) / lignes(ref)).toFixed(2).replace('.', ',')}×` : '–';
  const total = comptes.length
    ? `Total sur ${pluriel(comptes.length, 'banc')} où les deux bras sont mesurés sans échec (${comptes.join(', ')}) : ${ref} ${taille(somme[ref])} · ${cand} ${taille(somme[cand])} ; lignes ${cand}/${ref} : ${rapport}`
    : 'Total : aucun banc où les deux bras sont mesurés sans échec';
  return ['## Taille du diff (L1090)', '', 'Commits du bras, base..HEAD, lus après l\'arrêt de ses processus ; les attributs git ne comptent pas.', '',
    `| Banc | ${ref} | ${cand} |`, '|---|---|---|', ...paires.map((p) => `| ${p.libelle} | ${cellule(p.ref)} | ${cellule(p.cand)} |`), '', total,
    ...(exclus.length ? ['', `Hors total (${pluriel(exclus.length, 'banc')}, pour les deux bras) :`, ...exclus] : []), ''];
}
