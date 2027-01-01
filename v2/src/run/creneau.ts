// Un run intégré libère son créneau et rien ne le reprend : sans relance, tous les créneaux peuvent rester vides des dizaines de minutes.
// À la fin d'un run intégré, quand le dossier parent est celui d'un lead (son cadence.yaml) et que lead.chain n'y vaut pas off, le run écrit dans sa sortie
// (le journal d'un run --fond) le prochain lot à lancer, tel que `cadence suivant` le dit : même ordre (priority:), mêmes créneaux, mêmes dépôts tenus.
// Le run ne lance rien lui-même : un lancement automatique changerait la dépense (quota hebdo, plafond de créneaux) et partirait sans le brief du lead.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { enchainement, titreCourt } from '../../../scripts/creneau-run.mjs'; // lead.chain lu comme le tour, titre coupé (L958)

/** Ce que `cadence suivant <parent> --json` a rendu (`tous` : `cadence suivant --tous`) : code 0 un lot, 1 rien ; autre chose est une erreur. */
export type Suivant = (parent: string, tous?: boolean) => { code: number | null; sortie: string };
interface Reponse { next: { project: string; lot: string; title: string; kind: string; dir: string; machine?: string; reserve?: string[] } | null; reason?: string; slots?: { free: number; cap: number } }

export const CADENCE = fileURLToPath(new URL('../../../bin/cadence.js', import.meta.url));
/** Le vrai `cadence suivant`, borné à une minute (le tour lit les plans de tous les projets) ; les tests passent le binaire du paquet jetable et un délai. */
export const suivantCadence = (parent: string, bin = CADENCE, delaiMs = 60_000, tous = false): ReturnType<Suivant> => {
  const r = spawnSync(process.execPath, [bin, 'suivant', ...(tous ? ['--tous'] : []), parent, '--json'], { cwd: parent, encoding: 'utf8', timeout: delaiMs });
  return { code: r.status, sortie: r.status === 0 || r.status === 1 ? r.stdout : `${r.stderr || r.error?.message || ''}`.trim() };
};

/** L1121 : « à lancer sur dark ou mini seulement (moteur.affinite) », pour un lot que `cadence suivant` dit réservé à d'autres machines. */
export const reserveA = (machines: string[]): string => `à lancer sur ${machines.join(' ou ')} seulement (moteur.affinite)`;

/** Ce que le lead fait du lot : la commande qui le lance, ou (L1121) les machines où il se lance, sans commande à taper ici. */
const geste = (n: NonNullable<Reponse['next']>): string => (n.reserve
  ? ` — ${reserveA(n.reserve)}`
  : `${n.machine ? ` · sur ${n.machine}` : ''} — à lancer par le lead : cadence run --fond --lot ${n.lot} "<brief>"`);

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** La ligne de fin d'un run intégré du dépôt `repo`, ou null (parent sans cadence.yaml, lead.chain: off) ; un lead.chain refusé la dit sans cadence suivant. */
export function ligneCreneau(repo: string, o: { suivant?: Suivant; maintenant?: Date } = {}): string | null {
  const parent = dirname(repo), chain = enchainement(parent), heure = hhmm(o.maintenant ?? new Date());
  if (chain instanceof Object) return `créneau libre à ${heure} : lead.chain refusé (${chain.refus}) — le tour du lead le refuse aussi ; à corriger, puis : cadence suivant ${parent}`;
  if (chain !== 'on') return null;
  const tete = `créneau libre à ${heure} (lead.chain: on, L927)`;
  const r = (o.suivant ?? suivantCadence)(parent);
  let s: Reponse;
  try {
    if (r.code !== 0 && r.code !== 1) throw new Error(r.sortie || `code ${r.code}`);
    s = JSON.parse(r.sortie) as Reponse;
  } catch (x) {
    return `${tete} : prochain tirable illisible (${(x as Error).message.split('\n')[0]}) — à lire : cadence suivant ${parent}`;
  }
  if (!s.next) return `${tete} : rien à tirer (${s.reason ?? 'raison non dite'})`;
  const n = s.next, ailleurs = resolve(n.dir) === resolve(repo) ? '' : ` (dépôt ${n.dir})`;
  const reprise = n.kind === 'en cours' ? ', en cours sans run ni commit : à reprendre' : '';
  return `${tete} : prochain tirable ${n.project}:${n.lot} « ${titreCourt(n.title)} »${ailleurs}${reprise}${geste(n)}`;
}
