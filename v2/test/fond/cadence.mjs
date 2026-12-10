// L709 : le point d'entrée de bin/cadence2.js, sur les sources (avec ts.mjs) : `--fond` relance ce même fichier, détaché.
import { run } from '../../src/cli.js';

// L1048 : CADENCE_TEST_MAINTENANT fige l'horloge de ce seul processus (l'id d'un run --fond lancé), pour qu'un test place deux lancements dans la même
// seconde quelle que soit la charge de la machine ; retirée de l'environnement, elle ne passe pas au run détaché, qui garde l'heure réelle.
const fige = process.env.CADENCE_TEST_MAINTENANT;
delete process.env.CADENCE_TEST_MAINTENANT;
process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(), env: process.env, now: () => (fige ? new Date(fige) : new Date()),
  out: (l) => console.log(l), err: (l) => console.error(l),
});
