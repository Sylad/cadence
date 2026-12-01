// L730 (D-22) : le banc complet, court avec juges puis chaque séquence, cadence-run contre A ; ses rouges lèvent les alertes de la garde.
// L975 (D-52) : il ne tourne plus le samedi ; seule la porte de publication le demande (verifier-publication, cadence release), une fois par version de v2.
import { join } from 'node:path';
import type { Io } from '../cli.js';
import { sequence } from '../sequence/cli.js';
import { chargerSequence } from '../sequence/sequence.js';
import { racineBanc, sequencesDe } from './banc.js';
import { bench, bruitDuSamedi, numerosARemesurer, REPO } from './cli.js';
import { construireV2, distPerime, effacerRefus, ENV_CONSTRUIT, nonCommite, noterRefus, relancerV2 } from './refus-complet.js';
import { PUBLIE } from './verdict.js';

export const USAGE_COMPLET = 'usage : cadence2 bench complet [--sequences id1,id2] [--juge modèle]';

export { sequencesDe } from './banc.js'; // L975 : la garde (cli.ts) les lit aussi

/** L804 : construire v2 quand son dist est périmé, puis se relancer sur le dist neuf. `repo` : le dépôt du code mesuré. Substituable dans les tests. */
export type Construction = {
  repo: string; perime: (repo: string) => string | null; nonCommite: (repo: string) => string | null; construire: (repo: string) => string | null;
  relancer: (repo: string, args: string[], env: NodeJS.ProcessEnv, noter: (cause: string) => void) => Promise<number>;
};
export const CONSTRUCTION: Construction = { repo: REPO, perime: distPerime, nonCommite, construire: construireV2, relancer: relancerV2 };

/** `verifier` (L943) : charge chaque séquence avant tout bras (chemins introuvables ou d'un autre utilisateur refusés) ; absent, rien n'est vérifié. */
type Deps = { bench: typeof bench; sequence: typeof sequence; bruit: typeof bruitDuSamedi; construction?: Construction; verifier?: (racine: string, id: string) => unknown };

/**
 * `cadence2 bench complet` : d'abord, s'il y en a, les bancs du court à remesurer (L738 : `bench bruit`, A contre A sans juge, sur chaque banc bruité ou
 * dont le bruit expire dans les 7 jours, le seul passage A contre A compté pour le seuil ; joué avant le court pour que son verdict lise un bruit frais, et hors du code de retour), puis le banc court (1, 3 et 7, avec juges, en série), puis chaque séquence (`--sequences`, défaut toutes celles de la racine),
 * deux répétitions, cadence-run contre A ; puis `statut`, dont les lignes ⚠ portent une alerte au journal. 0 si tout est vert, 2 si le court est refusé
 * (les séquences le seraient aussi), 1 sinon.
 * L985 (vécu du 01-12 : court rouge à 14 h 33, séquences jouées jusqu'à 17 h 28) : le banc s'arrête dès que son verdict ne peut plus être vert.
 * La garde (verdict.ts, gardeEnQuatreRegles) exige le dernier court vert et, pour chaque séquence, toutes les répétitions de son dernier run vertes :
 * un court rouge ou non mesurable, une répétition rouge, une séquence refusée rendent ce banc définitivement rouge. Les répétitions et séquences
 * restantes ne se jouent pas ; une ligne « SAUTÉ — » les nomme avec la cause ; `statut` tourne quand même (alerte au journal).
 * L804 : un v2/dist périmé est construit (`npm run build`), puis le banc se relance sur le dist neuf ; tout refus (code 2) ou toute erreur laisse sa cause
 * dans `complet-refus.txt`, que `bench statut` montre en ⚠ (hook de démarrage, tour du lead) jusqu'au prochain banc complet qui mesure.
 */
