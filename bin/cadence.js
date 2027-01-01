#!/usr/bin/env node
import { COMMANDES_RETIREES, initCadence, run } from '../dist/cli.js';

const [tool, ...args] = process.argv.slice(2);
const io = {
  cwd: process.cwd(),
  env: process.env,
  out: (l) => console.log(l),
  err: (l) => console.error(l),
  now: () => new Date(),
};

if (tool === 'run') {
  // cadence 2 (09-11) : une demande, une session Opus, porte, intégration — le bras gagnant du banc (v2/src/run).
  const v2 = await import('../v2/dist/cli.js');
  process.exitCode = await v2.run(['run', ...args], io);
} else if (tool === 'sondes') {
  // Sondes d'interaction (L778) : un script sans dépendance, hors de la table des commandes du plan (ses options lui sont propres).
  const sondes = await import('../scripts/sondes-interaction.mjs');
  process.exitCode = await sondes.main(args, io);
} else if (tool === 'analyse') {
  // Analyse statique par techno (L801) : un script sans dépendance, comme les sondes ; la porte de cadence run le joue aussi (clé analyse: de cadence.yaml).
  const analyse = await import('../scripts/analyse.mjs');
  process.exitCode = await analyse.main(args, io);
} else if (tool === 'ecriture') {
  // Écriture courte contrôlée (L803, D-31) : un script sans dépendance, comme l'analyse ; il signale les phrases longues, passives ou à point-virgule.
  const ecriture = await import('../scripts/ecriture.mjs');
  process.exitCode = await ecriture.main(args, io);
} else if (tool === 'vitesse') {
  // Mesure de vitesse en vrai Chrome joint par CDP (L1013) : un script sans dépendance, comme les sondes ; jamais de Chromium sans tête.
  const vitesse = await import('../scripts/vitesse.mjs');
  process.exitCode = await vitesse.main(args, io);
} else if (tool === 'salle') {
  // La salle des machines (L1126) : un serveur local et sa page, hors de la table des commandes du plan (ses options lui sont propres).
  const salle = await import('../dist/salle/salle-commande.js');
  process.exitCode = await salle.cmdSalle(args, io);
} else if (tool === 'init') {
  // Le socle des mécanismes génériques (L922) : raf init s'il manque un plan, puis gardes, règles et réglages ; « raf init » reste le plan seul.
  process.exitCode = await initCadence(args, io);
} else if (tool === 'raf') {
  process.exitCode = await run(args, io);
} else if (['news', 'session', 'deliver', 'verify', 'eval', 'skills', 'lead', 'suivant', 'projets', 'moteur', 'corrections', 'perf', 'cost', 'inspect', 'spec', 'ref', 'config', 'release', 'local', 'claude-hook', 'migrate', 'relecture', 'inquisition', 'docs'].includes(tool)) {
  process.exitCode = await run([tool, ...args], io);
} else if (tool === '--version' || tool === '-v') {
  // L972 : « cadence --version --canal » dit aussi le canal npm (stable, latest).
  process.exitCode = await run([tool, ...args], io);
} else if (!tool || ['help', '--help', '-h'].includes(tool)) {
  // Une seule aide : celle de src/cli.ts, la même que « raf --help » (L597).
  process.exitCode = await run(['help'], io);
} else if (COMMANDES_RETIREES[`cadence ${tool}`]) {
  // Un outil de cadence retiré en 3.1.0 (orchestrate) : la ligne qui nomme son remplaçant, code 2.
  io.err(COMMANDES_RETIREES[`cadence ${tool}`]);
  process.exitCode = 2;
} else {
  io.err(`cadence : outil inconnu : ${tool} (cadence --help)`);
  process.exitCode = 2;
}
