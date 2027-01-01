// L1003 : sous vitest 3 (L870 → L994, 02-12), un `npx vitest run` sur trois a fini sans jouer les 16 fichiers du projet « lourds » (557 fichiers
// joués sur 573 déclarés, aucune erreur, code de sortie dicté par les seuls autres fichiers) : une porte verte pouvait ne pas les avoir joués.
// Chaque fichier qui va au bout de ses tests s'inscrit au journal (test/setup-env.ts) ; la fin de run (test/global-setup.ts) compare le journal
// aux fichiers que la config déclare et rougit la suite s'il en manque un. Ici et non en reporter de vitest.config.ts : la config de vitest
// est gardée par le cliquet de qualité, un lot de code ne la change pas.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import type { TestProject } from 'vitest/node';

/** Le chemin du journal, posé par le globalSetup et hérité par les workers. */
export const JOURNAL_ENV = 'CADENCE_TEST_FICHIERS_JOUES';
/** Le nom du journal dans la racine temporaire de la suite (retiré avant le contrôle des restes). */
export const JOURNAL_NOM = '.cadence-tests-fichiers-joues';

/** Inscrit un fichier joué jusqu'au bout. Sans journal (une suite lancée hors du globalSetup), rien. */
export function noterFichierJoue(fichier: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  const journal = env[JOURNAL_ENV];
  if (!journal || !fichier) return;
  // une ligne par fichier, écrite d'un seul appel en mode ajout : les workers parallèles n'entremêlent pas leurs lignes
  appendFileSync(journal, `${fichier}\n`);
}

export function lireJournal(journal: string): string[] {
  return existsSync(journal) ? readFileSync(journal, 'utf8').split('\n').filter(Boolean) : [];
}

// Les options qui changent l'ensemble des fichiers joués, ou en arrêtent une partie (--bail) : la suite n'est plus complète.
const RESTREINT = /^(-t|--testNamePattern|--project|--changed|--related|--shard|--bail|--standalone|--watch|-w|--dir|--exclude)(=|$)/;

/**
 * Vrai si la ligne de commande de vitest (`process.argv` sans node ni le script) joue toute la suite : `vitest run` sans filtre de fichier ni
 * option qui restreint. La porte (`npx vitest run`, cadence.yaml) l'est ; le rejeu d'un rouge (`vitest run <fichier>`), `vitest related`,
 * `vitest list` et le mode watch ne le sont pas. Dans le doute (un argument non reconnu), « non » : le contrôle se tait plutôt que de rougir à tort.
 */
export function suiteComplete(args: readonly string[]): boolean {
  const [commande, ...reste] = args;
  if (commande !== 'run') return false;
  return reste.every((a) => a.startsWith('-') && !RESTREINT.test(a));
}

/**
 * La ligne de compte de la fin de run et les fichiers déclarés absents du journal (chemins relatifs à la racine, triés). Un fichier joué deux
 * fois (deux projets) compte une fois ; un fichier du journal que la config ne déclare pas (un vitest imbriqué d'un test) est ignoré.
 */
export function comparer(racine: string, declares: readonly string[], joues: readonly string[]): { ligne: string; manquants: string[] } {
  const rel = (f: string) => relative(racine, f).split('\\').join('/');
  const attendus = new Set(declares.map(rel));
  const vus = new Set(joues.map(rel).filter((f) => attendus.has(f)));
  const manquants = [...attendus].filter((f) => !vus.has(f)).sort();
  return { ligne: `[tests] ${vus.size} fichier(s) de test joué(s) sur ${attendus.size} déclaré(s) (L1003)`, manquants };
}

/**
 * À appeler au globalSetup : dit ensuite si vitest a annulé la suite sur des tests rouges (`bail`, L1375). La raison vient de vitest, un Ctrl-C en a
 * une autre.
 */
export function suivreBail(project: TestProject | undefined): () => boolean {
  let arretee = false;
  project?.vitest.onCancel((raison) => { if (raison === 'test-failure') arretee = true; });
  return () => arretee;
}

/**
 * Le message d'échec des dossiers temporaires restés en fin de run. Une suite que `bail` a arrêtée (L1375) n'a pas fini son ménage : elle dit qu'ils
 * sont retirés, sans accuser un test.
 */
export function messageRestes(restes: readonly string[], arreteeParBail: boolean, dire: (ligne: string) => void = console.log): string | null {
  if (!restes.length) return null;
  if (arreteeParBail) {
    dire(`[tests] ${restes.length} dossier(s)/fichier(s) temporaire(s) supprimé(s) sans être jugé(s) : la suite arrêtée n'a pas fini son ménage (L1375)`);
    return null;
  }
  return (
    `La suite laisse ${restes.length} dossier(s)/fichier(s) temporaire(s) (supprimés par cette vérification) :\n  ${restes.join('\n  ')}\n` +
    'Un test doit créer ses dossiers avec tempDir() (test/helpers.ts) et nettoyer ce que le produit crée ailleurs.'
  );
}

/** Le message d'échec de la fin de run quand des fichiers déclarés n'ont pas été joués jusqu'au bout. */
function messageManquants(ligne: string, manquants: readonly string[]): string {
  return (
    `${ligne} : ${manquants.length} non joué(s) jusqu'au bout, la suite n'est pas complète :\n  ${manquants.join('\n  ')}\n` +
    'Un fichier sans résultat ne compte pas comme vert (L1003 : vitest 3 sautait en silence le projet « lourds »).'
  );
}

/**
 * Le contrôle de fin de run : rien pour une suite restreinte ou sans projet (vitest d'avant la v3) ; pour une suite complète, la ligne de compte
 * (écrite par `dire`) quand tout est joué, sinon le message d'échec. Une suite que `bail` a arrêtée (L1375) est déjà rouge de ses tests : elle le dit,
 * sans accuser les fichiers qui n'ont pas eu leur tour. `joues` : le journal lu avant que la racine temporaire soit retirée.
 */
export async function controlerFichiersJoues(o: {
  racine: string;
  project: TestProject | undefined;
  complete: boolean;
  /** Lu de suivreBail. */
  arreteeParBail?: boolean;
  joues: readonly string[];
  dire?: (ligne: string) => void;
}): Promise<string | null> {
  if (!o.complete || !o.project) return null;
  // les fichiers déclarés : ceux que les projets de la config trouvent sur le disque, sans filtre
  const declares = (await o.project.vitest.globTestSpecifications()).map((s) => s.moduleId);
  const { ligne, manquants } = comparer(o.racine, declares, o.joues);
  if (o.arreteeParBail) {
    // « Unhandled Error » : le signe que la porte lit (hasUnnamedFailure, scripts/rouges-porte.mjs) pour ne pas compter verte, par le rejeu de ses seuls
    // rouges, une suite coupée (CI=true exportée jusqu'à elle).
    (o.dire ?? console.log)(
      `[tests] suite arrêtée tôt sur ses tests rouges (bail, L1375) : ${manquants.length} fichier(s) de test sur ${new Set(declares).size} n'ont pas eu leur tour, `
        + 'd\'autres ont pu être coupés en route ; à compter comme « Unhandled Error » : aucun rouge ne s\'excuse par un rejeu',
    );
    return null;
  }
  if (manquants.length) return messageManquants(ligne, manquants);
  (o.dire ?? console.log)(ligne);
  return null;
}
