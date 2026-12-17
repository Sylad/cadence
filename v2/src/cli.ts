import { bench } from './bench/cli.js';
import { cible } from './bench/cible.js';
import { complet, USAGE_COMPLET } from './bench/complet.js';
import { sequence } from './sequence/cli.js';
import { AIDE_RUN, cmdRun } from './run/cli.js';
import type { Io } from './io.js';
import { avecBrief } from '../../scripts/echanges-ia.mjs'; // L1195 : --brief <fichier> devient la demande rendue, avant tout le reste (--fond compris)
type Commande = (args: string[], io: Io) => Promise<number>;

export const COMMANDES: Record<string, Commande> = {};
COMMANDES.run = (a, io) => { const b = avecBrief(a, io.cwd); if (!b.args) { io.err(b.erreur!); return Promise.resolve(2); } return cmdRun(b.args, io); };
COMMANDES.bench = (a, io) => (a[0] === 'sequence' ? sequence(a.slice(1), io) : a[0] === 'complet' ? complet(a.slice(1), io) : a[0] === 'cible' ? cible(a.slice(1), io) : bench(a, io)); // séquence, complet et cible vivent dans leur module

const AIDE = `cadence2 — noyau de cadence 2 (en construction)
  cadence2 bench court|hebdo|eclair|micro|mecanique|lancer|bruit|statut|verifier-publication|ajouter [--paralleles N] [--malgre-charge] [--jusquau-bout]   banc de mesure (docs/v2/banc.md) ; avec juges (court, hebdo, eclair, lancer), plus aucun banc lancé dès que la relecture aveugle est perdue, sauf --jusquau-bout (L1184)
  cadence2 bench comparer <a> <b>   l'environnement de deux rapports (Claude Code, modèles, réglages), puis leurs titres (docs/v2/banc.md)
  cadence2 bench bilan [--semaines N]   rouges du banc classés en régressions réelles, présumées ou bruit, bancs joués et heures de machine sur 4 semaines (docs/v2/banc.md, L912)
  ${USAGE_COMPLET.replace('usage : ', '')}   banc complet, avant une publication seulement (L975) : devis et plafond en $ (--budget, sinon 1,5 × le devis ; --devis : le devis seul, rien n'est lancé ni construit, L1184), bruit à remesurer (A contre A), court avec juges puis séquences, cadence-run contre A ; s'arrête au premier rouge définitif sauf --jusquau-bout (L900, docs/v2/banc.md)
  cadence2 bench cible [--depuis ref] [--liste]   banc ciblé (L975) : les séquences que touche le diff de v2/ depuis ref (défaut : la dernière publication), une répétition, cadence-run contre A
  cadence2 bench sequence <id> [--candidat c] [--reference r] [--repetitions N] [--paralleles N] [--juge modèle]   banc séquence ; --paralleles : répétitions en même temps, si le banc de bruit l'admet (docs/v2/banc.md, L902)
${AIDE_RUN}`;

export async function run(args: string[], io: Io): Promise<number> {
  const [nom, ...reste] = args;
  if (!nom || nom === 'help' || nom === '--help') { io.out(AIDE); return 0; }
  const c = COMMANDES[nom];
  if (!c) { io.err(`cadence2 : commande inconnue : ${nom}`); return 2; }
  return c(reste, io);
}
