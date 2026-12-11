// La fin d'un cadence run et le plan en attente. Un « raf done » mis en attente peut échouer sur une sous-tâche encore ouverte que le run
// a pourtant faite ; les écritures suivantes restent alors en attente, et si la fin du run ne le dit qu'au milieu du journal,
// le lead découvre le plan non à jour au moment de pousser.
// Deux choses ici : un run qui fait une sous-tâche la clôt en s'intégrant (nommée par la demande ou citée par le titre d'un commit du run, sans
// négation — L1083 —, close par `raf attente appliquer --sous-taches`), et ce que l'attente laisse est dit APRÈS la ligne de fin, gardé dans
// l'état (`attente_restee`) et rappelé par `cadence run --liste`.
// JavaScript sans autre dépendance que yaml, comme scripts/plafond-escalade.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { PLAN_EN_ATTENTE } from './arbre-non-commite.mjs';

// Le raf du paquet, comme v2/src/run/run.ts (un test passe le sien).
const RAF = fileURLToPath(new URL('../bin/raf.js', import.meta.url));
const ouverte = (status) => status === 'todo' || status === 'doing';
const echappe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Les sous-tâches ouvertes du lot dans le plan (`raf list --json`), en `<lot>/<tâche>` ; [] quand le plan ne se lit pas (le run part quand même).
 * `lireOuvertes` dit en plus pourquoi la lecture a échoué (`erreur`), pour la fin du run qui ne doit pas taire une liste qu'elle n'a pas pu lire.
 */
export const sousTachesOuvertes = (repo, lot, raf = RAF) => lireOuvertes(repo, lot, raf).ids;
function lireOuvertes(repo, lot, raf) {
  const r = spawnSync(process.execPath, [raf, 'list', '--json'], { cwd: repo, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 });
  if (r.status !== 0) return { ids: [], erreur: `${r.stderr ?? ''}`.trim().split('\n').at(-1) || r.error?.message || `code ${r.status ?? r.signal}` };
  try {
    const l = JSON.parse(r.stdout).find((x) => x.id === lot);
    return { ids: (l?.tasks ?? []).filter((t) => ouverte(t.status)).map((t) => `${lot}/${t.id}`) };
  } catch (err) {
    return { ids: [], erreur: `sortie illisible (${err.message})` };
  }
}

// L1083 : une citation n'est pas une preuve. Vécu 07-12 (fonds-ecran L13, deux runs) : le commit disait « L13/t1 non faite » et la sous-tâche a été
// close. Revue r1 : la négation est celle qui porte sur la citation, pas un mot de la phrase (« affichage sans scintillement (L1/t1) », « ne suit
// jamais un lien » décrivent le travail fait : 47 titres de main sur 162 lus niés). Une phrase (ligne, ou morceau entre ; ! ? et un point suivi d'une
// espace — jamais celui de `X3.4/t1` ni de `v1.2`) nie ce qu'elle cite quand elle porte un état « pas fait » (NON_FAIT), qu'un mot d'exclusion
// précède une citation (EXCLUSION, « pas la mesure L1/t1 ») ou qu'un état ouvert la suit (ETAT_OUVERT, « L1/t1 reportée ») ; elle nie alors toutes
// les sous-tâches qu'elle cite. À tort ouverte, la sous-tâche est nommée à la fin du run et se clôt d'un raf done ; à tort close, le lot est clos
// sur un travail non fait.
// Revue r2 : l'id est lu dans ses parenthèses, crochets, backticks, guillemets ou étoiles (« pas la mesure (L1/t1) », « `L1/t1` reportée » : la forme
// que le brief suggère) ; l'état ouvert suit aussi « : », un auxiliaire (« a été reportée », « n'a pas été faite ») et compte les mots du vécu
// (« attend mini-blue », « en cours », « bloquée », « partielle », « pending », « WIP L1/t1 ») ; un état de report collé devant la citation la nie
// (« mesure reportée (L1/t1) », ETAT_AVANT). Un « non faites » au pluriel (épithète) placé avant une citation unique, sans la toucher, décrit autre chose
// qu'elle (« les tâches non faites restent ouvertes (L1/t1) ») : il ne la nie pas ; au singulier, attribut (« ne sont pas faites »), collé ou après elle, il la nie.
const FIN = String.raw`(?![\p{L}\p{N}_'’-])`;
const DEBUT = String.raw`(?<![\p{L}\p{N}_])`;
const NON_FAIT = new RegExp(String.raw`${DEBUT}(?:(?:non|pas|not|jamais|never)\s+(?:encore\s+|yet\s+)?(?:été\s+|been\s+)?|(?:sera|seront|will\s+be)\s+)`
  + String.raw`(?:faite?s?|done|traitée?s?|commencée?s?|finie?s?|terminée?s?|réalisée?s?|livrée?s?|started|finished|completed)${FIN}`
  + String.raw`|${DEBUT}à\s+(?:faire|valider|reprendre|mesurer|finir)${FIN}`, 'giu');
