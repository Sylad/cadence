// L1327, critère 6 : cadence run d'un lot visible (`visible: true` ou `screen:`) sans spec prête s'arrête avant toute écriture et dit la commande à jouer.
// Une spec est prête quand `cadence spec pret` l'a dit et que rien n'a changé depuis (spec-prete.mjs), fiche, maquette et résultat commités : le worktree du
// run part du commit. Passent sans elle : un lot déjà commencé (une correction), et `--sans-spec "<raison>"`, la raison notée au plan.
// JavaScript, comme maquette-du-run.mjs : v2 l'importe hors de son rootDir (budget de lignes de v2/src, R29).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { fichiersNonCommites } from './arbre-non-commite.mjs';
import { clePorte } from './cle-porte.mjs';
import { dossierSpecs } from './commandes-du-brief.mjs';
import { derivesDuPlan, estDerive } from './derives-du-plan.mjs';
import { argShell } from './porte-rapide.mjs';
import { gitSpawnSync } from './git-tampon.mjs';
import { ecransTouches, refDuRun } from './maquette-validee.mjs';
import { lotEcranNeuf } from './maquette-du-run.mjs';
import { lotDuPlan, lotVisible, nomsDuRun, texteDuLot } from './nouveautes-du-run.mjs';
import { revuesDuLotListe, runsDuDepot } from './runs-du-lot.mjs';
import { etatPret, lireFiche, resultatDe } from './spec-prete.mjs';

const RAF = fileURLToPath(new URL('../bin/raf.js', import.meta.url));
const GABARIT = fileURLToPath(new URL('../templates/fiche.yaml', import.meta.url));
const liste = (v) => (v == null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);
const parentDe = (repo, lot) => [...nomsDuRun(repo, lot).entier][0];

/** Le dossier des fiches du projet (porte.spec.dir) ; un cadence.yaml absent ou illisible garde le défaut. */
function dossierDesSpecs(repo) {
  try { return dossierSpecs(clePorte(parse(readFileSync(join(repo, 'cadence.yaml'), 'utf8'))).valeur ?? {}); } catch { return dossierSpecs({}); }
}

/**
 * Les fiches qui nomment le lot (`ecran.lot` ou `sujet.lot`, un id ou une liste) : pour un lot, les siennes et celles de ses sous-tâches ; pour une
 * sous-tâche, les siennes, sinon celles de son lot. `illisibles` : les fiches qui ne se lisent pas, dont personne ne sait de quel lot elles sont.
 */
