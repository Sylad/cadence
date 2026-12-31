// La fin d'un cadence run et le plan en attente. Un « raf done » mis en attente peut échouer sur une sous-tâche encore ouverte que le run
// a pourtant faite ; les écritures suivantes restent alors en attente, et si la fin du run ne le dit qu'au milieu du journal,
// le lead découvre le plan non à jour au moment de pousser.
// Deux choses ici : un run qui fait une sous-tâche la clôt en s'intégrant (nommée par la demande ET déclarée par une ligne « Sous-taches-faites: … »
// d'un commit du run — L1083 —, close par `raf attente appliquer --sous-taches`), et ce que l'attente laisse est dit APRÈS la ligne de fin, gardé dans
// l'état (`attente_restee`) et rappelé par `cadence run --liste`.
// JavaScript sans autre dépendance que yaml, comme scripts/plafond-escalade.mjs : v2 l'importe hors de son rootDir (le budget de lignes de v2/src, R29, garde la colle seule).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { PLAN_EN_ATTENTE } from './arbre-non-commite.mjs';
import { lotsDuRun } from './fournee-run.mjs';
import { gitSpawnSync } from './git-tampon.mjs';

// Le raf du paquet, comme v2/src/run/run.ts (un test passe le sien).
const RAF = fileURLToPath(new URL('../bin/raf.js', import.meta.url));
const ouverte = (status) => status === 'todo' || status === 'doing';
const echappe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Les sous-tâches ouvertes du lot (ou des lots d'une fournée, L1346) dans le plan (`raf list --json`), en `<lot>/<tâche>` ; [] quand le plan ne se lit pas (le run part quand même).
 * `lireOuvertes` dit en plus pourquoi la lecture a échoué (`erreur`), pour la fin du run qui ne doit pas taire une liste qu'elle n'a pas pu lire.
 */
export const sousTachesOuvertes = (repo, lot, raf = RAF) => lireOuvertes(repo, lot, raf).ids;
function lireOuvertes(repo, lot, raf) {
  const r = spawnSync(process.execPath, [raf, 'list', '--json'], { cwd: repo, encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 });
  if (r.status !== 0) return { ids: [], erreur: `${r.stderr ?? ''}`.trim().split('\n').at(-1) || r.error?.message || `code ${r.status ?? r.signal}` };
  try {
    const plan = JSON.parse(r.stdout);
    return { ids: [lot].flat().flatMap((id) => (plan.find((x) => x.id === id)?.tasks ?? []).filter((t) => ouverte(t.status)).map((t) => `${id}/${t.id}`)) };
  } catch (err) {
    return { ids: [], erreur: `sortie illisible (${err.message})` };
  }
}

// L1083 : une citation n'est pas une preuve. Vécu 07-12 (fonds-ecran L13, deux runs) : le commit disait « L13/t1 non faite » et la sous-tâche a été
// close. Trois revues non conformes sur une même cause : lire dans la phrase si la citation est niée demande une liste de mots, et un mot hors de la
// liste vaut « fait » (« seuil non validé (L13/t1) », « en attente », « sans toucher à L13/t1 »…). Le principe est inversé, sans liste de mots :
// une sous-tâche n'est close que si (1) la demande du run la nomme (son id y est cité) ET (2) un commit du run la déclare faite par une ligne à elle
// seule, « Sous-taches-faites: L13/t1 ». Une phrase qui cite l'id (titre, corps, « L13/t1 non faite », « mesure bloquée (L13/t1) ») ne déclare rien :
// quels que soient ses mots, la sous-tâche reste ouverte. Ce que la demande écarte (« sans toucher à L13/t1 ») n'est pas lu par un programme : la
// session, à qui le brief le dit, ne le déclare pas. À tort ouverte, la sous-tâche est nommée à la fin du run et se clôt d'un raf done ; à tort close,
// le lot est clos sur un travail non fait.
const ID = String.raw`[\p{L}\p{N}_.-]+\/[\p{L}\p{N}_.-]+`;
// Un id de lot peut porter un point ou un tiret (plan.idPattern : `X3.4`, `AB-1.2`) : `X3.4/t1` n'est lu ni dans `AX3.4/t1`, ni dans `B-X3.4/t1`.
const citation = (id) => new RegExp(`(?<![\\p{L}\\p{N}_/.-])${echappe(id)}(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}_])`, 'u');

/** Les sous-tâches de `ouvertes` dont `texte` cite l'id (`L972/t1`, jamais lu dans `L972/t10` ni `L19/t1`), quels que soient les mots autour. */
export const sousTachesCitees = (ouvertes, texte) => ouvertes.filter((id) => citation(id).test(texte));

// La ligne de déclaration : la clé, puis des ids et rien d'autre (« Sous-taches-faites: L1/t1 (sauf la mesure) » ne déclare rien), dès la première colonne
// (une ligne citée, en retrait ou derrière « > », ne déclare rien). La clé se lit avec ou sans accent, en majuscules ou non ; aucun autre mot ne compte.
export const CLE_DECLARATION = 'Sous-taches-faites';
// La clé lue est celle qui est dite (CLE_DECLARATION, son « a » de « taches » lu avec ou sans accent) : la ligne que donnent le brief, la fin du run et raf est celle qui clôt.
const DECLARATION = new RegExp(String.raw`^${echappe(CLE_DECLARATION).replace('a', '[aâ]')} ?: *(${ID}(?: *, *${ID})*) *$`, 'iu');
/** La ligne qui déclare `ids` faites dans un message de commit, telle que `sousTachesDeclarees` la lit. */
export const ligneDeclaration = (ids) => `${CLE_DECLARATION}: ${ids.join(', ')}`;
/**
 * La règle de clôture dite pour `ids` (revue L1083 r4) : ce qu'annonce `raf done <lot>` mis en attente pendant un run du lot. Écrite ici, à côté de la
 * règle appliquée (`sousTachesDesCommits`), avec la ligne de `ligneDeclaration` : le message de raf ne peut plus décrire une autre règle que celle du run.
 */
export function regleCloture(ids) {
  const p = ids.length > 1;
  return `${ids.join(', ')} ${p ? 'ne sont closes' : 'n\'est close'} à son intégration que si la demande du run ${p ? 'les' : 'la'} nomme ET qu'un de ses commits `
    + `${p ? 'les' : 'la'} déclare ${p ? 'faites' : 'faite'} par une ligne à elle seule de son message, « ${ligneDeclaration(ids)} » (${p ? 'les' : 'la'} citer dans un titre ou une phrase ne clôt rien : L1083)`;
}
const declares = (ligne) => DECLARATION.exec(ligne)?.[1].split(',').map((id) => id.trim()) ?? [];
/** Le titre visé par un titre de revert (`Revert "<titre>"` de git, `revert: <titre>`, `revert(L1): <titre>`) ; null pour tout autre titre. */
function titreAnnule(titre) {
  const m = /^Revert +"(.*)$/i.exec(titre) ?? /^revert(?:\([^)]*\))?!?:(.*)$/i.exec(titre);
  return m ? m[1].trim().replace(/"$/, '').trim() : null;
}

/**
 * Ce que les messages des commits du run (du plus ancien au plus récent) déclarent des sous-tâches de `ouvertes` : `declarees`, par une ligne
 * « Sous-taches-faites: … » d'un commit que rien n'annule ; `annulees`, déclarées puis annulées par un revert et pas redéclarées depuis. Un revert annule
 * les déclarations des commits antérieurs qui portent le titre qu'il vise ; quand aucun ne le porte (titre libre, commit hors du run), le doute annule
 * toutes les déclarations antérieures. Le commit qui rétablit le travail (revert du revert, `Reapply`) ne rétablit rien : il redéclare, par sa ligne.
 */
export function sousTachesDeclarees(ouvertes, messages) {
  const commits = [], annulees = new Set();
  for (const message of messages) {
    const lignes = message.normalize('NFC').split('\n').map((l) => l.replace(/\r$/, ''));
    const titre = lignes[0].trim(), vise = titreAnnule(titre);
    if (vise !== null) {
      const vises = commits.filter((c) => c.titre === vise);
      for (const c of vises.length ? vises : commits) { c.ids.forEach((id) => annulees.add(id)); c.ids = []; }
    }
    commits.push({ titre, ids: lignes.flatMap(declares) });
  }
  const declarees = new Set(commits.flatMap((c) => c.ids));
  return { declarees: ouvertes.filter((id) => declarees.has(id)), annulees: ouvertes.filter((id) => annulees.has(id) && !declarees.has(id)) };
}

/**
 * Au lancement d'un run du lot `lot` : la ligne qui nomme les sous-tâches ouvertes que la demande cite, et la consigne du brief qui nomme les ouvertes,
 * dit celles que la demande nomme et donne la ligne de déclaration. Rien n'est gardé dans l'état : à l'intégration, la demande est relue contre les
 * sous-tâches ouvertes à ce moment-là (une liste notée au lancement serait périmée si le lead en clôt ou en ajoute une pendant le run).
 */
export function sousTachesDuRun(a) {
  const ouvertes = a.lot ? sousTachesOuvertes(a.repo, lotsDuRun(a), a.raf) : [];
  if (!ouvertes.length) return { champs: {}, lignes: [], consigne: '' };
  const ids = sousTachesCitees(ouvertes, a.demande);
  const ligne = ligneDeclaration([ids[0] ?? ouvertes[0]]);
  const consigne = `Sous-tâches ouvertes du lot : ${ouvertes.join(', ')}. ${ids.length ? `La demande nomme : ${ids.join(', ')}` : 'La demande n\'en nomme aucune'}. `
    + `Quand tu as fait en entier une sous-tâche, écris dans le message du commit qui la finit une ligne à elle seule, sans rien d'autre sur la ligne : `
    + `« ${ligne} » (plusieurs ids : séparés par des virgules). Le run ne clôt en s'intégrant qu'une sous-tâche que la demande nomme et que cette ligne déclare ; `
    + `la citer ailleurs (titre du commit, phrase) ne clôt rien. N'écris pas cette ligne pour une sous-tâche non faite, partielle, en attente ou que la demande `
    + `écarte (dis-le dans une phrase ou dans le rapport) : elle reste ouverte, la fin du run la nomme et le lead la ferme.\n\n`;
  if (!ids.length) return { champs: {}, lignes: [], consigne };
  return { champs: {}, lignes: [`cadence run ${a.id} : sous-tâche(s) nommée(s) par la demande : ${ids.join(', ')} — close(s) quand le run s'intègre si un de ses commits `
    + `la déclare faite (ligne « ${ligne} », L1083)`], consigne };
}

const CHAMPS = ['sous_taches', 'sous_taches_non_lues', 'sous_taches_hors_demande', 'sous_taches_annulees'];
const poser = (e, champ, ids) => { if (ids.length) e[champ] = ids; };

/**
 * À l'intégration : `e.sous_taches`, les sous-tâches que le run clôt — ouvertes dans le plan à cet instant, nommées par la demande (`e.demande`) ET
 * déclarées par un commit du run (`depuis..HEAD` dans son worktree, rebasé sur `depuis` : ses seuls commits, jamais ceux du lead ni d'un autre run).
 * Tout est recalculé à chaque appel, rien ne survit d'un calcul précédent (reprise, état écrit par une version d'avant). Déclarées hors de la demande :
 * `sous_taches_hors_demande` ; déclaration annulée par un revert : `sous_taches_annulees` — la fin du run les dit. Une lecture manquée (git log, raf
 * list) ne clôt rien et sa raison est gardée (`sous_taches_non_lues`).
 */
export function sousTachesDesCommits(e, depuis, raf = RAF) {
  CHAMPS.forEach((c) => delete e[c]);
  if (!e.lot) return;
  // `-z` : les messages sont séparés par un NUL, qu'aucun message ne peut porter (revue r2 : un 0x1e copié dans un corps ouvrait un faux message).
  const log = gitSpawnSync(['log', '--reverse', '-z', '--format=%B', `${depuis}..HEAD`], { cwd: e.worktree, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (log.status !== 0) {
    e.sous_taches_non_lues = `git log : ${`${log.stderr ?? ''}`.trim().split('\n')[0] || log.error?.message || `code ${log.status ?? log.signal}`}`;
    return;
  }
  const lu = lireOuvertes(e.repo, lotsDuRun(e), raf);
  if (lu.erreur) { e.sous_taches_non_lues = `raf list : ${lu.erreur}`; return; }
  const { declarees, annulees } = sousTachesDeclarees(lu.ids, log.stdout.split('\0'));
  const nommees = sousTachesCitees(lu.ids, `${e.demande ?? ''}`);
  poser(e, 'sous_taches', declarees.filter((id) => nommees.includes(id)));
  poser(e, 'sous_taches_hors_demande', declarees.filter((id) => !nommees.includes(id)));
  poser(e, 'sous_taches_annulees', annulees);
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
 * la lecture : la sous-tâche qu'il vient de clore n'est dite ni ouverte ni perdue) ; des messages non lus à l'intégration sont la raison dite.
 * Celles que le run a déclarées sans que la demande les nomme, et celles dont un revert a annulé la déclaration, sont dites à la suite.
 */
function laissees(e, clore, appliquee, raf) {
  delete e.sous_taches_ouvertes;
  if (e.etat !== 'integre' || !e.lot) return [];
  const { lu, file } = instantane(e, appliquee, raf);
  if (lu.erreur) {
    return [`⚠ sous-tâches de ${lotsDuRun(e).join(', ')} non relues après l'attente (raf list : ${lu.erreur}) : celles laissées ouvertes ne sont pas nommées — raf list pour les voir`];
  }
  const ids = lu.ids.filter((id) => !clore.includes(id));
  const enAttente = appliquee ? [] : lu.ids.filter((id) => clore.includes(id));
  const lignes = [];
  const pourquoi = e.sous_taches_non_lues ? `les messages des commits du run n'ont pas été lus (${e.sous_taches_non_lues})`
    : `le run ne clôt que celles que la demande nomme et qu'un de ses commits déclare par une ligne « ${ligneDeclaration(['<id>'])} »`;
  const dont = (texte, champ) => { const l = (e[champ] ?? []).filter((id) => ids.includes(id)); return l.length ? ` ; ${texte} : ${l.join(', ')}` : ''; };
  if (ids.length) lignes.push(`sous-tâche(s) laissée(s) ouverte(s) (L1083 : ${pourquoi}) : ${ids.join(', ')}`
    + dont('déclarée(s) faite(s) par le run mais pas nommée(s) par la demande', 'sous_taches_hors_demande')
    + dont('déclaration annulée par un revert du run', 'sous_taches_annulees') + ` — chacune faite : raf done <lot>/<tâche> ; ${lotsDuRun(e).join(' ou ')} ne se clôt qu'ensuite`);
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
    lu = lireOuvertes(e.repo, lotsDuRun(e), raf);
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
  if (retenues.length) lignes.push(`sous-tâche(s) déclarée(s) faite(s) par le run, encore ouverte(s), leur clôture retenue dans l'attente : ${retenues.join(', ')} — raf attente appliquer`);
  const pourquoi = file === null ? 'non retrouvée dans l\'attente, illisible' : 'jamais enregistrée : raf arrêté avant elle';
  if (perdues.length) lignes.push(`sous-tâche(s) déclarée(s) faite(s) par le run, encore ouverte(s), leur clôture ${pourquoi} : ${perdues.join(', ')}`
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
