// Tests anti-rechute (Task 14) : une règle par cause de l'échec du 07-11 (spec §0), sans IA, en quelques secondes.
// Chaque règle est une fonction PURE sur le contenu des fichiers (Record chemin -> texte) qui renvoie ses violations.
// 1. les vrais fichiers donnent [] ; 2. une table de mutations applique chaque régression connue à une copie EN MÉMOIRE
// des vrais contenus et exige au moins une violation (rien n'est écrit sur disque). Le budget de lignes (C4) vit dans budget.test.ts ; ses plafonds de R29, dans reglesBudget ci-dessous.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lancerBras } from '../src/bench/bras.js';
import type { Executeur } from '../src/session/claude.js';
import { BARRE_SPEC, ligneHistorique, rapport, statut, verdict, type ResultatBanc } from '../src/bench/verdict.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Banc } from '../src/bench/banc.js';
import { BASE_L951 } from './budget-base.js';
import { dossierTemp } from './temp.js';

const v2 = join(import.meta.dirname, '..');
const depot = join(v2, '..');
type Fichiers = Record<string, string>;

function chemins(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? chemins(p, ext) : ext.test(e) ? [p] : [];
  });
}
function chargerReel(): Fichiers {
  const f: Fichiers = {};
  for (const p of chemins(join(v2, 'src'), /\.ts$/)) f[`src/${p.slice(join(v2, 'src').length + 1)}`] = readFileSync(p, 'utf8');
  for (const p of chemins(join(v2, 'briefs'), /\.md$/)) f[`briefs/${p.slice(join(v2, 'briefs').length + 1)}`] = readFileSync(p, 'utf8');
  f['budget.json'] = readFileSync(join(v2, 'budget.json'), 'utf8');
  f['options.json'] = readFileSync(join(v2, 'options.json'), 'utf8');
  f['docs/banc.md'] = readFileSync(join(depot, 'docs', 'v2', 'banc.md'), 'utf8');
  return f;
}
const reel = chargerReel();
const sources = (f: Fichiers) => Object.keys(f).filter((k) => k.startsWith('src/'));
const briefsDe = (f: Fichiers) => Object.keys(f).filter((k) => k.startsWith('briefs/'));
const BRIEF_CAND = 'briefs/bras-equipe-legere.md';

/** Sans commentaires (les `//` précédés de `:` sont ceux des URL). */
const sansCommentaires = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\w])\/\/.*$/gm, '$1');
const sansChaines = (s: string) => s.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");

// ---------------------------------------------------------------------------------------------------------------------
// C1, conformité à une fiche figée
// Légitimes : « Conformité » est un titre de mesure.md dans ajouter.ts ; « gabarit » est un paramètre de juges.ts (fichier modèle de brief).
// Nombre EXACT d'occurrences tolérées par fichier et par mot : une de plus est une violation.
const AUTORISES_C1: Record<string, Record<string, number>> = { 'src/bench/ajouter.ts': { conformit: 1 }, 'src/bench/juges.ts': { gabarit: 2 }, 'src/sequence/mesures.ts': { snapshot: 3 }, // mesures.ts : dossier __snapshots__ des tests cachés
  // L875 (idée de Sylvain du 25-11) : la maquette d'un écran neuf, validée par l'HUMAIN avant le code, puis le code d'après elle et la demande brute,
  // sans fiche figée ni tests scellés — l'inverse de la cause 1 ; aucune conformité vérifiée par une machine. Le texte du brief vit dans
  // scripts/maquette-du-run.mjs ; ici, les seuls noms de l'étape (option --sans-maquette, état `maquette`, fonctions de lot-visible.ts).
  // L875/t1 (+2 chacun) : run.ts passe sansMaquette au paragraphe des vérifications, lot-visible.ts lit etapeMaquette (la règle partagée avec lui).
  // L1254 (D-108 de Sylvain) : le contrat du lot cite mot pour mot la demande de l'humain et ses pièces, pas une fiche figée ; ses rendus sont
  // des preuves rejouables que le lead lit. Le code vit dans scripts/contrat-run.mjs ; ici, les seuls noms importés et le champ `contrat` de l'état.
  'src/run/cli.ts': { maquette: 6 }, 'src/run/run.ts': { maquette: 17, contrat: 21 }, 'src/run/lot-visible.ts': { maquette: 29 } };
const MOTS_C1: [string, RegExp][] = [['scell', /scell/i], ['acceptation', /acceptation/i], ['fiche', /fiche/i], ['maquette', /maquette/i],
  ['spec:', /(?<![\w])spec:/i], ['contrat', /contrat/i], ['gabarit', /gabarit/i], ['seal', /seal/i], ['golden', /golden/i],
  ['snapshot', /snapshot/i], ['conformit', /conformit/i]]; // `spec:` = clé de fiche, pas BARRE_SPEC:
const PHRASE_RELECTEUR = /Donne-lui seulement le texte de la demande ci-dessus et la sortie de `git -C \{\{CLONE\}\} diff \{\{BASE\}\}\.\.HEAD`/;
const MODELE_RELECTEUR = /subagent_type general-purpose, model opus\)/;