function fichesDuLot(repo, lot) {
  const dir = dossierDesSpecs(repo), { soi, tous } = nomsDuRun(repo, lot), abs = join(repo, dir);
  const dossiers = existsSync(abs) ? readdirSync(abs, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  const lues = dossiers.map((d) => `${dir}/${d}/fiche.yaml`).filter((f) => existsSync(join(repo, f))).map((fiche) => ({ fiche, ...lireFiche(repo, fiche) }));
  const pour = (ids) => lues.filter(({ doc }) => doc && [...liste(doc.ecran?.lot), ...liste(doc.sujet?.lot)].some((l) => ids.has(l)));
  const siennes = pour(new Set([...soi, ...tous]));
  return { dir, fiches: siennes.length ? siennes : pour(new Set([parentDe(repo, lot)])), illisibles: lues.filter((l) => l.erreur) };
}

/** Les fichiers de la spec que git ne tient pas tels quels (modifiés, non suivis, ignorés) : le worktree du run ne les aurait pas. */
function nonCommites(repo, fichiers) {
  const r = gitSpawnSync(['--literal-pathspecs', 'status', '--porcelain', '--no-renames', '--ignored', '--untracked-files=all', '-z', '--', ...fichiers], { cwd: repo, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\0').filter(Boolean).map((l) => l.slice(3)) : fichiers;
}

/** Ce qui manque à une fiche et la commande qui y répond, ou null quand elle est prête et commitée. */
function manqueFiche(repo, { fiche }) {
  const e = etatPret(repo, fiche);
  if (!e.prete) return `${fiche} : ${e.manque}\n    à jouer : cadence spec pret ${argShell(fiche)}`;
  const non = nonCommites(repo, [...e.pieces.fichiers, resultatDe(fiche)]);
  return non.length ? `${fiche} : prête mais pas commitée, le run partirait sans elle (${non.join(', ')})\n    à jouer : git add -- ${non.map(argShell).join(' ')} && git commit -m ${argShell('docs: spec prête')} -- ${non.map(argShell).join(' ')}` : null;
}

/** Ce qui manque à la spec du lot pour lancer, en lignes ; vide : prête. Un écran neuf (`screen: page`) veut au moins une fiche avec sa partie `ecran`. */
function manquesSpec(repo, lot) {
  const { dir, fiches, illisibles } = fichesDuLot(repo, lot), manques = fiches.map((f) => manqueFiche(repo, f)).filter(Boolean);
  const neuf = lotEcranNeuf(repo, lot) && !fiches.some(({ doc }) => doc.ecran);
  if (fiches.length && !neuf) return manques;
  const quoi = fiches.length ? `le lot ajoute un écran (screen: page) et aucune de ses fiches n'a de partie « ecran » (${fiches.map((f) => f.fiche).join(', ')})`
    : `aucune fiche de ${dir}/ ne nomme le lot ${lot} (clé « lot » de ecran: ou de sujet:)`;
  return [`${quoi}\n    à écrire : ${dir}/<écran>/fiche.yaml avec « lot: ${lot} » (gabarit : ${GABARIT}) et sa maquette, puis cadence spec pret ${dir}/<écran>/fiche.yaml`,
    ...illisibles.map((l) => `⚠ ${l.fiche} : illisible (${l.erreur}), son lot n'est pas connu`), ...manques];
}

/** Le lot demande une spec : visible lui-même, ou sous-tâche d'un lot visible qui ne dit rien d'elle-même (`visible: false` est respecté). */
function demandeSpec(repo, lot) {
  if (lotVisible(repo, lot)) return true;
  const l = lotDuPlan(repo, lot), parent = parentDe(repo, lot);
  return !!l && l.visible === undefined && l.screen === undefined && parent !== lot && lotVisible(repo, parent);
}

/** Le lot a déjà du travail : une revue au plan, ou un run (du lot ou d'une de ses sous-tâches) intégré ou avec des commits, non abandonné. */
function dejaCommence(repo, lot, dossier) {
  const { entier } = nomsDuRun(repo, lot);
  const revue = [lot, parentDe(repo, lot)].some((x) => { const r = revuesDuLotListe(lotDuPlan(repo, x) ?? {}); return !!(r.revue || r.ux || r.avant.length || r.avantUx.length); });
  return revue || runsDuDepot(dossier, repo).some((e) => entier.has(e.lot) && !e.clos?.abandon
    && (!!e.integre || (!!e.base && !!refDuRun(e) && ecransTouches(repo, e.base, refDuRun(e)) !== null)));
}

/** La raison de --sans-spec notée au lot par raf, puis commitée si le plan était propre ; jamais deux fois la même. Un échec est dit, le run part. */
function noter(repo, lot, raison, { out, sansIntegration }) {
  const texte = `cadence run --sans-spec, lancé sans spec prête : ${raison}`, d = derivesDuPlan(repo);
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
 * La garde au lancement de `cadence run` : jette le refus (rien n'est encore écrit), ou note la raison de --sans-spec à chaque lot à qui sa spec manque.
 * `lots` : la fournée (--avec, L1346), porteur en premier ; sans elle, le seul `lot`. `avantNote` : ce qui doit être commité avant que la note ne change le
 * plan (un `raf start` laissé là). Rien dans le run qu'un --fond détache : son lanceur l'a gardé.
 */
export function garderSpec(repo, { lot, lots = lot ? [lot] : [], raison, env, dossier, out, sansIntegration, avantNote }) {
  if (env.CADENCE_RUN_JOURNAL) return;
  const sans = lots.filter((l) => demandeSpec(repo, l) && !dejaCommence(repo, l, dossier))
    .map((l) => ({ lot: l, manques: manquesSpec(repo, l) })).filter((x) => x.manques.length);
  if (raison === undefined) {
    if (!sans.length) return;
    const noms = sans.map((x) => x.lot).join(', '), s = sans.length > 1 ? 's' : '';
    throw new Error(`⚠ lot${s} ${noms} visible${s} sans spec prête (L1327), rien n'est lancé :\n${[...new Set(sans.flatMap((x) => x.manques))].map((m) => `  - ${m}`).join('\n')}\n`
      + '  ou lancer quand même, la raison notée au plan : même commande avec --sans-spec "<raison>"');
  }
  if (!sans.length) { out(`--sans-spec sans objet : ${lots.length ? `le lot ${lots.join(', ')} n'a pas besoin de cette exception (spec prête, lot non visible ou déjà commencé)` : 'run sans --lot'}`); return; }
  avantNote();
  for (const x of sans) noter(repo, x.lot, raison.trim().replace(/\s+/g, ' '), { out, sansIntegration });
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
