// L1327, critère 6 : cadence run d'un lot visible (`visible: true` ou `screen:`) sans spec prête s'arrête avant toute écriture et dit la commande à jouer.
// Une spec est prête quand `cadence spec pret` l'a dit et que rien n'a changé depuis (spec-prete.mjs), fiche, maquette et résultat commités : le worktree du
// run part du commit. Passent sans elle : un lot déjà commencé (une correction), et `--sans-spec "<raison>"`, la raison notée au plan.
// JavaScript, comme maquette-du-run.mjs : v2 l'importe hors de son rootDir (budget de lignes de v2/src, R29).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { fichiersNonCommites } from './arbre-non-commite.mjs';
import { clePorte } from './cle-porte.mjs';
import { dossierSpecs } from './commandes-du-brief.mjs';
import { derivesDuPlan, estDerive } from './derives-du-plan.mjs';
import { lotsDuRun, lotsJoues } from './fournee-run.mjs';
import { argShell } from './porte-rapide.mjs';
import { gitSpawnSync } from './git-tampon.mjs';
import { refDuRun } from './maquette-validee.mjs';
import { lotEcranNeuf } from './maquette-du-run.mjs';
import { DOSSIER_NOUVEAUTES, lotDuPlan, lotVisible, nomsDuRun, texteDuLot } from './nouveautes-du-run.mjs';
import { revuesDuLotListe, runsDuDepot } from './runs-du-lot.mjs';
import { aCommiter, depuisIci, etatPret, lireFiche, resultatDe } from './spec-prete.mjs';

const RAF = fileURLToPath(new URL('../bin/raf.js', import.meta.url));
const GABARIT = fileURLToPath(new URL('../templates/fiche.yaml', import.meta.url));
const liste = (v) => (v == null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);
const parentDe = (repo, lot) => [...nomsDuRun(repo, lot).entier][0];

/**
 * Le dossier des fiches du projet (porte.spec.dir), sous le nom que git et `cadence spec pret` lui donnent, lien symbolique suivi : ce nom fait la clé de
 * chaque empreinte et dit quels commits n'ont touché que la spec. Un cadence.yaml absent ou illisible garde le défaut.
 */