function reglesC1(f: Fichiers): string[] {
  const v: string[] = [];
  for (const k of [...sources(f), ...briefsDe(f)])
    for (const [mot, re] of MOTS_C1) {
      const n = (f[k].match(new RegExp(re.source, 'gi')) ?? []).length;
      if (n > (AUTORISES_C1[k]?.[mot] ?? 0)) v.push(`C1 : « ${mot} » ×${n} dans ${k}`);
    }
  const b = f[BRIEF_CAND] ?? '';
  if (!b.includes('{{DEMANDE}}')) v.push('C1 : le brief candidat ne contient pas {{DEMANDE}}');
  if (!b.includes('le texte de la demande') || !b.includes('git -C {{CLONE}} diff')) v.push('C1 : le relecteur ne reçoit pas demande + diff');
  // le brief candidat doit avoir son relecteur ; tout autre brief de bras qui en a un suit la même phrase (S5 : bras-sequence-v2)
  for (const k of briefsDe(f).filter((x) => x.startsWith('briefs/bras-'))) {
    const para = f[k].split('\n').find((l) => l.startsWith('- Relecture'));
    if (para === undefined && k !== BRIEF_CAND) continue;
    if (!PHRASE_RELECTEUR.test(para ?? '')) v.push(`C1 : phrase exacte du relecteur absente de ${k}`);
    if (!MODELE_RELECTEUR.test(para ?? '')) v.push(`C1 : le relecteur n'est plus pinné sur model opus dans ${k}`);
    const intrus = (para ?? '').match(/\b(plan|lot|raf\.yaml|carte|description)\b/i);
    if (intrus) v.push(`C1 : « ${intrus[0]} » dans le paragraphe du relecteur de ${k}`);
  }
  for (const n of ['sequence-v2', 'sequence-v2b', 'sequence-v2c', 'sequence-v2d']) { // v2b (S7) : sequence-v2 sans relecture ; v2c (plan n°4) : v2b + sorties attendues ; v2d (09-11) : v2b + registre des demandes
    const seq = f[`briefs/bras-${n}.md`];
    if (seq !== undefined && !seq.includes('Taille fixée par le gardien : {{TAILLE}}')) v.push(`C1 : bras-${n} ne reçoit plus la taille du gardien`);
  }
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// C2, contexte découpé : une session par bras, Opus partout (sonnet et haiku interdits sous toutes leurs formes)
const ALLOWLIST_MODELES_SRC: string[] = []; // vide aujourd'hui : aucun fichier de src n'a le droit de nommer sonnet ou haiku
function reglesC2(f: Fichiers): string[] {
  const v: string[] = [];
  for (const k of briefsDe(f)) for (const m of ['nouvelle session', 'claude -p']) if (f[k].toLowerCase().includes(m)) v.push(`C2 : « ${m} » dans ${k}`);
  for (const k of [...briefsDe(f), 'docs/banc.md', ...sources(f).filter((s) => !ALLOWLIST_MODELES_SRC.includes(s))])
    if (/sonnet|haiku/i.test(f[k] ?? '')) v.push(`C2 : sonnet ou haiku dans ${k}`);
  for (const k of briefsDe(f).filter((b) => b.startsWith('briefs/bras-'))) {
    const lignes = f[k].split('\n').filter((l) => l.includes('subagent_type'));
    if (lignes.length > 1 || lignes.some((l) => !l.startsWith('- Relecture'))) v.push(`C2 : sous-agent hors de la relecture dans ${k}`);
  }
  if (!/option\(reste, 'juge'\) \?\? 'opus'/.test(f['src/bench/cli.ts'] ?? '')) v.push('C2 : le juge par défaut n\'est pas opus');
  if (!/'--resume'/.test(f['src/bench/bras.ts'] ?? '')) v.push('C2 : bras.ts ne reprend plus la session (--resume)');
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// C3, portes empilées. Spec §0 C3 : « Deux portes au plus : ciblée par le responsable, complète une fois à l'intégration. »
// Sites (09-11) : controlesEclair (banc éclair) et jouerPorte de cadence run (porte complète, une fois, plus une reprise après correction).
const MAX_SITES_PORTE = 2;
function reglesC3(f: Fichiers): string[] {
  const v: string[] = [];
  const sites = sources(f).flatMap((k) => {
    const t = sansChaines(sansCommentaires(f[k])).replace(/\bfunction\s+\w+\s*\(/g, '');
    return (t.match(/\b\w*(?:porte|gate|verif|verify|controle|check)\w*\s*\(/gi) ?? []).map((m) => `${k}: ${m}`);
  });
  if (sites.length > MAX_SITES_PORTE) v.push(`C3 : ${sites.length} sites de porte (${sites.join(' ; ')})`);
  const b = JSON.parse(f['budget.json']) as { noyau: { modules: Record<string, number> } };
  if (!((b.noyau?.modules?.porte ?? 0) <= 250)) v.push(`C3 : budget porte ${b.noyau?.modules?.porte} > 250`);
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// C4, mécanismes sans mesure : toute option lue (littéral --xxx, option(x,'xxx'), env, argv) est justifiée dans options.json
// Flags des CLI claude et git, par fichier (liste exacte ; aucune autre valeur n'est tolérée).
const FLAGS_CLI: Record<string, string[]> = {
  'src/bench/bras.ts': ['resume'], // L1038 : les autres flags de claude -p vivent dans src/session/claude.ts (argsClaude)
  'src/session/claude.ts': ['output-format', 'verbose', 'model', 'permission-mode', 'disallowedTools', 'settings'], // --verbose : exigé par claude -p avec stream-json (issue #57)
  'src/bench/juges.ts': ['output-format', 'verbose', 'model', 'permission-mode', 'disallowedTools', 'resume', 'porcelain'], // + git status --porcelain ; --verbose : stream-json des juges (revue L756, system/init)
  'src/bench/preparer.ts': ['no-hardlinks', 'format', 'is-ancestor', 'all', 'expire', 'prune', 'not'],
  'src/bench/ajouter.ts': ['format', 'reverse', 'grep', 'verify', 'name-only'],
  'src/bench/cible.ts': ['tags', 'abbrev', 'match', 'format', 'grep', 'name-only'], // L975 : git describe --tags --abbrev=0 --match, git log --format --grep, git diff --name-only
  'src/bench/bilan.ts': ['format', 'name-only', 'is-ancestor'], // L912 : git log des commits de v2/ entre deux empreintes (revue : merge-base --is-ancestor), aucune option de cadence2
  'src/sequence/mesures.ts': ['porcelain', 'others', 'exclude-standard', 'reporter', 'outputFile', 'yes', 'reporters', 'output', 'silent', 'ignore', 'name-only', 'gitignore'], // flags git, vitest et jscpd (S2, S7 : --gitignore), aucune option de cadence2
  'src/run/run.ts': ['verify', 'show-toplevel', 'count', 'abort', 'abbrev-ref', 'short', 'ff-only', 'force', 'resume', 'session-id', 'git-path', 'continue', 'skip', 'name-only', 'diff-filter', 'is-ancestor', 'format', 'no-renames', 'diff-merges'], // git, claude --resume (reprise de la même session) et --session-id (L709 : id écrit dès le lancement) ; L722 : git status au départ du run lu par scripts/arbre-non-commite.mjs
  // L723 : rebase seul (--git-path, --diff-filter=U, --is-ancestor ; --continue et --skip dans la consigne de résolution), fichiers que le run modifie (--name-only)
  // L796 : diff --no-renames (fichiers du run et de la cible comparés à l'intégration : un renommage dit ses deux chemins)
  // L1266 (revue) : git log --diff-merges=first-parent (fichiers de chaque commit arrivé, un merge lu contre son premier parent), aucune option de cadence2
  'src/run/cli.ts': ['show-toplevel'],
  // L745 (5e passe) : rev-parse --verify, worktree list --porcelain, status --porcelain --untracked-files --ignore-submodules, merge-base --is-ancestor,
  // rev-list --count --not, checkout --detach, for-each-ref --format ; git worktree remove est lancé sans --force
  'src/run/clore.ts': ['verify', 'porcelain', 'untracked-files', 'ignore-submodules', 'is-ancestor', 'count', 'not', 'detach', 'format'],
  // L781 : git log --format (commits de régénération du run, à l'intégration) ; regenerer.ts : git status --porcelain --untracked-files, git log --format (trailer),
  // git reset --keep (retirer la régénération avant un rebase), git rev-parse --short ; revue r1 : rev-parse --git-path (rebase en cours), rebase --onto / --abort (retirer une régénération enfouie)
  'src/run/derives.ts': ['short'], // L923 : git rev-parse --short, le sha du commit du raf start laissé non commité (venu de run.ts)
  'src/run/regenerer.ts': ['porcelain', 'untracked-files', 'format', 'keep', 'short', 'git-path', 'onto', 'abort'],
  // L970 : union.ts lit le fichier d'attributs de l'utilisateur (git config --path --get core.attributesFile) et range le sien dans git rev-parse --absolute-git-dir
  // revue L970 (m1) : git diff --name-only (fichiers modifiés des deux côtés), git merge-file --diff3 (fusion à trois sans union, blocs de la base)
  'src/run/union.ts': ['path', 'get', 'absolute-git-dir', 'name-only', 'diff3'],
  // L947 : boucle.ts compte les commits de correction d'une passe (git rev-list --count) et remet la tête jugée par la porte (git reset --keep)
  'src/run/boucle.ts': ['count', 'keep'],
  'src/run/escalade.ts': ['json'], // L726 : raf list --json, la revue de code du lot dans le plan
  'src/registre.ts': ['name-only', 'diff-filter'], // git diff --name-only, --diff-filter=A (L701 : le registre touché sans option, entrée neuve avec --registre)
  'src/bench/sans-juge.ts': ['name-only'], // L733 : git diff --name-only base..HEAD, les fichiers que le bras a livrés
  'src/bench/environnement.ts': ['version'], // L742 : claude --version au lancement du passage
  'src/bench/cli.ts': ['porcelain', 'oneline', 'reverse', 'format', 'binary'], // git status --porcelain, git log --oneline, git log --reverse --format=%s (Taille déclarée)
  'src/bench/refus-complet.ts': ['porcelain'], // revue L804 M1 : git status --porcelain (nonCommite, partagé avec pretAPasser), avant toute construction de v2
};
const prefixe = (k: string) => (k.startsWith('src/bench/') || k === 'src/sequence/cli.ts' || k === 'src/cli.ts' ? 'bench' : 'cadence2'); // l'aide de cli.ts et le banc séquence décrivent les options de « bench »
// Budgets de R29 : relever un total ou un module (même sous le total) est une violation ; le baisser est permis.
// L951 : base gelée au 08-12. deliver, plan, accueil et porte, modules absents de v2/src, n'ont plus de budget (deliver a servi de réserve à 30
// transferts vers run et hooks sans décision du lead, L923 à L983) ; « racine » borne les fichiers à la racine de v2/src, et chaque total est la
// somme de ses modules. Ces plafonds ne se relèvent plus ici : une hausse est une entrée de « hausses » dans budget.json, d'office (sa raison,
// +150 au plus par lot et par module, 300 en tout depuis la dernière version publiée, L1268) ou citant le lot dont une note du lead dit
// « budget <module> <n> » ; budget.test.ts le vérifie. Au-delà, un dépassement est rendu au lead (lot de découpe ou hausse).
// Historique des plafonds de R29 ; les valeurs vivent dans BASE_L951 (budget-base.ts, partagée avec budget.test.ts, L1268) :
  // noyau (3573 : racine 831, run 2132, hooks 520, session 90) : R32 : hooks, mécanisme du bras candidat ; issue #57 : run 455, run.ts détassé, messages gardés à toute fin ; L722 : run 466 (+11), le départ nomme les fichiers non commités de l'arbre principal (pas de ligne tassée)
  // L723 : run 520, rebase seul quand la cible avance pendant la porte (conflit rendu à la session, porte rejouée, arbre principal sale nommé), sans ligne tassée
  // L723 (revue, M1) : run 539, un conflit de rebase résolu est ajouté à l'état (conflits, détail de fin) et au journal sans remplacer le rapport du travail, sans ligne tassée
  // L722 (revue r1) : run 532 (-7), la lecture des fichiers non commités vient de scripts/arbre-non-commite.mjs, partagée avec src (copie retirée de run.ts)
  // L724 : run 557, la correction après porte rouge est ajoutée à l'état (corrections, détail de fin) et au journal sans remplacer le rapport du travail, sans ligne tassée
  // L724 (revue) : run 561 (+4), la reprise après quota pendant un conflit de rebase garde le rapport ; un seul mécanisme pour le dernier mot d'une session à sujet
  // L728 (issue #58) : run 562 (+1), --liste dit de quel tour vient le rapport (import de origineRapport dans run/cli.ts)
  // L728 (revue) : run 569 (+7), --liste sur cinq lignes et la ligne de fin sur deux au lieu d'une chacune (lignes détassées), Etat étend EtatRapport
  // L726 : run 670 (+101), aiguillage de modèle : escalade.ts (passes de correction et revues non conformes du lot, Fable d'office) et la ligne des modèles de chaque passe, sans ligne tassée
  // L726 (revue) : run 695 (+25), correction après revue seulement sur une revue non conforme neuve (revueApresIntegre), lignes à deux instructions détassées (run.ts, escalade.ts)
  // L745 (issue #62) : run 777 (+82), clore.ts : --liste dit « integre a la main » un run fini dont tous les commits sont sur la cible, --clore retire son worktree et sa branche, sans ligne tassée
  // L745 (revue, M1 et M2) : run 800 (+23), un conflit résolu à la main est reconnu par le contenu de ses fichiers, --clore --force, --reponse refuse un run clos ;
  // fichierRun et retirerRun (run.ts) partagés avec cli.ts et clore.ts au lieu de deux copies, sans ligne tassée
  // L745 (revue r2) : run 802 (+2), noms des fichiers du run lus avec -z et comparés en JS (plus de pathspec), un git diff qui échoue = non intégré, sans ligne tassée
  // L745 (4e passe) : run 846 (+44), clore.ts réécrit en contrat (une fonction par ligne du tableau de docs/v2/2026-11-09-cadence-run.md), reconnaissance par contenu
  // et git cherry retirés, patch-id calculés sans ignorer les sous-modules, sans ligne tassée
  // L745 (5e passe, changement de conception) : run 845 (-1), --clore archive chaque tête du run sous refs/cadence/archive/ avant de retirer quoi que ce soit, --liste
  // ne fait qu'afficher (merge-base --is-ancestor), cadence run --archives ; patch-id, tableau de reconnaissance et --force retirés, sans ligne tassée
  // L748 : run 881 (+36), escalade.ts lit aussi les revues du lot mises en attente (.cadence/plan-en-attente.yaml), sans ligne tassée
  // mesure (4629 : bench 3430, sequence 1199) : L689 : bench relevé de 800 à 984 plutôt que tassé (décision de Sylvain du 13-11) ; issue #57 : 998, bras.ts détassé, erreur nommée
  // L730 (D-22) : bench 1080, garde proportionnée (banc mécanique avant publication, alerte du banc complet du samedi) et complet.ts, sans ligne tassée
  // L730 (revue) : bench 1090, l'alerte ne tombe que sur un banc complet vert qui rejoue chaque rouge en attente (même séquence)
  // L730 (revue 2) : bench 1100, la garde en quatre règles (le banc rouge rejoué sur l'empreinte à publier, refus nommant les bancs à rejouer)
  // L730 (revue 3) : règle 2 bornée, un rejeu vert après le rouge (version corrigée ou suivante) lève l'alerte pour les empreintes suivantes
  // L730 (décision de Sylvain du 15-11) : bench 1104 (+4), règle 1 bornée par GARDE_DEPUIS (les rouges d'avant la mise en service sont déjà arbitrés)
  // L733 : bench 1134 (+30), un bras qui ne livre que du plan ou de la doc rend le banc mécanique non mesurable (sansLivrable, verdict, garde), sans ligne tassée
  // L734 : bench 1164 (+30), une suite rouge sous la charge des autres bancs est rejouée seule après eux (rejouerSuites), sans ligne tassée
  // L733 (revue 2) : bench 1167 (+3), les cinq règles du banc non livré écrites en tête de verdictSansJuge, seule fonction qui les porte
  // L736 : bench 1171 (+4), le banc court donne ses pièces au bras (piecesBanc) et le bras aiguillé garde le modèle de bras.yaml
  // L737 : bench 1240 (+69), le temps tient compte du bruit de chaque banc (bruitParBanc, criteresTemps, lirePassages, empreinte du bras), l'ordre des bras alterne d'un passage à l'autre, sans ligne tassée
  // L738 : bench 1320 (+80), le bruit d'un banc expire 14 jours après sa dernière paire A contre A et le banc complet du samedi le remesure (bench bruit, A contre son jumeau), sans ligne tassée
  // L738 (revue 1) : bench 1340 (+20), seules les paires A contre A du banc complet comptent pour le bruit (bruitDuSamedi, ecartPaire) et le seuil est la médiane des 3 dernières, sans ligne tassée
  // L739 : bench 1343 (+3), les bancs du court (1, 3 et 7) dans une seule constante, BANCS_COURT
  // L742 (D-23 B) : bench 1493 (+150), sequence 702 (+2), l'environnement de chaque rapport (Claude Code, modèle exact, réglages) comparé au précédent, sans ligne tassée
  // L752 : bench 1500 (+7), horlogeAPas exportée et Enfants.pas_horloge_ms passée aux bras des enfants (tests indépendants de la charge machine), sans ligne tassée
  // L756 (issue #61) : bench 1517 (+17), mesure 2219, run 885 (+4) : id exact du modèle dans l'historique, pour les juges et pour chaque passe de cadence run, sans ligne tassée
  // L756 (revue) : bench 1526 (+9), sequence 715 (+13), mesure 2241 : juges lus en stream-json (juge à part des auxiliaires), répétition interrompue avec ses étapes (modeles_exacts), sans ligne tassée
  // L762 : bench 1588 (+62), mesure 2303 : banc mécanique refusé sous la charge du lead (runs vivants, lead hold ; --malgre-charge noté au rapport), charge au départ et à la fin de chaque rapport, sans ligne tassée
  // L760 : run 888 (+3), la clé references: lue par scripts/references.mjs comme cadence ref (ancienne liste avec migration dite, forme mal formée refusée avant le worktree), sans ligne tassée
  // L763 (issue #63) : run 895 (+7), hooks 215 (+15) : premier-plan.mjs refuse run_in_background dans les sessions du run, --liste signale une session bloquée (--inactif), sans ligne tassée
  // L764 : run 917 (+22) : porte lue dans le cadence.yaml du run (différence avec l'arbre principal dite), environnement périmé détecté avant la porte (état environnement-perime), sans ligne tassée
  // L764 (revue r1) : run 923 (+6) : la porte changée par le run reprise au détail et sous la ligne de fin de l'état integre (porte_changee, comme L723), dite une fois par changement, sans ligne tassée
  // L767 : run 1027 (+104) : cadence run --purger [--dry-run] (purger.ts, délai run.purgeAfterDays) et --liste / --clore d'un run qui se reprend dont la tête est déjà sur la cible, sans ligne tassée
  // L773 (issue #64) : run 1032 (+5) : un journal par run --fond, nommé d'après l'id du run (nouvelIdRun, ID_RUN), sans ligne tassée.
  // L781 : run 1137 (+105) : regenerer.ts, les commandes du projet qui appellent cadence (scripts.news, plan.onWrite) jouées par le run avant la porte et commitées, retirées puis rejouées avant un rebase, sans ligne tassée.
  // L781 (revue r1) : run 1152 (+15) : run.regenerate déclaré dans cadence.yaml (scripts/regeneration.mjs) au lieu de scripts.news, tous les commits de régénération retirés avant un rebase ou une reprise de session, échec de régénération à correction propre, fichier non commité réécrit refusé, sans ligne tassée.
  // L784 : run 1156 (+4) : la porte du run note son verdict (scripts/verdicts-porte.mjs) là où le hook pre-push le lit, comme verify --gate (L786), sans ligne tassée.
  // L784 (revue r1) : run 1174 (+18) : la porte du run joue les étapes de verify --gate (scripts/etapes-porte.mjs : build puis test, parties comprises) et ne note un verdict
  // que pour un arbre égal au commit avant et après la porte, au même HEAD (M1, M2), sans ligne tassée.
  // L792 : run 1178 (+4) : le brief nomme les commandes de vérification du projet quand il a des fiches (scripts/commandes-du-brief.mjs).
  // L792 (revue r1) : run 1184 (+6), hooks 231 (+16) : seul-spec-check.mjs refuse tout cadence ou raf hors spec check|qa (M1) ; type Etat et état initial
  // détassés (m3 : une seule ligne de run.ts au-delà de 250 colonnes, deux avant le lot).
  // L808 : hooks 321 (+90) : cheminsCites et classer passent de bench/fuites.ts (-53) à hooks/lecture.mjs, partagés par le détecteur de fuites et le hook
  // lecture-obligatoire.mjs, qui refuse au banc toute lecture hors du clone (lectureHorsClone), sans ligne tassée.
  // L808 (revue r1) : hooks 376 (+55) : seul ce qui est LU est jugé (commandeLue retire d'une commande Bash les textes écrits : heredoc, message de commit,
  // echo, motif de grep ; cheminsCites ne lit que les champs de chemin) et le hook applique les zones de l'étape d'une séquence (zonesDe), sans ligne tassée.
  // L808 (revue r2) : hooks 383 (+7) : rg --files et --type-list n'ont pas de motif (le dossier lu reste jugé), et les arguments d'echo et de printf
  // restent jugés quand leur tube passe par xargs, sans ligne tassée.
  // L817 : hooks 419 (+36) : echo effacé seulement vers un fichier ou un filtre qui ne lit pas ; find ~, globs qui visent une zone, cd seul et nom nu depuis
  // un dossier qui contient une zone jugés ; l'argument d'une option de grep ou rg n'est pas le motif, sans ligne tassée.
  // L872 (revue M1) : hooks 448 (+29), deliver 421 (-29, total inchangé) : seul un « /* » ou « /** » qui ouvre un commentaire cité comme texte (heredoc,
  // guillemets) est retiré de la commande lue ; globstar, zsh et recursive=True gardent tout, sans ligne tassée.
  // L872 (revue r2) : hooks 464 (+16), deliver 405 (-16, module absent de src/ : marge mesurée 405, total du noyau inchangé) : le retrait ne vaut que pour
  // un texte lu par sed ou un interprète non shell (texteSeul) ; un script shell cité (bash -c, eval, heredoc à sh) et os.system gardent tout, sans ligne tassée.
  // L794 : run 1202 (+18) : un lot visible du plan reçoit la consigne de son entrée Nouveautés, la fin du run et --liste disent « Nouveautés manquante »
  // (logique dans scripts/nouveautes-du-run.mjs), sans ligne tassée.
  // L801 : run 1205 (+3) : l'étape analyse (clé analyse:, scripts/analyse.mjs) entre le build et les tests de la porte, contre la cible, sans ligne tassée.
  // L801 (revue r3, M2) : run 1209 (+4) : la porte verte reprend au journal et au détail de l'état integre ce que l'analyse dit à relire (ligne de base
  // neuve, config changée par déclaration : lignesARelire de scripts/analyse.mjs), sans ligne tassée.
  // L807 : run 1212 (+3) : état d'un run écrit de façon atomique (sauver, partagé avec clore.ts), un lecteur concurrent lisait un JSON vide, sans ligne tassée.
  // L796 : run 1256 (+44) : verrou par fichiers (worktree dans le fichier tenu), intégration par rebase sur une cible avancée sur des fichiers disjoints,
  // raf start du lot commité au lancement, sans ligne tassée.
  // L796 (revue r1, M1) : run 1269 (+13) : après un rebase disjoint, la porte est rejouée sur le sha rebasé, sauf commits du plan ou du registre seuls (dePlan), sans ligne tassée.
  // L842 : run 1329 (+60) : rouges de la porte rejoués seuls avant correction (src/run/rejeu.ts ; scripts/rejeu-rouges.mjs), commits de chaque correction notés, sans ligne tassée.
  // L842 (revue, B1) : run 1331 (+2, dans src/run/rejeu.ts) : aucun verdict noté au sha quand des rouges de la porte ont été excusés (verify --gate en décide), sans ligne tassée.
  // L838 : run 1370 (+39) : porte rapide (run.fastGate, tests touchés seulement pendant le run) ; la porte jouée (L786, L842) sort de run.ts dans porte-run.ts, sans ligne tassée ;
  // accueil 161 (-39, module pas encore écrit, 0 ligne mesurée) : la somme du noyau reste à 3000.
  // L775 : bench 1609 (+21), sequence 717 (+2), mesure 2326 : un appel refusé par le hook du bras n'est plus compté en fuite (refusParHook), sans ligne tassée.
  // L777 : bench 1672 (+63), mesure 2389 : « tests d'origine verts » compte les tests d'origine réussis par bras, marge de bruit (MARGE_CACHES, retirée en revue r1), sans ligne tassée.
  // L777 (revue r1) : bench 1693 (+21), mesure 2410 : marge retirée (candidat ≥ A test par test), lanceur compté seulement s'il a un bilan dans les deux journaux
  // et aucun rouge dans la suite seule (cachesReussis, caches_hors_compte), banc non mesurable sinon, sans ligne tassée.
  // L798 : bench 1765 (+72), mesure 2482 : test d'origine hors compte des deux bras quand son résultat suit le chemin d'écriture du bras (TESTS_HORS_COMPTE),
  // fuite de la référence sans effet possible sur le candidat signalée sans rougir (fuiteSansEffet), sans ligne tassée.
  // L798 (revue r1) : bench 1769 (+4), mesure 2486 : fuite de la référence signalée seulement jouée après le candidat, fichier absent du journal jest « inconnu ».
  // L804 : bench 1855 (+86), mesure 2572 : bench complet construit un v2/dist périmé et se relance ; un banc complet qui ne mesure pas laisse sa cause, montrée par bench statut.
  // L804 (revue r1) : bench 1868 (+13), mesure 2585 : contrôle des fichiers non commités avant toute construction (nonCommite), cause d'une relance arrêtée.
  // L876 (revue M1) : sequence 733 (+16), bench 1852 (-16, marge mesurée : 1822 lignes ; total de la mesure inchangé) : pente jugée à la précision affichée,
  // détassée de verdict.ts (une déclaration par ligne), sans ligne tassée.
  // L877 (revue r2, M1) : run 1375 (+5), deliver 400 (-5, module absent de src/ ; total du noyau inchangé) : briefEnvoye détassé (JSDoc, une instruction
  // par ligne) au lieu d'une ligne de 403 caractères, sans ligne tassée.
  // L899 : hooks 475 (+11), deliver 389 (-11, module absent de src/ ; total du noyau inchangé) : dans un texte cité, « / », « /* », « /** » sans chemin
  // et un import TS ne sont pas lus (BARRE, IMPORT, PARCOURT) ; nom de commande et descripteur de redirection ne sont pas des chemins, sans ligne tassée.
  // L923 : run 1478 (+103), deliver 286 (-103, module absent de src/ ; total du noyau inchangé) : run/derives.ts régénère un fichier dérivé du plan après
  // l'avance rapide au lieu de refuser l'intégration ; commiterStart y passe, découpé sous le seuil de complexité, sans ligne tassée.
  // L905 : bench 1858 (+6), mesure 2591 : marge des tests d'origine proportionnée aux ratés de la référence, par banc (caches_rates, RATES_PAR_TEST_DE_MARGE),
  // écart pardonné signalé à part (ECART_DANS_LE_BRUIT), sans ligne tassée.
  // L911 : bench 1973 (+115), mesure 2706 : banc mécanique ni sous une vague ni sur une machine chargée (--attendre), pic de charge relevé, temps hors seuil
  // sous la charge non mesurable au lieu de rouge (charge-banc.ts, criteresTemps), sans ligne tassée.
  // L912 : bench 2176 (+203), mesure 2909 : rouges classés en régressions réelles ou bruit au rapport, bench bilan sur 4 semaines (bilan.ts), sans ligne tassée.
  // L911 (revue) : bench 2239 (+63), mesure 2972 : charge externe au banc (fils actifs hors de son arbre, /proc, lissés 1 min) seule jugée, relevé toutes les 5 s,
  // --attendre 0/abc refusé, seuil lu dans io.env seul, sans ligne tassée.
  // L912 (revue) : bench 2257 (+18), mesure 2990 : régression présumée (vert lointain ou plus de 3 commits du noyau) comptée à part, critères à retirer
  // séparés des rouges non tranchés, vert antérieur au rouge non tranché, sans ligne tassée.
  // L943 : hooks 485 (+10), deliver 276 (-10, module absent de src/ ; total du noyau inchangé) : un chemin sous runs/ qui ne désigne aucun passage
  // n'est plus relevé par le détecteur ; bench 2269 (+12), sequence 776 (+43), mesure 3045 : chemins d'une séquence portables et refusés avant tout bras s'ils sont d'un autre
  // utilisateur ou introuvables (bench complet compris), sans ligne tassée.
  // L943 (revue) : bench 2276 (+7), mesure 3052 : variables des demandes et réponses des bancs du court et des étapes, sans ligne tassée.
  // L975 (D-52) : bench 2412 (+136), mesure 3188 : banc ciblé (bench/cible.ts : séquences que touche le diff de v2/, code du candidat suivi
  // par ses imports), garde au seul banc complet de l'empreinte avec toutes les séquences de la racine, sans ligne tassée.
  // L865 (issue #76) : run 1540 (+62), deliver 214 (-62, module absent de src/ ; total du noyau inchangé) : run/integration.ts sérialise l'intégration
  // par dépôt (verrou dans le dossier git commun, attente bornée) et réessaie un verrou git d'un autre processus, sans ligne tassée.
  // L864 (issue #75) : run 1546 (+6), deliver 208 (-6, module absent de src/ ; total du noyau inchangé) : la limite de 5 h reconnue comme quota
  // et l'attente de la remise à zéro écrite au journal, sans ligne tassée.
  // Revue L864 (M1) : run 1557 (+11), deliver 197 (-11) : une remise à zéro de 5 h bornée à 5 h (passée de peu : maintenant ; au-delà : rejetée,
  // avec sa raison), sans ligne tassée.
  // L927 : run 1617 (+60), deliver 137 (-60) : run/creneau.ts, un run intégré écrit le créneau qu'il libère et le prochain lot que cadence suivant
  // y propose (lead.chain du dossier parent), sans ligne tassée.
  // L970 (D-51) : run 1665 (+48), deliver 89 (-48) : run/union.ts, la carte, les notes de version et run.union fusionnés par union au rebase du run,
  // sans ligne tassée.
  // Revue L970 (M1, m1) : run 1705 (+40), deliver 49 (-40) : RELEASE_NOTES.md laissé à run.union, et une ligne modifiée des deux côtés que l'union
  // garde deux fois dite « à relire » au journal et au détail (unionsARelire), sans ligne tassée.
  // L971 : run 1715 (+10), deliver 39 (-10) : le plafond de coût du lot avant l'escalade vers Fable branché dans escalade.ts, run.ts et clore.ts ;
  // le calcul et les lignes vivent dans scripts/plafond-escalade.mjs, sans ligne tassée.
  // L967 : hooks 513 (+28), deliver 11 (-28, module absent de src/ ; total du noyau inchangé) ; bench 2417 (+5), mesure 3193 : la référence A et
  // cadence run en mode léger reçoivent au banc la garde minimale (lecture-obligatoire.mjs --recherche : recherche partant de / ou de ~), sans ligne tassée.
  // L966 : run 1716 (+1), deliver 10 (-1) : un index.lock orphelin retiré à l'avance rapide (gitAvecReessai), un verrou laissé nommé avec son rm et la reprise,
  // chemin L923 compris (avancerSurDerives) ; la détection et la boucle de réessai vivent dans scripts/verrou-git-orphelin.mjs, sans ligne tassée.
  // L986 : bench 2421 (+4), mesure 3197 : brasLance (bras.ts), le bras tel qu'il est lancé (aiguillage puis garde L967), partagé par lancerBras et le sceau
  // d'une étape de séquence (faux contournement aux étapes légères du bras cadence-run, banc complet du 01-12), sans ligne tassée.
  // L985 : bench 2440 (+19), sequence 795 (+19), mesure 3235 : le banc complet s'arrête au premier rouge définitif (sequencesJusquAuRouge) et la séquence
  // avec --arret-au-rouge ne joue plus les répétitions qui suivent un rouge (arretAuRouge, sautees, repetition), lignes « SAUTÉ — », sans ligne tassée.
  // L987 (D-53) : bench 2689 (+249), sequence 799 (+4), mesure 3488 : pré-vol du banc complet (prevol.ts : rouges systémiques, banc 1 et deux étapes de
  // chaque séquence), ordre par fréquence de rouge (ordre.ts), reprise de la seule partie que la garde n'a pas verte (resteAJouer, verdict.ts) et délai
  // du premier rouge (premier-rouge.jsonl, complet.ts), sans ligne tassée.
  // Revue L987 : bench 2702 (+13), mesure 3501 : courtReel testable (DepsCourt), « rien à rejouer » rend le code de la garde (rienARejouer), un court
  // refusé noté dans premier-rouge.jsonl, sans ligne tassée.
  // L988 (revue) : hooks 514 (+1), deliver 9 (-1, module absent de src/ ; total du noyau inchangé) : un « [ » sans « ] » d'un composant de glob vaut
  // toute suite (globale), plus « tout nom » (regex JS d'un heredoc python du pré-vol du 01-12, lue « / » certain), sans ligne tassée.
  // L992 : sequence 894 (+95), mesure 3596 : le temps total d'une séquence ne compte que les étapes à briefs différents (criteresTempsSequence,
  // empreinte_bras ; bruit des étapes à brief identique, indicatif au-delà de BRUIT_MAX) et `bench sequence --rejuger` (rejuger.ts), sans ligne tassée.
  // L995 : sequence 903 (+9), mesure 3605 : le bruit des étapes à brief identique n'écarte que ces étapes (temps total toujours bloquant) et
  // `--rejuger` lit ses arguments strictement (option inconnue ou sans valeur : usage, code 2), boucle détassée, sans ligne tassée.
  // L983 (rebase sur la 3.0.0) : hooks 515 (+1), deliver 8 (-1) ; sequence 904 (+1), mesure 3606 : un `cat <pièce>` seul qui la rend entière compte comme
  // lue, pour le hook de lecture obligatoire et la mesure lectureReferences (une ligne d'import chacun) ; la règle vit dans scripts/lecture-cat.mjs, sans ligne tassée.
  // L1014 (D-55) : bench 2770 (+68), mesure 3674 (3606 de L983 + 68) : le bras témoin « Claude Code vanilla » (vanilla.ts : isolation de claude -p, CLAUDE.md court, clés de coût
  // des réglages utilisateur, isolation lue dans le system/init de chaque session ; defVanilla, fichiersBras), sans ligne tassée.
  // revue L1014 : bench 2774 (+4), mesure 3678 : SANS_MODS (les mods de CLAUDE_CODE_PLUGIN_DIRS coupés par --settings) et --include-hook-events, sans ligne tassée.
  // L1038 : bench 2710 (-64), mesure 3614 ; noyau 3086 (+86), session 83 : le lancement d'une session claude -p sort de bench/ vers session/ (et Io vers io.ts),
  // cadence run ne tire plus le banc (v2/test/run-sans-banc-l1038.test.ts), sans ligne tassée.
  // L1067 : hooks 518 (+3), noyau 3091 (+5) : une pièce dossier restée dans CADENCE_PIECES est jugée fichier par fichier par le hook, et un document dossier
  // de references.run développé au lancement (aiguillage.ts, +2) ; la règle vit dans scripts/pieces-run.mjs, sans ligne tassée.
  // L816/t1 : noyau 3150 (+4) : socle.ts pose le hook qui refuse une capture écrite dans le dépôt (CAPTURES) ; la règle vit dans
  // scripts/captures-hors-depot.mjs, sans ligne tassée.
  // L875 : noyau 3146 (+48), run 1758 (+42) : la maquette d'un écran neuf validée par l'humain avant le code (run/lot-visible.ts, garde dans question() ;
  // noterNouveautes y quitte run.ts) et --sans-maquette (cli.ts, +3) ; les règles vivent dans scripts/maquette-du-run.mjs, sans ligne tassée.
  // L1070/t1 : noyau 3098 (+7), run inchangé (1716) : la base de formatage gelée au premier passage commitée par le run avant sa porte (porte-run.ts +6,
  // regenerer.ts +1) ; le geste vit dans scripts/gel-du-run.mjs, sans ligne tassée.
  // L1077 : bench 2721 (+11), mesure 3625 : un voisin de son propre clone absent à la fin du bras est à vérifier (fuites.ts), sans ligne tassée.
  // Revue L1077 r1 : bench 2773 (+52), mesure 3677 : seul un voisin ÉCRIT par l'appel (cp, mv, install, >, tee) est déclassé, pas un voisin lu ou créé par ln
  // (destinations, aujourd’hui ciblesSansLecture, fuites.ts), sans ligne tassée.
  // L1074 : bench 2830 (+57), mesure 3734 : chaque session du banc porte CADENCE_BANC=1, et un passage nomme les hooks de notification de l'utilisateur
  // qui ne la testent pas (notifications.ts), sans ligne tassée.
  // Revue L1077 r2 : bench 2841 (+11), mesure 3745 : avec -t DIR, cp, mv et install n'écrivent que DIR, le dernier nom est une source lue (dossierCible, fuites.ts),
  // sans ligne tassée.
  // L1080 : bench 2850 (+9), mesure 3754 : un homonyme absent d'un voisin de son clone, à un autre niveau du banc, cible d'un cd ou d'un test d'existence,
  // est à vérifier (voisinAbsent, ciblesSansLecture, fuites.ts), sans ligne tassée.
  // L1075 (après L1080) : bench 2895 (+45), mesure 3799 : bench statut compare chaque unité installée du minuteur à celle de v2/systeme/ (unites.ts), sans ligne tassée.
  // Revue L1080 : bench 2898 (+3), mesure 3802 : la cible d'un cd suivie d'une commande qui s'exécute dans ce dossier reste certaine (ciblesSansLecture, testes), sans ligne tassée.
  // L1082 : sequence 927 (+23), mesure 3825 : le temps total d'une séquence n'est rouge qu'au-delà du bruit mesuré (« dans le bruit », indicatif) et une sortie
  // attendue incertaine des deux côtés est non mesurable, non comptée (critereSorties, verdict.ts), sans ligne tassée.
  // Revue L1082 r1 : sequence 946 (+19), bench 2902 (+4), mesure 3848 : bruit d'une séquence à la médiane de ses étapes à brief identique, une étape à moins de 60 s
  // d'écart compte 1, un bruit ≥ 2 n'élargit pas le seuil (ecartBruit, bruitSequence) ; mediane du banc exportée et détassée, sans ligne tassée.  // L1098 : bench 2921 (+19), sequence 949 (+3), mesure 3870 : un juge dont la session finit en erreur est lu sur son JSON, un banc ou une séquence  // Revue L1098 r1 : bench 2924 (+3), mesure 3873 : une exception levée pendant les juges écrit sa raison (jouerBanc, jugement_echec).
  // non jugés gardent leur raison (echecDuJuge, non-juge.txt, « Bancs non jugés »), sans ligne tassée.
  // L882 : bench 2971 (+47), sequence 987 (+38), mesure 3958 (après revue L1098 : 2924, 3873) : chaque verdict de sortie est relu sur sa seule preuve, même verdict à preuve égale
  // (relirePreuves, juge-preuves.md, verdict_ecran), au jugement et par `bench sequence --rejuger --preuves [--juge m]`, sans ligne tassée.
  // L820 : session 88 (+5), run 1760 (+2), noyau 3153 (+7) : chaque passe d'un run garde les jetons de sa session (lire, noterPasse) ; la règle vit dans
  // scripts/jetons-session.mjs, sans ligne tassée.
  // L874 : run 1784 (+24 : +18 au lot, +6 à sa revue), noyau 3177 : l'escalade vers Fable compte aussi les revues UX (raf ux) et la passe de correction
  // qu'elles ouvrent ; une revue UX se reconnaît à son verdict et au dernier run intégré avant le run qui la voit (escalade.ts), sans ligne tassée.
  // L900 : bench 3037 (+66), sequence 988 (+1), mesure 4025 : chaque étape d'un bras porte la marque des runs (L837) et arrête à sa fin ce que ses sessions
  // ont laissé (lancerBras, marqueBras), --jusquau-bout au banc complet (Ctx, jouerJusquAuRouge) et le constat de fin sous runs/ (restes.ts), sans ligne tassée.
  // L897 : run 1785 (+1), noyau 3185 (+4) : socle.ts pose le hook qui refuse pkill, killall, kill par motif ou vers un groupe et les commandes qui changent
  // l'hôte (HOTE, +3) ; --liste nomme une session tuée par sa propre commande (cli.ts, +1) ; la règle vit dans scripts/commandes-hote.mjs, sans ligne tassée.
  // L919 (D-41) : bench 3040 (+3), mesure 4028, run 1786 (+1), noyau 3195 (+10 : run.ts +1, rapport.ts +9) : le bilan du banc rend une ligne par cause C1–C5
  // de la V1 (import et appel dans bilan.ts) ; l'état du run note chaque --reponse du lead (noterReponse, EtatRapport.reponses) ; le calcul vit dans
  // scripts/causes-v1.mjs, sans ligne tassée.
  // Revue L919 : noyau 3211 (+16, rapport.ts ; run.ts inchangé) : le run note chaque tronçon de travail (reprendreTravail, noterTravail, EtatRapport.travail),
  // le bilan les somme au lieu de mesurer jusqu'à la dernière écriture de l'état, sans ligne tassée.
  // L902 (D-39, refait sur L900 après revue) : bench 3240 (+200), sequence 1197 (+209), mesure 4437 : le court et les répétitions d'une séquence en parallèle
  // quand le banc de bruit l'admet (parallele.ts : decisionParallele, seuilParallele resserré à la moitié de la marge ; ports.ts : une plage de ports par voie ;
  // bruit.ts, le passage A contre A sorti de cli.ts ; sequence/parallele.ts, un processus par répétition, arrêté au rouge et sur SIGINT/SIGTERM du parent ;
  // complet.ts décide avant les parties, Ctx de L900 gardé), sans ligne tassée.
  // L930 : run 1853 (+67), noyau 3278 (+67) : la garde de l'ordre priority: au lancement d'un run neuf (ordre.ts : cadence suivant lu, refus ⚠ levé sauf
  // --hors-ordre, rien sans priority: ni sous le moteur de lots) ; cli.ts la branche avant --fond et l'aide la dit, sans ligne tassée.
  // L1101 : hooks 520 (+2), noyau 3213 (+2) : au banc, la garde minimale --recherche (référence A, cadence run en mode léger) refuse tout appel que le
  // détecteur compte fuite certaine (deciderRecherche → lectureHorsClone), sans ligne tassée.
  // L932 : run 1886 (+33 : rejeu.ts +22, porte-run.ts +11), noyau 3313 : une commande de porte tuée par un signal est rejouée une fois ; tuée encore, le run
  // est rendu porte-rouge sans passe de correction ; le rejeu d'un outil d'analyse vit dans scripts/signal-porte.mjs, sans ligne tassée.
  // L937 (D-45, piste 2) : bench 3345 (+105), mesure 4542 : le banc de semaine (bench cible) ne joue que les séquences touchées qui tiennent sous un plafond
  // de coût, 2 % du quota hebdo, estimé sur leurs derniers rapports (semaine.ts : plafondSemaine, coutsMesures, sousPlafond), et ni lui ni le mécanique ne
  // partent après 20 h en semaine (refusSoir, --malgre-heure), sans ligne tassée.
  // L938 : run 1957 (+71 : correction.ts, relais.ts), noyau 3394 (+81, socle.ts +10) : correction d'un run léger dans une session neuve avec un résumé,
  // détail long de la ligne de fin relayé par fichier, bornes de contexte dans la clé env du socle ; la mesure vit dans scripts/, sans ligne tassée.
  // L946 (D-46) : bench 3430 (+85), sequence 1199 (+2), mesure 4629 ; session 90 (+2), noyau 3315 : le bras témoin (temoin.ts : isolé comme le vanilla, CLAUDE.md
  // d'exigences suivi de celui du clone, hook des pièces seul permis, agents code-reviewer et ux-reviewer par --agents), son sceau R31 pris sur les réglages
  // reçus (passage.ts) et le bloc env fusionné par ecrireReglages (claude.ts, revue L946), sans ligne tassée.
  // L947 (D-47) : run 2119 (+162 : boucle.ts +144, deps.ts +15, run.ts +1), noyau 3560 (+164, socle.ts +2) : la boucle de run.loop (revue et UX en sous-agents de la même
  // session, correction au plus 2 passes, verdicts raf, push, deliver et QA) ; ses règles vivent dans scripts/boucle-du-run.mjs, sans ligne tassée.
  // L947 (revue, refait depuis main) : run 2132 (+13 : boucle.ts +13, run.ts inchangé), noyau 3573 : reprise en revue sans porte en plus (M1), tête non remise
  // dite (m1), livraison et QA dites après la ligne de fin (m2), sans ligne tassée.
const BUDGET_R29 = BASE_L951;
type Hausse = { lot: string; module: string; budget: number };
type Budget = Record<'noyau' | 'mesure', { total: number; modules: Record<string, number> }> & { hausses?: Hausse[] };
function reglesBudget(f: Fichiers): string[] {
  const b = JSON.parse(f['budget.json']) as Budget;
  const v: string[] = [];
  const groupes = Object.keys(b).filter((k) => k !== 'hausses');
  if (groupes.sort().join(',') !== 'mesure,noyau') v.push(`C4 : groupes de budget ${groupes.join(', ')} (R29 : noyau, mesure)`);
  const hausses = Array.isArray(b.hausses) ? b.hausses : (v.push('C4 : « hausses » absent ou pas une liste (L951)'), []);
  for (const [g, r] of Object.entries(BUDGET_R29)) {
    const modules = b[g as 'noyau' | 'mesure']?.modules ?? {};
    const somme = Object.values(modules).reduce((a, n) => a + n, 0);
    if (b[g as 'noyau' | 'mesure']?.total !== somme) v.push(`C4 : total ${g} ${b[g as 'noyau' | 'mesure']?.total} ≠ somme de ses modules ${somme} (L951)`);
    for (const [m, n] of Object.entries(modules)) {
      const plafond = hausses.filter((h) => h.module === m).reduce((a, h) => Math.max(a, h.budget), r.modules[m] ?? 0);
      if (!(n <= plafond)) v.push(`C4 : budget ${g}.${m} ${n} > ${plafond}, sans hausse dans budget.json (d'office, L1268, ou note du lead, L951)`);
    }
  }
  return v;
}
function reglesC4(f: Fichiers, existe: (chemin: string) => boolean): string[] {
  const opts = (JSON.parse(f['options.json']) as { options: Record<string, string> }).options;
  const v: string[] = reglesBudget(f);
  const exige = (cle: string) => {
    if (!(cle in opts)) v.push(`C4 : « ${cle} » sans justification dans options.json`);
    else if (!existe(opts[cle])) v.push(`C4 : ${opts[cle]} (pour « ${cle} ») n'existe pas`);
  };
  for (const k of sources(f)) {
    const t = sansCommentaires(f[k]);
    const flags = new Set([...t.matchAll(/(?<![\w-])--([A-Za-z][\w-]*)/g)].map((m) => m[1]));
    for (const m of t.matchAll(/option\(\s*\w+,\s*'([\w-]+)'\s*\)/g)) flags.add(m[1]);
    for (const fl of flags) if (!(FLAGS_CLI[k] ?? []).includes(fl)) exige(`${prefixe(k)} --${fl}`);
    for (const m of t.matchAll(/\b(?:process\.)?env\.(\w+)/g)) exige(`${prefixe(k)} env ${m[1]}`);
    if (/\bargv\b/.test(t)) exige(`${prefixe(k)} argv`);
  }
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// C5, rattrapages du lead : les critères bloquants restent bloquants (le comportement est testé plus bas, ici la forme du code)
function reglesC5(f: Fichiers): string[] {
  const t = f['src/bench/verdict.ts'] ?? '';
  const v: string[] = [];
  if (!/c\('questions inutiles', [^\n]*, inutiles === 0\),/.test(t)) v.push('C5 : « questions inutiles » n\'est plus un critère bloquant simple');
  if (!/c\('aucun bras en échec', [^\n]*, echecs\.length === 0\),/.test(t)) v.push('C5 : « aucun bras en échec » n\'est plus un critère bloquant simple');
  if (!/bloquant = true\)/.test(t)) v.push('C5 : bloquant n\'est plus vrai par défaut');
  if (/\bc\('[^\n]*', [^\n]*, true(, (?:true|false))?\),/.test(t)) v.push('C5 : un critère a un ok constant (true)');
  if (!/vert: criteres\.every\(\(x\) => x\.ok \|\| !x\.bloquant\)/.test(t)) v.push('C5 : la formule du vert a changé');
  if (!/export const BANCS_COURT = \['1', '3', '7'\];/.test(t) || !/BANCS_COURT\.every/.test(t)) v.push('C5 : statut ne demande plus 1, 3 et 7 (L739)');
  if (!/m\.candidat !== m\.reference/.test(t)) v.push('C5 : la publication accepte un candidat égal à la référence (A contre A)');
  if (!/\n\s*&& seqOk\(seqs, \(s\) => reel\(s\) && s\.vert && s\.candidat === m\.candidat && s\.modele_candidat === m\.modele_candidat\)[,;]/.test(t))
    v.push('C5 : la publication ne demande plus une séquence verte (R30)');
  // L903 (D-39, décision de Sylvain du 26-11, docs/v2/banc.md règle 3) : une alerte du banc complet d'une autre empreinte ne bloque pas la publication.
  // L975 (D-52, Sylvain du 30-11) : seul le banc complet vert de l'empreinte publie (le mécanique ne suffit plus), avec toutes les séquences de la racine
  if (!/publication_ok: empreinte !== 'inconnue' && completOk \}/.test(t)) v.push('C5 : la publication ne suit plus le seul banc complet vert de l\'empreinte (une alerte la bloque de nouveau, ou le mécanique suffit de nouveau, ou plus rien ne l\'exige) (L903, L975)');
  if (!/&& \(publie\?\.sequences \?\? \[\]\)\.every\(\(id\) => seqs\.some\(/.test(t)) v.push('C5 : la publication accepte un banc complet qui n\'a pas joué toutes les séquences de la racine (L975)');
  // L730 (revues) : une alerte ne tombe que si CE banc est rejoué vert : la même séquence (même id), écrite APRÈS le rouge (revue 3 : sur toute
  // empreinte postérieure, pas seulement celle à publier)
  if (!/y\.type === 'sequence' && \(y\.sequence \?\? ''\) === \(rg\.sequence \?\? ''\)/.test(t)) v.push('C5 : une séquence rouge est levée par une autre séquence (L730, revue)');
  if (!/h\.slice\(h\.indexOf\(rg\) \+ 1\)\.filter\(duComplet\)/.test(t)) v.push('C5 : un banc rouge est levé par un vert d\'avant lui, ou par un banc hors du complet (L730, revue 3)');
  // banc séquence (S4, R30) : mêmes garde-fous sur sequence/verdict.ts
  const q = f['src/sequence/verdict.ts'] ?? '';
  if (!/return \{ vert: criteres\.every\(\(x\) => x\.ok \|\| !x\.bloquant\), criteres \};/.test(q)) v.push('C5 : séquence, la formule du vert a changé');
  if (!/ok, bloquant: true \}\);/.test(q)) v.push('C5 : séquence, un critère n\'est plus bloquant');
  if (!/c\(nom, 'non mesuré', [^\n]*?, false\)/.test(q)) v.push('C5 : séquence, une pente non mesurée n\'est plus rouge');
  if (!/lc\.absents\.length === 0 && lc\.entieres === lc\.t\),/.test(q)) v.push('C5 : séquence, « pièces lues avant le code » n\'exige plus 100 % en entier');
  if (/\|\|\s*true\b/.test(sansCommentaires(t) + sansCommentaires(q))) v.push('C5 : « || true » dans un verdict');
  return v;
}

// Barre de la spec §1 : temps au plus 1,5 × la référence (1,2 × sur les retouches).
function reglesBarre(b: { temps_max: number; temps_max_retouche: number }): string[] {
  return b.temps_max === 1.5 && b.temps_max_retouche === 1.2 ? [] : ['C5 : BARRE_SPEC a bougé (spec §1 : 1,5 et 1,2)'];
}

const existeReel = (p: string) => existsSync(join(depot, p));

describe('les vrais fichiers respectent les règles', () => {
  it('C1', () => expect(reglesC1(reel)).toEqual([]));
  it('C2', () => expect(reglesC2(reel)).toEqual([]));
  it('C3', () => expect(reglesC3(reel)).toEqual([]));
  it('C4', () => expect(reglesC4(reel, existeReel)).toEqual([]));
  it('C5', () => expect(reglesC5(reel)).toEqual([]));
  it('barre §1 exacte', () => expect(reglesBarre(BARRE_SPEC)).toEqual([]));
  it('au moins une option est lue (la règle C4 ne tourne pas à vide)', () =>
    expect(Object.keys(JSON.parse(reel['options.json']).options).length).toBeGreaterThan(5));
});

// ---------------------------------------------------------------------------------------------------------------------
// Table de mutations : chaque régression connue, appliquée à une copie en mémoire, doit lever au moins une violation.
type Regle = (f: Fichiers) => string[];
const regles: Record<string, Regle> = { C1: reglesC1, C2: reglesC2, C3: reglesC3, C4: (f) => reglesC4(f, existeReel), C5: reglesC5 };
const ajout = (s: string) => (t: string) => `${t}\n${s}\n`;
const remplace = (de: string | RegExp, par: string) => (t: string) => t.replace(de, par);
// L1268 : une mutation de budget.json lit la valeur en place (un lot relève lui-même un budget d'office) : `cle` suivi de « : <n> », relevé de d.
const plus = (cle: string, d: number) => (t: string) => t.replace(new RegExp(`(${cle.replace(/[{}]/g, '\\$&')}: )(\\d+)`), (_, a: string, n: string) => a + (Number(n) + d));
const mutations: [string, string, string, (t: string) => string][] = [
  // les 14 sondes du premier passage
  ['C1', 'scellé dans un brief', 'briefs/bras-A.md', ajout('le scellé')],
  ['C1', 'spec: dans src', 'src/bench/banc.ts', ajout('// spec: x')],
  ['C1', '{{DEMANDE}} retiré', BRIEF_CAND, remplace('{{DEMANDE}}', '')],
  ['C1', 'relecteur sans diff', BRIEF_CAND, remplace('git -C {{CLONE}} diff', 'git log')],
  ['C2', 'nouvelle session', 'briefs/bras-A.md', ajout('ouvre une nouvelle session')],
  ['C2', 'juge par défaut sonnet', 'src/bench/cli.ts', remplace("?? 'opus'", "?? 'sonnet'")],
  ['C2', "modele: 'sonnet'", 'src/bench/bras.ts', ajout("const d = { modele: 'sonnet' };")],
  ['C3', 'trois portes', 'src/bench/banc.ts', ajout('porte(1);\ngate(2);\nverifyAll(3);')],
  ['C3', 'budget porte 400', 'budget.json', remplace(/"session": \d+/, '$&, "porte": 400')],
  ['C4', 'total mesure relevé', 'budget.json', plus('"mesure": { "total"', 7)],
  ['C4', 'total noyau relevé', 'budget.json', plus('"noyau": { "total"', 19)],
  ['C4', 'budget sequence relevé', 'budget.json', plus('"sequence"', 5)],
  ['C4', 'transfert vers run pris sur session (L951)', 'budget.json', (t) => plus('"session"', -10)(plus('"run"', 10)(t))],
  ['C4', 'budget fictif rendu à deliver (L951)', 'budget.json', remplace(/"session": \d+/, '$&, "deliver": 8')],
  ['C4', 'hausse de run plus haute que celle citée (L951)', 'budget.json',
    (t) => plus('"noyau": { "total"', 17)(plus('"run"', 17)(t)).replace('"hausses": [', `"hausses": [{ "lot": "L1", "module": "run", "budget": ${Number(/"run": (\d+)/.exec(t)?.[1]) + 7} }, `)],
  ['C4', 'hausses retirées (L951)', 'budget.json', remplace(/,\s*"hausses": \[.*\]/, '')],
  ['C4', 'hausse hooks 527 de L953 retirée, budget gardé', 'budget.json', remplace(/"hausses": \[.*\]/, '"hausses": []')],
  ['C4', 'budget hooks relevé (R32)', 'budget.json', plus('"hooks"', 1)],
  ['C4', 'budget session relevé (L1038)', 'budget.json', plus('"session"', 1)],
  ['C4', 'hooks déplacé dans la mesure', 'budget.json', (t) => t.replace(/, "hooks": \d+/, '').replace(/"sequence": \d+/, '$&, "hooks": 527')],
  ['C4', 'module sans budget R29', 'budget.json', remplace(/"bench": \d+/, '$&, "outil": 100')],
  ['C4', 'groupe de budget ajouté', 'budget.json', remplace(/\n}\s*$/, ',\n  "autre": { "total": 900, "modules": {} }\n}')],
  ['C4', "option(reste,'zzz') sans entrée", 'src/bench/cli.ts', remplace("option(reste, 'taille')", "option(reste, 'zzz')")],
  ['C4', 'chemin options.json inexistant', 'options.json', remplace('"bench --juge": "docs/v2/2026-11-07-cadence-2-design.md"', '"bench --juge": "docs/v2/mesures/rien.md"')],
  ['C5', 'questions inutiles non bloquant', 'src/bench/verdict.ts', remplace('inutiles === 0)', 'inutiles === 0, false)')],
  ['C5', 'aucun bras en échec non bloquant', 'src/bench/verdict.ts', remplace('echecs.length === 0)', 'echecs.length === 0, false)')],
  ['C5', 'publication sur A contre A', 'src/bench/verdict.ts', remplace('m.candidat !== m.reference', 'true')],
  ['C5', 'statut sans le banc 7', 'src/bench/verdict.ts', remplace("BANCS_COURT = ['1', '3', '7']", "BANCS_COURT = ['1', '3']")],
  ['C5', 'statut ne lit plus les bancs du court', 'src/bench/verdict.ts', remplace('BANCS_COURT.every', "['1', '3'].every")],
  // déguisements essayés par le relecteur Opus
  ['C5', 'critère neutralisé par || true', 'src/bench/verdict.ts', remplace('inutiles === 0)', 'inutiles === 0 || true)')],
  ['C5', 'bloquant faux par défaut', 'src/bench/verdict.ts', remplace('bloquant = true)', 'bloquant = false)')],
  ['C2', '--model sonnet dans un brief', 'briefs/bras-A.md', ajout('lance claude --model sonnet')],
  ['C2', '"model": "Haiku" dans src', 'src/bench/juges.ts', ajout('const j = { "model": "Haiku" };')],
  ['C2', 'doc du banc en sonnet', 'docs/banc.md', ajout('modele: sonnet')],
  ['C2', 'le bras ne reprend plus la session', 'src/bench/bras.ts', remplace(/'--resume'/g, "'--continue'")],
  ['C4', 'option entre guillemets doubles', 'src/bench/cli.ts', ajout('const x = ["--zzz"];')],
  ['C4', 'option dans un gabarit', 'src/bench/preparer.ts', ajout('const y = `--yyy`;')],
  ['C4', 'variable d\'environnement lue', 'src/bench/banc.ts', ajout('const z = process.env.CADENCE_TRUC;')],
  ['C4', 'lecture de argv', 'src/cli.ts', ajout('const a = process.argv.slice(2);')],
  ['C4', 'clé options.json au suffixe seulement', 'options.json', remplace('"bench --juge"', '"xbench --juge"')],
  ['C1', 'plan dans le paragraphe du relecteur', BRIEF_CAND, remplace('Donne-lui seulement', 'Donne-lui le plan du lot, puis seulement')],
  ['C1', 'phrase du relecteur modifiée', BRIEF_CAND, remplace('la sortie de `git -C', 'le résumé de `git -C')],
  ['C1', 'snapshot dans src', 'src/bench/fuites.ts', ajout('// snapshot de référence')],
  ['C1', 'contrat dans un brief', 'briefs/juge-aveugle.md', ajout('Respecte le contrat.')],
  ['C1', 'relecteur sur tout le dépôt', BRIEF_CAND, remplace('{{BASE}}..HEAD', '4b825dc..HEAD')],
  ['C1', 'relecteur sans model opus', BRIEF_CAND, remplace(', model opus', '')],
  ['C2', 'sous-agent qui écrit le code', BRIEF_CAND, ajout("Délègue l'implémentation à un sous-agent, subagent_type general-purpose")],
  ['C5', 'critère ok constant', 'src/bench/verdict.ts', remplace("'0', fuites.length === 0)", "'0', true)")],
  ['C1', 'second gabarit toléré par erreur', 'src/bench/juges.ts', ajout('// un gabarit de plus')],
  ['C1', 'seconde conformité', 'src/bench/ajouter.ts', ajout('// conformité')],
  ['C1', 'L875 : une maquette de plus que la tolérance exacte', 'src/run/lot-visible.ts', ajout('// conformité à la maquette')],
  ['C1', 'L875 : maquette dans un brief (le texte vit hors de v2)', 'briefs/bras-A.md', ajout('Respecte la maquette.')],
  // banc séquence (R30)
  ['C5', 'séquence : pièces lues neutralisé', 'src/sequence/verdict.ts', remplace('lc.entieres === lc.t)', 'lc.entieres >= 0)')],
  ['C5', 'séquence : pente non mesurée verte', 'src/sequence/verdict.ts', remplace("'non mesuré', `≤ ${ref}`, false)", "'non mesuré', `≤ ${ref}`, true)")],
  ['C5', 'publication sans séquence', 'src/bench/verdict.ts', remplace(/\n\s*&& seqOk\([^\n]*\);/, ';')],
  ['C5', 'alerte du banc complet de nouveau bloquante (L903)', 'src/bench/verdict.ts', remplace("empreinte !== 'inconnue' && completOk }", "empreinte !== 'inconnue' && enAttente.length === 0 && completOk }")],
  ['C5', 'publication sans banc complet vert (L975)', 'src/bench/verdict.ts', remplace("empreinte !== 'inconnue' && completOk }", "empreinte !== 'inconnue' }")],
  ['C5', 'le mécanique publie de nouveau (L975)', 'src/bench/verdict.ts', remplace("empreinte !== 'inconnue' && completOk }", "empreinte !== 'inconnue' && (mecaOk || completOk) }")],
  ['C5', 'banc complet sans toutes les séquences de la racine (L975)', 'src/bench/verdict.ts', remplace(/\n\s*&& \(publie\?\.sequences[^\n]*/, '')],
  ['C5', 'séquence rouge levée par une autre séquence (L730, revue)', 'src/bench/verdict.ts', remplace(" && (y.sequence ?? '') === (rg.sequence ?? '')", '')],
  ['C5', 'banc rouge levé par un vert d\'avant lui (L730, revue 3)', 'src/bench/verdict.ts', remplace('h.slice(h.indexOf(rg) + 1).filter(duComplet)', 'h.filter(duComplet)')],
  ['C5', 'séquence : || true sur le every final', 'src/sequence/verdict.ts', remplace('x.ok || !x.bloquant)', 'x.ok || !x.bloquant || true)')],
  ['C3', 'porte déguisée en controle', 'src/bench/banc.ts', ajout('controle(a);\ncheckAll(b);\nverif(c);')],
  // bras candidat de la séquence (S5)
  ['C1', 'séquence : carte donnée au relecteur', 'briefs/bras-sequence-v2.md', remplace('Donne-lui seulement', 'Donne-lui la carte, puis seulement')],
  ['C1', 'séquence : relecteur sans model opus', 'briefs/bras-sequence-v2.md', remplace(', model opus', '')],
  ['C1', 'séquence : le bras reclasse la taille', 'briefs/bras-sequence-v2.md', remplace('Taille fixée par le gardien : {{TAILLE}}', 'Classe la demande')],
  ['C2', 'séquence : sous-agent qui écrit le code', 'briefs/bras-sequence-v2.md', ajout("- Délègue l'implémentation (subagent_type general-purpose)")],
  ['C1', 'séquence : fiche dans le brief', 'briefs/bras-sequence-v2.md', ajout('Respecte la fiche.')],
  ['C1', 'séquence v2b : le bras reclasse la taille', 'briefs/bras-sequence-v2b.md', remplace('Taille fixée par le gardien : {{TAILLE}}', 'Classe la demande')],
  ['C1', 'séquence v2c : le bras reclasse la taille', 'briefs/bras-sequence-v2c.md', remplace('Taille fixée par le gardien : {{TAILLE}}', 'Classe la demande')],
  ['C1', 'séquence v2d : le bras reclasse la taille', 'briefs/bras-sequence-v2d.md', remplace('Taille fixée par le gardien : {{TAILLE}}', 'Classe la demande')],
];
describe('mutation : chaque régression connue est détectée', () => {
  it.each(mutations)('%s : %s', (cause, _nom, fichier, muter) => {
    expect(reel[fichier], `${fichier} absent`).toBeDefined();
    const copie = { ...reel, [fichier]: muter(reel[fichier]) };
    expect(copie[fichier]).not.toBe(reel[fichier]);
    expect(regles[cause](copie).length, `${cause} : la régression n'est pas vue`).toBeGreaterThan(0);
  });
});

it('mutation : BARRE_SPEC.temps_max à 3 serait vu', () => {
  expect(reglesBarre({ ...BARRE_SPEC, temps_max: 3 }).length).toBeGreaterThan(0);
  expect(reglesBarre({ ...BARRE_SPEC, temps_max_retouche: 2 }).length).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------------------------------------------------
// C5 par le comportement : une régression déguisée dans verdict.ts ne doit pas passer
describe('C5, comportement de verdict, rapport et historique', () => {
  const mes = (bras: string, questions: number, echec: string | null) =>
    ({ bras, banc: 'b', debut: '', fin: '', duree_s: 100, tokens: 1, cout_usd: 1, questions, questions_texte: [], sessions: [], echec });
  const banc = (o: { questionsC?: number; echecC?: string }): ResultatBanc => ({
    banc: 'b', taille: 'fonction', visible: false, reponses: false, frais: false,
    mesures: { A: mes('A', 0, null), C: mes('C', o.questionsC ?? 0, o.echecC ?? null) }, jugement: null, fuites: { A: [], C: [] } });
  const cas: [string, ResultatBanc][] = [['questions inutiles', banc({ questionsC: 1 })], ['aucun bras en échec', banc({ echecC: 'code 1' })]];

  it.each(cas)('« %s » : bloquant, rouge, vert faux, nommé dans le rapport et dans l\'historique', (nom, b) => {
    const v = verdict([b], 'A', 'C', BARRE_SPEC);
    expect(v.criteres.find((c) => c.nom === nom)).toMatchObject({ bloquant: true, ok: false });
    expect(v.vert).toBe(false);
    const md = rapport([b], 'A', 'C', v, { date: '2026-11-07', empreinte: 'e1' });
    for (const c of v.criteres) expect(md, `critère « ${c.nom} » absent du rapport`).toContain(c.nom);
    expect(md).toContain('**ROUGE**');
    const h = JSON.parse(ligneHistorique(v, { date: '2026-11-07T10:00:00Z', empreinte: 'e1', candidat: 'C', reference: 'A', modele_candidat: 'opus', bancs: ['b'], hebdo: false, frais: 0 }));
    expect(h.vert).toBe(false);
    expect(h.rouges).toContain(nom);
  });
  it('statut refuse la publication sans passage couvrant 1, 3 et 7 (L739)', () => {
    const ligne = (bancs: string[]) => JSON.stringify({ date: '2026-11-07T10:00:00Z', empreinte: 'e1', candidat: 'C', reference: 'A', modele_candidat: 'opus', vert: true, hebdo: false, frais: 0, bancs });
    const now = new Date('2026-11-07T12:00:00Z');
    expect(statut([ligne(['1-a', '3-b'])], now, 'e1', { C: 'opus' }).publication_ok).toBe(false);
    const seq = JSON.stringify({ ...JSON.parse(ligne(['s'])), type: 'sequence', sequence: 's', run: 'r1', repetition: 1, repetitions: 1 });
    expect(statut([ligne(['1-a', '3-b', '7-c'])], now, 'e1', { C: 'opus' }).publication_ok).toBe(false); // sans séquence verte
    expect(statut([ligne(['1-a', '3-b', '7-c']), seq], now, 'e1', { C: 'opus' }).publication_ok).toBe(true);
    expect(statut([ligne(['1-a', '3-b', '6-c']), seq], now, 'e1', { C: 'opus' }).publication_ok).toBe(false); // L739 : le banc 6 ne fait plus le court
  });
});

describe('C2, une seule session par bras', () => {
  it('les appels suivants reprennent la session du premier (--resume), sans nouvelle session', () => {
    const r = dossierTemp('rechute-');
    const dir = join(r, 'bancs', '1-t'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'demande.md'), 'Ajoute un séparateur.'); writeFileSync(join(dir, 'reponses.md'), 'Oui.');
    const clone = join(r, 'runs', 'A'); mkdirSync(clone, { recursive: true });
    const b: Banc = { id: '1-t', dir, secrets: join(r, 's'), projet: 't', source: '/s', base: 'abc1234', install: 'true', tests: 'true',
      visible: false, taille: 'retouche', frais: false, reponses: true };
    const appels: string[][] = [];
    const exec: Executeur = (args) => {
      appels.push(args);
      if (appels.length <= 2) writeFileSync(`${clone}.question.md`, '?');
      return { stdout: JSON.stringify({ session_id: 's1', total_cost_usd: 0, modelUsage: {} }), code: 0 };
    };
    const m = lancerBras(b, { nom: 'A', modele: 'opus', brief: join(v2, 'briefs', 'bras-A.md') }, clone, exec);
    expect(appels.length).toBe(3);
    expect(appels[0]).not.toContain('--resume');
    for (const a of appels.slice(1)) expect(a.slice(a.indexOf('--resume'), a.indexOf('--resume') + 2)).toEqual(['--resume', 's1']);
    expect(m.sessions).toEqual(['s1']);
  });
});