export async function complet(args: string[], io: Io, d: Deps = { bench, sequence, bruit: bruitDuSamedi, construction: CONSTRUCTION, verifier: chargerSequence }): Promise<number> {
  const racine = racineBanc(io.env), erreurs: string[] = [];
  const suivi: Io = { ...io, err: (l) => { erreurs.push(l); io.err(l); } };
  const refuser = (cause: string) => { noterRefus(racine, io.now(), cause); return 2; };
  try {
    const construit = await construireAvant({ sous: 'complet', args, io, suivi, racine, c: d.construction, refuser: () => refuser(erreurs.join(' ')) });
    if (construit !== null) return construit;
    const code = await mesurer(args, suivi, d, racine);
    return code === 2 ? refuser(erreurs.join(' ') || 'banc refusé (code 2), cause absente du journal') : code;
  } catch (e) {
    noterRefus(racine, io.now(), `erreur : ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

/**
 * L804 : un v2/dist périmé est construit, puis `cadence2 bench <sous>` se relance sur le dist neuf ; null quand le dist est à jour (mesurer tout
 * de suite), sinon le code à rendre. `suivi` garde les erreurs pour `refuser`. L975 : partagé par le banc complet et le banc ciblé du minuteur.
 */
export async function construireAvant({ sous, args, io, suivi, racine, c, refuser }: { sous: string; args: string[]; io: Io; suivi: Io; racine: string; c: Construction | undefined; refuser: () => number }): Promise<number | null> {
  const vieux = c?.perime(c.repo);
  if (!c || !vieux) return null;
  const sale = c.nonCommite(c.repo); // avant toute construction : jamais de travail en cours compilé dans le dist lié (revue L804 M1)
  if (sale) { suivi.err(`bench ${sous} refusé, v2 non construit : ${sale}`); return refuser(); }
  if (io.env[ENV_CONSTRUIT]) { // posée par la relance : pas de seconde construction
    suivi.err(`bench ${sous} refusé : ${vieux} (encore après la construction)`); return refuser();
  }
  io.out(`banc ${sous} : ${vieux.replace(/ : lancer .*$/, '')} ; construction de v2 (npm run build) avant de mesurer`);
  const echec = c.construire(c.repo);
  if (echec) { suivi.err(`bench ${sous} refusé : la construction de v2 (npm run build) a échoué : ${echec}`); return refuser(); }
  io.out(`banc ${sous} : v2 construit, relance sur le dist neuf`);
  return c.relancer(c.repo, ['bench', sous, ...args], { ...io.env, [ENV_CONSTRUIT]: '1' }, (cause) => { noterRefus(racine, io.now(), cause); });
}

/** L943 : une séquence que cette machine ne peut pas jouer est refusée avant le court, pas après deux heures de bras ; la cause, sinon null. */
function sequenceInvalide(ids: string[], d: Deps, racine: string): string | null {
  for (const id of ids) {
    try { d.verifier?.(racine, id); } catch (e) { return e instanceof Error ? e.message : String(e); }
  }
  return null;
}

async function mesurer(args: string[], io: Io, d: Deps, racine: string): Promise<number> {
  const choix = args.indexOf('--sequences') >= 0 ? args[args.indexOf('--sequences') + 1] : undefined;
  const juge = args.indexOf('--juge') >= 0 ? args[args.indexOf('--juge') + 1] : undefined;
  if ((args.includes('--sequences') && !choix) || (args.includes('--juge') && !juge)) { io.err(USAGE_COMPLET); return 2; }
  const ids = choix ? choix.split(',').filter(Boolean) : sequencesDe(racine);
  if (ids.length === 0) { io.err(`bench complet refusé : aucune séquence sous ${join(racine, 'sequences')}`); return 2; }
  const invalide = sequenceInvalide(ids, d, racine);
  if (invalide) { io.err(`bench complet refusé, aucun bras lancé : ${invalide}`); return 2; }
  const bras = ['--candidat', PUBLIE.candidat, '--reference', PUBLIE.reference, ...(juge ? ['--juge', juge] : [])];
  io.out(`banc complet : court, puis séquence(s) ${ids.join(', ')} (${PUBLIE.candidat} contre ${PUBLIE.reference})`);
  const bruit = numerosARemesurer(racine, io.now());
  if (bruit.length) await d.bruit(bruit, io); // correctif L738 : seul ce passage compte pour le bruit, pas `bench bruit` à la main
  const court = await d.bench(['court', ...bras], io);
  if (court === 2) return 2;
  effacerRefus(racine); // le banc mesure : l'ancien refus n'est plus d'actualité
  const rouge = await sequencesJusquAuRouge(court, ids, bras, io, d);
  await d.bench(['statut'], io);
  return rouge ? 1 : 0;
}

/**
 * L985 : chaque séquence, tant que le verdict du banc complet peut encore être vert (court vert, séquences précédentes vertes) ; au premier
 * rouge définitif, les séquences restantes ne se jouent pas et une ligne « SAUTÉ — » les nomme avec la cause. Vrai si le banc est rouge.
 */
async function sequencesJusquAuRouge(court: number, ids: string[], bras: string[], io: Io, d: Deps): Promise<boolean> {
  let cause = court === 0 ? null : `court ${court === 3 ? 'non mesurable' : 'rouge'}`, k = 0;
  for (; k < ids.length && !cause; k++) {
    const code = await d.sequence([ids[k], '--repetitions', '2', ...bras, '--arret-au-rouge'], io);
    if (code !== 0) cause = `séquence ${ids[k]} ${code === 2 ? 'refusée' : 'rouge'}`;
  }
  const reste = ids.slice(k), s = reste.length > 1 ? 's' : '';
  if (cause && reste.length) io.out(`SAUTÉ — banc complet arrêté, verdict définitivement rouge (${cause}) : séquence${s} non jouée${s} : ${reste.join(', ')}`);
  return cause !== null;
}