function dossierDesSpecs(repo) {
  let dir = dossierSpecs({});
  try { dir = dossierSpecs(clePorte(parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8'))).valeur ?? {}); } catch { /* le défaut */ }
  try { return relative(realpathSync(repo), realpathSync(join(repo, dir))).split(sep).join('/') || '.'; } catch { return dir; }
}

/**
 * Les fiches qui nomment le lot (`ecran.lot` ou `sujet.lot`, un id ou une liste) : pour un lot, les siennes et celles de ses sous-tâches ; pour une
 * sous-tâche, les siennes, sinon celles de son lot. `illisibles` : les fiches qui ne se lisent pas, dont personne ne sait de quel lot elles sont.
 */
function fichesDuLot(repo, lot) {
  const dir = dossierDesSpecs(repo), { soi, tous } = nomsDuRun(repo, lot), abs = join(repo, dir);
  const dossiers = existsSync(abs) ? readdirSync(abs, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  const lues = dossiers.map((d) => posix.join(dir, d, 'fiche.yaml')).filter((f) => existsSync(join(repo, f))).map((fiche) => ({ fiche, ...lireFiche(repo, fiche) }));
  const pour = (ids) => lues.filter(({ doc }) => doc && [...liste(doc.ecran?.lot), ...liste(doc.sujet?.lot)].some((l) => ids.has(l)));
  const siennes = pour(new Set([...soi, ...tous]));
  return { dir, fiches: siennes.length ? siennes : pour(new Set([parentDe(repo, lot)])), illisibles: lues.filter((l) => l.erreur) };
}

/** Ce qui manque à une fiche et la commande qui y répond, à jouer depuis `cwd` ; null quand elle est prête et commitée. */
function manqueFiche(repo, cwd, { fiche }) {
  const e = etatPret(repo, fiche);
  if (!e.prete) {
    const humain = e.resultat?.etat === 'humain';
    return `${fiche} : ${e.manque}\n    à jouer${humain ? ', la décision écrite dans la fiche' : ''} : cadence spec pret ${argShell(depuisIci(repo, cwd, fiche))}${humain ? ' --tranche "<sa décision>"' : ''}`;
  }
  const reste = aCommiter(repo, cwd, [...e.pieces.fichiers, resultatDe(fiche)], 'docs: spec prête');
  const ignores = reste?.ignores.length ? ` ; ignoré par git : ${reste.ignores.join(', ')}, d'où -f` : '';
  return reste ? `${fiche} : prête mais pas commitée, le run partirait sans elle (${reste.fichiers.join(', ')}${ignores})\n    à jouer : ${reste.commande}` : null;
}

/** Ce qui manque à la spec du lot pour lancer, en lignes ; vide : prête. Un écran neuf (`screen: page`) veut au moins une fiche avec sa partie `ecran`. */
function manquesSpec(repo, lot, cwd) {
  const { dir, fiches, illisibles } = fichesDuLot(repo, lot), manques = fiches.map((f) => manqueFiche(repo, cwd, f)).filter(Boolean);
  const neuf = lotEcranNeuf(repo, lot) && !fiches.some(({ doc }) => doc.ecran);
  if (fiches.length && !neuf) return manques;
  const quoi = fiches.length ? `le lot ajoute un écran (screen: page) et aucune de ses fiches n'a de partie « ecran » (${fiches.map((f) => f.fiche).join(', ')})`
    : `aucune fiche de ${dir}/ ne nomme le lot ${lot} (clé « lot » de ecran: ou de sujet:)`;
  return [`${quoi}\n    à écrire, à la main ou par un cadence run sans --lot : ${dir}/<écran>/fiche.yaml avec « lot: ${lot} » (gabarit : ${GABARIT}) et sa maquette, puis cadence spec pret ${depuisIci(repo, cwd, dir)}/<écran>/fiche.yaml`,
    ...illisibles.map((l) => `⚠ ${l.fiche} : illisible (${l.erreur}), son lot n'est pas connu`), ...manques];
}

/** Le lot demande une spec : visible lui-même, ou sous-tâche d'un lot visible qui ne dit rien d'elle-même (`visible: false` est respecté). */
function demandeSpec(repo, lot) {
  if (lotVisible(repo, lot)) return true;
  const l = lotDuPlan(repo, lot), parent = parentDe(repo, lot);
  return !!l && l.visible === undefined && l.screen === undefined && parent !== lot && lotVisible(repo, parent);
}

/**
 * Les commits propres à `ref` depuis `depuis` ont touché autre chose que la spec : un fichier hors du dossier des fiches, de .cadence/, du plan et de ses dérivés,
 * et de l'entrée Nouveautés que le brief demande. null sans commit, ou illisible. Noté dans l'état après chaque session (`hors_spec`, lot-visible.ts).
 */
export function horsSpec(cwd, depuis, ref) {
  const lire = (...args) => { const r = gitSpawnSync(args, { cwd, encoding: 'utf8' }); return r.status === 0 ? r.stdout : ''; };
  if (!Number(lire('rev-list', '--count', `${depuis}..${ref}`))) return null;
  const d = derivesDuPlan(cwd), dossiers = [dossierDesSpecs(cwd), '.cadence', DOSSIER_NOUVEAUTES].map((x) => `${x}/`);
  return lire('diff', '--name-only', '--no-renames', '-z', `${depuis}...${ref}`).split('\0').filter(Boolean)
    .some((f) => f !== d.plan && !estDerive(d, f) && !dossiers.some((x) => f.startsWith(x)));
}
/** Un run non abandonné a commencé le code : ce que sa session a noté, sinon ses commits, sinon son intégration. */
const aCode = (repo, e) => !e.clos?.abandon && (e.hors_spec ?? (e.base && refDuRun(e) ? horsSpec(repo, e.base, refDuRun(e)) : null) ?? !!e.integre);

/** La note que --sans-spec pose au lot (`noter`) : sur une autre machine, la seule trace partagée d'un lot parti et pas encore revu au plan. */
const NOTE = 'cadence run --sans-spec, lancé sans spec prête : ';

/**
 * Le lot a déjà du travail : une revue au plan, ou un run (du lot ou d'une de ses sous-tâches, porteur ou passager d'une fournée) qui a commité autre chose
 * que la spec. Sans aucun run du lot sur cette machine, la note de --sans-spec au plan ; avec un run ici, ses commits disent s'il a commencé.
 */
function dejaCommence(repo, lot, dossier) {
  const { entier } = nomsDuRun(repo, lot), lies = [lot, parentDe(repo, lot)];
  if (lies.some((x) => { const r = revuesDuLotListe(lotDuPlan(repo, x) ?? {}); return !!(r.revue || r.ux || r.avant.length || r.avantUx.length); })) return true;
  const porte = (ids) => ids.some((l) => entier.has(l)), ici = runsDuDepot(dossier, repo).filter((e) => porte(lotsDuRun(e)));
  return ici.length ? ici.some((e) => porte(lotsJoues(e)) && aCode(repo, e)) : lies.some((x) => texteDuLot(repo, x)?.includes(NOTE));
}

/** La raison de --sans-spec notée au lot par raf, puis commitée si le plan était propre ; jamais deux fois la même. Un échec est dit, le run part. */
function noter(repo, lot, raison, { out, sansIntegration }) {
  const texte = `${NOTE}${raison}`, d = derivesDuPlan(repo);
  if (texteDuLot(repo, lot)?.split('\n').some((l) => l.endsWith(texte))) { out(`--sans-spec : raison déjà notée au lot ${lot}`); return; }
  const propre = !(fichiersNonCommites(repo) ?? [d.plan]).includes(d.plan);
  const r = spawnSync(process.execPath, [RAF, 'note', lot, '--', texte], { cwd: repo, encoding: 'utf8', timeout: 60_000 });
  if (r.status !== 0) { out(`⚠ --sans-spec : raison non notée au plan (${`${r.stderr}${r.stdout}`.trim().split('\n')[0] || `code ${r.status}`}) — la noter : raf note ${argShell(lot)} -- ${argShell(texte)}`); return; }
  const sales = fichiersNonCommites(repo) ?? [];
  if (!sales.includes(d.plan)) { out(`--sans-spec : ${r.stdout.trim().split('\n')[0]}`); return; } // plan tenu par un run : la note attend
  if (sansIntegration || !propre) { out(`--sans-spec : raison notée au lot ${lot}, à commiter avec le plan (${d.plan})`); return; }
  const fichiers = [d.plan, ...sales.filter((f) => f !== d.plan && estDerive(d, f) && gitSpawnSync(['cat-file', '-e', `HEAD:${f}`], { cwd: repo }).status === 0)];
  const c = gitSpawnSync(['commit', '-q', '-m', d.commit.replaceAll('{lot}', lot).replaceAll('{action}', 'lancé sans spec prête').replaceAll('{vague}', 'cadence run'), '--', ...fichiers], { cwd: repo, encoding: 'utf8' });
  out(c.status === 0 ? `--sans-spec : raison notée au lot ${lot} et commitée` : `⚠ --sans-spec : raison notée au lot ${lot}, commit refusé (${c.stderr.trim().split('\n')[0]})`);
}

/**
 * La garde au lancement de `cadence run` : jette le refus (rien n'est encore écrit), ou rend la note de --sans-spec à poser au plan, à chaque lot à qui sa spec
 * manque. `lots` : la fournée (--avec, L1346), porteur en premier ; sans elle, le seul `lot`. executerRun pose la note après ses propres refus et après le commit
 * d'un `raf start` laissé là. Le run qu'un --fond détache, gardé par son lanceur, n'est plus refusé et pose la note.
 */
export function garderSpec(repo, { lot, lots = lot ? [lot] : [], raison, env, dossier, out, sansIntegration, cwd = repo }) {
  if (env.CADENCE_RUN_JOURNAL && raison === undefined) return undefined;
  const sans = lots.filter((l) => demandeSpec(repo, l) && !dejaCommence(repo, l, dossier))
    .map((l) => ({ lot: l, manques: manquesSpec(repo, l, cwd) })).filter((x) => x.manques.length);
  if (raison === undefined) {
    if (!sans.length) return undefined;
    const noms = sans.map((x) => x.lot).join(', '), s = sans.length > 1 ? 's' : '';
    throw new Error(`⚠ lot${s} ${noms} visible${s} sans spec prête (L1327), rien n'est lancé :\n${[...new Set(sans.flatMap((x) => x.manques))].map((m) => `  - ${m}`).join('\n')}\n`
      + '  ou lancer quand même, la raison notée au plan : même commande avec --sans-spec "<raison>"');
  }
  if (!sans.length) { out(`--sans-spec sans objet : ${lots.length ? `le lot ${lots.join(', ')} n'a pas besoin de cette exception (spec prête, lot non visible ou déjà commencé)` : 'run sans --lot'}`); return undefined; }
  return () => { for (const x of sans) noter(repo, x.lot, raison.trim().replace(/\s+/g, ' '), { out, sansIntegration }); };
}

/** Le paragraphe du brief : la spec du lot est la référence à lire. Vide sans spec. */
export function consigneSpec(specs) {
  if (!specs.length) return '';
  const uniques = [...new Map(specs.map((s) => [s.fiche, s])).values()]; // une fiche peut nommer plusieurs lots d'une fournée
  const une = (s) => `\`${s.fiche}\`${s.maquettes.map((m) => `, maquette \`${m}\``).join('')}${s.prete ? '' : ' (modifiée depuis sa relecture)'}`;
  return `Spec du lot (à lire en entier avant de coder) : ${uniques.map(une).join(' ; ')}. Relue par les experts du projet puis lue à l'aveugle sans question, elle est la `
    + 'référence du comportement, des règles, des gestes, des données et du hors-périmètre. Si la demande ci-dessus la contredit, la demande l\'emporte : dis-le dans ton rapport.\n\n';
}

/** Les fiches du lot que `cadence spec pret` a déclarées prêtes, avec leurs maquettes ; `prete` faux : modifiées depuis (une correction de l'humain reportée). */
export const specsDuLot = (repo, lot) => fichesDuLot(repo, lot).fiches.map(({ fiche }) => ({ fiche, ...etatPret(repo, fiche) }))
  .filter((s) => s.resultat?.etat === 'prete').map(({ fiche, prete, pieces }) => ({ fiche, prete, maquettes: pieces.maquettes }));
