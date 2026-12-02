// L927 : un run intégré libère son créneau et rien ne le reprenait (27-11 au pro : 3 créneaux sur 3 vides ~10 min ; 29-11 chez nous : 35 min sans run cadence).
// À la fin d'un run intégré, quand le dossier parent est celui d'un lead (son cadence.yaml) et que lead.chain n'y vaut pas off, le run écrit dans sa sortie
// (le journal d'un run --fond) le prochain lot à lancer, tel que `cadence suivant` le dit : même ordre (priority:), mêmes créneaux, mêmes dépôts tenus.
// Le run ne lance rien lui-même : un lancement automatique changerait la dépense (quota hebdo, plafond de créneaux) et partirait sans le brief du lead.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

/** Ce que `cadence suivant <parent> --json` a rendu : code 0 un lot, 1 rien ; autre chose est une erreur. */
export type Suivant = (parent: string) => { code: number | null; sortie: string };
interface Reponse { next: { project: string; lot: string; title: string; kind: string; dir: string; machine?: string } | null; reason?: string; slots?: { free: number; cap: number } }

export const CADENCE = fileURLToPath(new URL('../../../bin/cadence.js', import.meta.url));
/** Le vrai `cadence suivant`, borné à une minute (le tour lit les plans de tous les projets). */
export const suivantCadence: Suivant = (parent) => {
  const r = spawnSync(process.execPath, [CADENCE, 'suivant', parent, '--json'], { cwd: parent, encoding: 'utf8', timeout: 60_000 });
  return { code: r.status, sortie: r.status === 0 || r.status === 1 ? r.stdout : `${r.stderr || r.error?.message || ''}`.trim() };
};

/** `lead.chain` du cadence.yaml de `parent` (même lecture que src/lead.ts readLeadChain) ; null sans cadence.yaml : pas un dossier de lead. */
export function enchainement(parent: string): 'on' | 'off' | null {
  const f = join(parent, 'cadence.yaml');
  if (!existsSync(f)) return null;
  try {
    const c = (parse(readFileSync(f, 'utf8')) as { lead?: { chain?: unknown } } | null)?.lead?.chain;
    return c === 'off' || c === false ? 'off' : 'on';
  } catch { return 'on'; } // illisible : le tour le dit ; ici on donne quand même la ligne, rien n'est lancé
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** La ligne de fin d'un run intégré du dépôt `repo` (racine git), ou null : dossier parent sans cadence.yaml, ou lead.chain: off. */
export function ligneCreneau(repo: string, o: { suivant?: Suivant; maintenant?: Date } = {}): string | null {
  const parent = dirname(repo);
  if (enchainement(parent) !== 'on') return null;
  const tete = `créneau libre à ${hhmm(o.maintenant ?? new Date())} (lead.chain: on, L927)`;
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
  return `${tete} : prochain tirable ${n.project}:${n.lot} « ${n.title} »${ailleurs}${reprise}${n.machine ? ` · sur ${n.machine}` : ''} — à lancer par le lead : cadence run --fond --lot ${n.lot} "<brief>"`;
}
