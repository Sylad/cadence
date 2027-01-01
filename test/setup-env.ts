import { afterAll, afterEach, expect, vi } from 'vitest';
import { noterFichierJoue } from './fichiers-joues.js';
import { cleanupTempDirs, delaiSousCharge, tempDir } from './helpers.js';
import { retirerVariablesSession } from './variables-session.js';

// Les tests de cadence vérifient eux-mêmes les refus sous CADENCE_ORCHESTRATED (deliver, raf done, orchestrate) :
// lancés depuis une session de vague, ils ne doivent pas hériter de la variable de cette session.
// L715 : de même pour les autres variables qu'une session de cadence pose pour elle-même (liste dans variables-session.ts) ;
// jamais les réglages de la suite (CADENCE_PLAYWRIGHT, CADENCE_TEST_*).
retirerVariablesSession();

// L812 : les 30 s de testTimeout et hookTimeout (vitest.config.ts, L150) valent pour une machine libre ; sous charge, multipliés par charge ÷ cœurs
// (jusqu'à 4, lus au début de chaque fichier). Le 23-11, à 65-79 pour 32 cœurs, L563 R13 dépassait 30 s dans la porte, vert rejoué seul.
// Ici et non dans vitest.config.ts : la config de vitest est gardée par le cliquet de qualité (knip la lit), un lot ne la change pas.
vi.setConfig({ testTimeout: delaiSousCharge(30_000), hookTimeout: delaiSousCharge(30_000) });

// L1000 : le runner de vitest (3 comme 4) ne rend pas la main aux macrotâches entre deux tests synchrones ; la réponse à son appel « onTaskUpdate »
// (délai de 60 s, armé dans le worker) n'est lue qu'au premier retour à la boucle d'événements. Une suite de tests synchrones de plus de
// 60 s en tout (les vrais ESLint, knip et jscpd de qualite-l462 sous charge) le faisait expirer : « Timeout calling "onTaskUpdate" », erreur
// non gérée qui rougit la porte sans nommer de test. Rendre la main après chaque test borne l'attente à la durée d'un seul test.
afterEach(() => new Promise<void>((fini) => setImmediate(fini)));

// Les dossiers créés par tempDir() ne survivent pas à leur fichier de test (L45) ; ceux créés pendant un test, pas à leur test (L1273, helpers.ts).
// Garde : plus de PLAFOND_MENAGE_FIN_DE_FICHIER entrées laissées ici font échouer le fichier, en le nommant.
afterAll(cleanupTempDirs);

// L1003 : le fichier allé au bout de ses tests (verts ou rouges) s'inscrit au journal, que la fin de run compare aux fichiers déclarés (test/fichiers-joues.ts).
afterAll(() => noterFichierJoue(expect.getState().testPath));

// Le nom de la première branche est celui d'un git sans réglage (master), comme sur la CI : un `init.defaultBranch=main` du poste rendait vert ici un test
// rouge là-bas (test/docs-release.test.ts, publication 3.7.0 refusée le 01-01). Un test qui veut main le demande (`git init -b main`).
if (!process.env.GIT_CONFIG_COUNT) Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'master' });

// Le registre des vagues et les créneaux de sessions (L71) sont communs à tout l'utilisateur : jamais ceux de la
// vraie machine, où une vague peut tourner.
process.env.CADENCE_HOME = tempDir();

// L984 : la version en service se lit sous ~/.local/share/cadence ; une racine vide, ni la vraie copie ni le registre npm.
process.env.CADENCE_SERVICE_ROOT = tempDir();

// L1056 : sans plafond mémoire (run.memoryMax) dans la suite : ni scope systemd par commande de porte, ni ligne de repli sur une machine sans systemd ;
// les tests du plafond (plafond-memoire-l1056) le posent eux-mêmes.
process.env.CADENCE_MEMORY_MAX = 'false';

// L922/t10 : lead tour joue chaque semaine l'audit des dépendances des projets (npm audit, réseau) ; jamais dans la suite. Les tests des failles
// passent leur propre lanceur à tourSecuriteLines et retirent la variable.
process.env.CADENCE_SECURITE = 'off';

// L922/t11 : cadence run vérifie la connexion de Claude Code (claude auth status) avant d'ouvrir la session ; dans la suite, le faux claude des tests
// ne sait pas répondre à cette commande : la vérification joue `true` (connecté). Les tests de la connexion posent leur propre commande.
process.env.CADENCE_CONNEXION = 'true';

// L1301 : aucune porte jouée par un test ne dit rien de l'horloge de la machine (test/horloge-stable.mjs) : un saut pendant la suite ajoutait un avis à
// la sortie que le test compare. Les tests de L1127 reprennent la vraie veille par vi.unmock.
vi.mock('../scripts/horloge-machine.mjs', async (vrai) => {
  const module = await vrai<typeof import('../scripts/horloge-machine.mjs')>();
  return { ...module, suivreHorloge: (await import('./horloge-stable.mjs')).suivreStable(module.suivreHorloge) };
});