const ID = String.raw`[\p{L}\p{N}_.-]+\/[\p{L}\p{N}_.-]+`;
const BARRE_D_ID = /(?<=[\p{L}\p{N}_.-])\/(?=[\p{L}\p{N}_.-])/gu; // une par `<lot>/<tâche>` de la phrase
const OUVRANTS = String.raw`[(\[{\x60"«“*_]`, FERMANTS = String.raw`[)\]}\x60"”*_]*(?:\s*»)?`;
// Le nom qui peut séparer l'exclusion de l'id suit un article défini (« sans la mesure L1/t1 ») : « pas de scintillement (L1/t1) » décrit le travail.
const DET = String.raw`(?:de\s+la|du|des|la|le|les|l'|the|sa|son|ses|cette|ce|ces|à\s+la|à|au|aux)`;
const EXCLUSION = new RegExp(String.raw`${DEBUT}(?:sans|hors|sauf|excepté|hormis|ni|pas|non|not|without|except|annule|revert|wip|todo|reste(?:nt)?|manque(?:nt)?|`
  + String.raw`laisse[rz]?|ignore[rz]?|saute[rz]?|reporte[rz]?|skip)(?:\s*:\s*|\s+)(?:(?:de|d')\s*|${DET}\s*(?:[\p{L}-]+\s+)?)?$`, 'iu');
const ETAT_AVANT = new RegExp(String.raw`${DEBUT}(?:reportée?s?|repoussée?s?|différée?s?|plus\s+tard|postponed|deferred|skipped)(?:\s*:\s*|\s+)$`, 'iu');
const AUTRES = String.raw`${FERMANTS}(?:\s*(?:,|et|and|&|ou|or)\s*${OUVRANTS}*${ID}${FERMANTS})*(?:\s*[-–—:=,→]\s*|\s+)`;
const ETAT_OUVERT = new RegExp(String.raw`^${AUTRES}(?:(?:(?:est|sont|reste|restent|a\s+été|ont\s+été|sera|seront|is|are|was|were|has\s+been|have\s+been|will\s+be|stays?|remains?)\s+)?`
  + String.raw`(?:(?:encore|toujours|still)\s+)?(?:ouverte?s?|laissée?s?|reportée?s?|repoussée?s?|différée?s?|abandonnée?s?|annulée?s?|suspendue?s?|bloquée?s?|exclue?s?|ignorée?s?|`
  + String.raw`sautée?s?|commencée?s?|entamée?s?|presque|à\s+moitié|en\s+partie|partiel(?:le)?s?|partiellement|incomplète?s?|todo|wip|plus\s+tard|en\s+attente|en\s+cours|en\s+suspens|hors\s+\p{L}+|attend(?:ent|ra|ront)?|skip(?:ped)?|won['’]?t|later|`
  + String.raw`pending|postponed|deferred|blocked|partial|in\s+progress|on\s+hold|reste(?:nt)?)`
  + String.raw`|(?:n['’]\s*|ne\s+)?(?:(?:est|sont|a|ont|sera|seront|is|are|was|were|has|have|will|did|does)\s+)?(?:non|pas|not|jamais|never)|\p{L}+n['’]t)${FIN}`, 'iu');
