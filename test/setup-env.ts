import { afterAll, vi } from 'vitest';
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

// Les dossiers créés par tempDir() ne survivent pas à leur fichier de test (L45).
afterAll(cleanupTempDirs);

// Le registre des vagues et les créneaux de sessions (L71) sont communs à tout l'utilisateur : jamais ceux de la
// vraie machine, où une vague peut tourner.
process.env.CADENCE_HOME = tempDir();

// L984 : la version en service se lit sous ~/.local/share/cadence ; une racine vide, ni la vraie copie ni le registre npm.
process.env.CADENCE_SERVICE_ROOT = tempDir();
