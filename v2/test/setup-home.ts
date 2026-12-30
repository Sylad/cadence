import { vi } from 'vitest';
import { retirerVariablesSession } from '../../test/variables-session.js';
import { dossierTemp } from './temp.js';

// L715 : une suite lancée depuis une session cadence run (ou une vague) hérite des variables de cette session (CADENCE_PIECES, CADENCE_CLONE…) ;
// la liste est celle de la suite racine. Les réglages de la suite (CADENCE_PLAYWRIGHT, CADENCE_TEST_*) restent.
retirerVariablesSession();

// L710 : un run s'inscrit dans le registre commun des créneaux (CADENCE_HOME) ; jamais celui de la vraie machine, où lead tour et les vagues le compteraient.
process.env.CADENCE_HOME = dossierTemp('cadence-home-');

// L1056 : sans plafond mémoire (run.memoryMax) dans la suite : ni scope systemd par commande de porte, ni ligne de repli sur une machine sans systemd ;
// les tests du plafond (plafond-memoire-l1056) le posent eux-mêmes.
process.env.CADENCE_MEMORY_MAX = 'false';

// L922/t11 : la vérification de la connexion de cadence run joue `true` dans la suite (le faux claude des tests ne connaît pas « auth status »).
process.env.CADENCE_CONNEXION = 'true';

// L1087 : le banc lit les réglages administrés de Claude Code (/etc/claude-code sous Linux) ; jamais ceux de la machine qui lance la suite.
process.env.CADENCE_BANC_REGLAGES_ADMINISTRES = dossierTemp('reglages-administres-');

// L1301 : aucune porte jouée par un test ne dit rien de l'horloge de la machine (test/horloge-stable.mjs) : un saut pendant la suite ajoutait un avis à
// la sortie que le test compare. Les tests de L1127 reprennent la vraie veille par vi.unmock.
vi.mock('../../scripts/horloge-machine.mjs', async (vrai) => {
  const module = await vrai<typeof import('../../scripts/horloge-machine.mjs')>();
  return { ...module, suivreHorloge: (await import('../../test/horloge-stable.mjs')).suivreStable(module.suivreHorloge) };
});