const phrases = (texte) => texte.split(/[\n;!?]+|\.(?=\s|$)/);
// Un id de lot peut porter un point ou un tiret (plan.idPattern : `X3.4`, `AB-1.2`) : `X3.4/t1` n'est lu ni dans `AX3.4/t1`, ni dans `B-X3.4/t1`.
const citation = (id) => new RegExp(`(?<![\\p{L}\\p{N}_/.-])${echappe(id)}(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}_])`, 'gu');
const cite = (id, phrase) => citation(id).test(phrase);
/** La phrase nie-t-elle une des sous-tâches de `ids` qu'elle cite ? */
function nie(ids, phrase) {
  const citations = ids.flatMap((id) => [...phrase.matchAll(citation(id))]);
  const devant = (m) => `${phrase.slice(0, m.index).replace(new RegExp(`(?:\\s|${OUVRANTS})+$`, 'u'), '')} `;
  if (citations.some((m) => EXCLUSION.test(devant(m)) || ETAT_AVANT.test(devant(m)) || ETAT_OUVERT.test(phrase.slice(m.index + m[0].length)))) return true;
  // Une seule sous-tâche dans la phrase (celles déjà closes comptent : `ID`, pas `ids`) : un pluriel placé avant elle sans la toucher ne s'y accorde pas.
  const seule = citations.length === 1 && phrase.match(BARRE_D_ID).length === 1 ? citations[0] : null;
  const ailleurs = (m) => seule && /^non\s/i.test(m[0]) && /s$/i.test(m[0]) && m.index < seule.index && /[\p{L}\p{N}]/u.test(phrase.slice(m.index + m[0].length, seule.index));
  return citations.length > 0 && [...phrase.matchAll(NON_FAIT)].some((m) => !ailleurs(m));
}

/**
 * Une ligne ôtée de ses `Revert "…"` (et `Reapply "…"`, le revert d'un revert selon git ≥ 2.43), avec leur nombre : impair, le travail cité est
 * annulé ; pair, rétabli (revue r1 : `Revert "Revert "feat(L1): x (L1/t1)""` est fait). Lu sur la ligne entière, avant les phrases : un titre
 * `Revert "fix: fond v1.2 (L13/t1)"` ne perd pas son marqueur au point de `v1.2`.
 */
function sansReverts(ligne) {
  let reste = ligne.trim(), n = 0;
  for (;;) {
    const m = /^(Revert|Reapply) +"(.*)$/i.exec(reste) ?? /^(revert)(?:\([^)]*\))?!?:(.*)$/i.exec(reste);
    if (!m) return { reste, annule: n % 2 === 1 };
    if (/^revert/i.test(m[1])) n++;
    reste = m[2].replace(/"$/, '').trim();
  }
}

/**
 * Ce que `texte` dit des sous-tâches de `ouvertes` (`L972/t1`, jamais lue dans `L972/t10` ni `L19/t1`) : `niees`, citées dans une phrase qui les nie
 * (« L13/t1 non faite », « hors L13/t1 », « L13/t1 reportée ») ou dans une ligne qu'un revert annule ; `faites`, citées et jamais niées.
 */
export function lectureSousTaches(ouvertes, texte) {
  const niees = new Set(), citees = new Set();
  for (const ligne of texte.split('\n')) {
    const { reste, annule } = sansReverts(ligne);
    for (const p of phrases(reste)) {
      const ids = ouvertes.filter((id) => cite(id, p));
      ids.forEach((id) => citees.add(id));
      if (annule || nie(ids, p)) ids.forEach((id) => niees.add(id));
    }
  }
  return { faites: ouvertes.filter((id) => citees.has(id) && !niees.has(id)), niees: ouvertes.filter((id) => niees.has(id)) };
}

/** Les sous-tâches de `ouvertes` que `texte` cite comme faites (lectureSousTaches) : une citation niée ne compte pas. */
export const sousTachesCitees = (ouvertes, texte) => lectureSousTaches(ouvertes, texte).faites;

/**
 * Au lancement d'un run du lot `lot` : les sous-tâches que la demande cite (`sous_taches`, closes quand le run s'intègre), la ligne qui les nomme, et la
 * consigne du brief qui nomme les ouvertes et demande de citer dans le titre du commit celle que le run fait. Une sous-tâche ni citée comme
 * faite par la demande ni par un titre de commit du run reste ouverte, même pour une correction après revue (le run ne prouve pas l'avoir traitée).
 */
export function sousTachesDuRun(a) {
  const ouvertes = a.lot ? sousTachesOuvertes(a.repo, a.lot, a.raf) : [];
  const ids = sousTachesCitees(ouvertes, a.demande);
  const consigne = ouvertes.length ? `Sous-tâches ouvertes du lot : ${ouvertes.join(', ')}. Cite l'id de chacune que tu fais dans le titre (première ligne) du commit qui la fait `
    + `(par exemple fix(${a.lot}): … (${ouvertes[0]})) : le run la clôt en s'intégrant. Ne cite dans aucun titre de commit une sous-tâche que tu ne fais pas `
    + `(dis-le dans le corps ou dans le rapport) ; une sous-tâche que ni la demande ni un titre de commit ne cite comme faite reste ouverte, la fin du run la nomme.\n\n` : '';
  if (!ids.length) return { champs: {}, lignes: [], consigne };
  return { champs: { sous_taches: ids }, lignes: [`cadence run ${a.id} : sous-tâche(s) citée(s) par la demande, closes quand le run s'intègre (L982) : ${ids.join(', ')}`], consigne };
}

/**
 * À l'intégration : `e.sous_taches` (celles que la demande nomme) revu par les titres des commits du run (`depuis..HEAD` dans son worktree, rebasé sur
 * `depuis` : ses seuls commits, jamais ceux du lead ni d'un autre run), du plus ancien au plus récent ; le dernier titre qui cite une sous-tâche a le
 * dernier mot (L1083) : cité comme fait, elle est close ; cité nié (« non faite », un revert), elle reste ouverte, même nommée par la demande.
 * Le corps d'un commit ne clôt rien : il raconte (« t1 : la mesure attend mini-blue ») plus qu'il n'atteste.
 */
export function sousTachesDesCommits(e, depuis, raf = RAF) {
  delete e.sous_taches_non_lues;
  if (!e.lot) return;
  // Le titre est la première ligne du message, pas `%s` : git y joint tout le premier paragraphe (une deuxième ligne sans ligne blanche après le titre).
  // `-z` : les messages sont séparés par un NUL, qu'aucun message ne peut porter (revue r2 : un 0x1e copié dans un corps ouvrait un faux titre).
  const log = spawnSync('git', ['log', '--reverse', '-z', '--format=%B', `${depuis}..HEAD`], { cwd: e.worktree, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (log.status !== 0) {
    // Revue r2 : des titres non lus (corps au-delà du tampon, ref absente) ne laissent pas close une sous-tâche qu'un titre a pu nier — rien n'est clos.
    e.sous_taches_non_lues = `git log : ${`${log.stderr ?? ''}`.trim().split('\n')[0] || log.error?.message || `code ${log.status ?? log.signal}`}`;
    delete e.sous_taches;
    return;
  }
  // Plan illisible : les titres sont lus quand même contre les sous-tâches que la demande nomme (un titre peut les nier) ; aucune autre n'est close.
  const lu = lireOuvertes(e.repo, e.lot, raf);
  if (lu.erreur) e.sous_taches_non_lues = `raf list : ${lu.erreur}`;
  const ouvertes = lu.erreur ? e.sous_taches ?? [] : lu.ids;
  const ids = new Set(e.sous_taches ?? []);
  for (const titre of log.stdout.split('\0').map((m) => m.split('\n')[0])) {
    const { faites, niees } = lectureSousTaches(ouvertes, titre);
    faites.forEach((id) => ids.add(id));
    niees.forEach((id) => ids.delete(id));
  }
  if (ids.size) e.sous_taches = [...ids];
  else delete e.sous_taches;
}

/**
 * Le dépôt rendu : `raf attente appliquer`, avec `--sous-taches` pour un run intégré qui en traite. Rend les lignes à dire après la ligne de fin ; quand
 * des écritures restent en attente (refusées, dépôt encore tenu), les précède d'une alerte, les termine par la commande qui les rejoue et pose
 * `e.attente_restee`.
 */
export function appliquerAttente(e, raf = RAF) {
  delete e.attente_restee; // celle d'une fin précédente du même run (reprise) ne vaut plus
  const clore = e.etat === 'integre' ? e.sous_taches ?? [] : [];
  if (!clore.length && !existsSync(join(e.repo, PLAN_EN_ATTENTE))) return laissees(e, clore, true, raf);
  const args = [raf, 'attente', 'appliquer', ...(clore.length ? ['--sous-taches', clore.join(',')] : [])];
  const r = spawnSync(process.execPath, args, { cwd: e.repo, encoding: 'utf8' });
  const sortie = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status === 0) return [...(sortie ? [sortie] : []), ...laissees(e, clore, true, raf)];
  // Les sous-tâches d'abord (plan et file relus ensemble), puis l'alerte sur la file telle qu'elle est après cette lecture.
  const suite = laissees(e, clore, false, raf);
  return [...attenteRestee(e, sortie, r), ...suite];
}

/**
 * L1083 : les sous-tâches du lot d'un run intégré qui restent ouvertes, relues dans le plan APRÈS l'attente (une close entre-temps par le lead n'est pas
 * nommée), posées dans `e.sous_taches_ouvertes`, et les lignes qui les nomment. Celles que le run clôt n'en sont pas quand l'attente a réussi ; quand
 * elle a échoué (`appliquee` faux), celles encore ouvertes sont dites à part : retenues dans l'attente (la rejouer les clôt), ou jamais enregistrées
 * (raf interrompu avant elles : seul un raf done les clôt). Un plan illisible est dit, plutôt qu'une liste vide qui ne nomme rien.
 * Revue r2 : la file est lue avant et après le plan, et la lecture reprise tant qu'elle a changé entre les deux (le lead qui rejoue l'attente pendant
 * la lecture : la sous-tâche qu'il vient de clore n'est dite ni ouverte ni perdue) ; des titres non lus à l'intégration sont la raison dite.
 */
function laissees(e, clore, appliquee, raf) {
  delete e.sous_taches_ouvertes;
  if (e.etat !== 'integre' || !e.lot) return [];
  const { lu, file } = instantane(e, appliquee, raf);
  if (lu.erreur) {
    return [`⚠ sous-tâches de ${e.lot} non relues après l'attente (raf list : ${lu.erreur}) : celles laissées ouvertes ne sont pas nommées — raf list pour les voir`];
  }
  const ids = lu.ids.filter((id) => !clore.includes(id));
  const enAttente = appliquee ? [] : lu.ids.filter((id) => clore.includes(id));
  const lignes = [];
  const pourquoiOuvertes = e.sous_taches_non_lues ? ` : les titres des commits du run n'ont pas été lus (${e.sous_taches_non_lues})`
    : ', ni nommée(s) par la demande ni citée(s) comme faite(s) par un titre de commit du run';
  if (ids.length) lignes.push(`sous-tâche(s) laissée(s) ouverte(s)${pourquoiOuvertes} (L1083) : ${ids.join(', ')}`
    + ` — chacune faite : raf done <lot>/<tâche> ; ${e.lot} ne se clôt qu'ensuite`);
  if (enAttente.length) lignes.push(...clotureEnSuspens(enAttente, file));
  const ouvertes = [...ids, ...enAttente];
  if (ouvertes.length) e.sous_taches_ouvertes = ouvertes;
  return lignes;
}

/** La file puis le plan, lus comme un seul instant : après une attente en échec, relus (3 fois au plus) tant que la file a changé pendant la lecture du plan. */
function instantane(e, appliquee, raf) {
  let lu, file;
  for (let essai = 0; essai < 3; essai++) {
    file = lireFile(e.repo);
    lu = lireOuvertes(e.repo, e.lot, raf);
    if (appliquee || JSON.stringify(lireFile(e.repo)) === JSON.stringify(file)) break;
  }
  return { lu, file };
}

/**
 * Les lignes des sous-tâches que le run clôt et qui sont encore ouvertes après une attente en échec. Une clôture en file est l'écriture `done <id>`
 * elle-même, pas un texte qui la contient (revue r2 : une note « prévoir raf done L1/t1 demain »).
 */
function clotureEnSuspens(enAttente, file) {
  const retenues = file === null ? [] : enAttente.filter((id) => file.some((w) => w.length === 2 && w[0] === 'done' && w[1] === id));
  const perdues = enAttente.filter((id) => !retenues.includes(id));
  const lignes = [];
  if (retenues.length) lignes.push(`sous-tâche(s) citée(s) comme faite(s) par le run, encore ouverte(s), leur clôture retenue dans l'attente : ${retenues.join(', ')} — raf attente appliquer`);
  const pourquoi = file === null ? 'non retrouvée dans l\'attente, illisible' : 'jamais enregistrée : raf arrêté avant elle';
  if (perdues.length) lignes.push(`sous-tâche(s) citée(s) comme faite(s) par le run, encore ouverte(s), leur clôture ${pourquoi} : ${perdues.join(', ')}`
    + ` — chacune : ${perdues.map((id) => `raf done ${id}`).join(' ; ')}`);
  return lignes;
}

/** Les écritures du plan en attente (l'argv de chacune), lues dans le fichier ; [] sans fichier, null quand il ne se lit pas. */
function lireFile(repo) {
  const f = join(repo, PLAN_EN_ATTENTE);
  if (!existsSync(f)) return [];
  try {
    const ecritures = parse(readFileSync(f, 'utf8')) ?? [];
    return Array.isArray(ecritures) ? ecritures.map((w) => (Array.isArray(w?.argv) ? w.argv.map(String) : [])) : null;
  } catch {
    return null;
  }
}

/**
 * `raf attente appliquer` en échec : l'alerte, la sortie de raf, la commande qui rejoue ce qui reste ; `e.attente_restee` posé pour l'état et --liste.
 * Revue r2 : quand plus rien n'est en attente (raf interrompu après sa dernière écriture), il n'y a rien à rejouer et la ligne le dit.
 */
function attenteRestee(e, sortie, r) {
  const code = r.status ?? r.signal, brut = sortie || r.error?.message || `code ${code}`;
  if (lireFile(e.repo)?.length === 0) {
    const comment = r.status === null ? `ne s'est pas terminé (${r.signal ?? r.error?.message})` : `a rendu le code ${r.status}`;
    return [`⚠ raf attente appliquer ${comment}${sortie ? ` — ${sortie.split('\n').at(-1).trim()} —` : ''}, mais plus rien n'est en attente : rien à rejouer — raf list pour voir le plan`];
  }
  e.attente_restee = brut.split('\n').find((l) => /restée\(s\) en attente|refusé/.test(l))?.replace(/^raf: /, '').trim() || `raf attente appliquer : code ${code}`;
  const suite = /à régler, puis raf attente appliquer/.test(sortie) ? [] : ['  puis : raf attente appliquer (raf attente les liste)'];
  return ['⚠ plan en attente : des écritures restent en attente à la fin du run, le plan n\'est pas à jour — à régler avant de pousser :',
    ...brut.split('\n').map((l) => `  ${l.trim()}`), ...suite];
}

/** La note de `cadence run --liste` : ce que l'attente a laissé à la fin du run, tant que le plan en attente est là ; '' sinon. */
export function noteAttente(e) {
  if (!e.attente_restee || !existsSync(join(e.repo, PLAN_EN_ATTENTE))) return '';
  return `plan en attente non appliqué à la fin : ${e.attente_restee} (raf attente)`;
}
