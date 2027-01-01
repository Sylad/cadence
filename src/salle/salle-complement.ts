// L1298 (D-134) : le complément facultatif de la salle, ce que ses journaux ne disent pas (places prises, température, questions en attente…).
// Une commande déclarée (`salle.complement.commande`) l'imprime en JSON ; elle est lue hors du fil du serveur, une lecture à la fois, comme le
// compteur du jour (salle-jour.ts). Un échec garde la dernière valeur, avec son heure et la raison : ni page vide, ni serveur arrêté.
import { spawn } from 'node:child_process';
import { isObject } from '../config/yaml-keys.js';
import { isCalendarDay } from '../dates.js';
import type { DonneesComplement, VueSalle } from './salle-types.js';

const RELU_MS = 30_000;
/** L1347 : en échec, une valeur reste 4 relectures ; sans échec (une lecture qui n'en finit pas), 30 s de plus. Au-delà elle est absente. */
const PERIME_EN_ECHEC_MS = 120_000, PERIME_MS = 150_000;
const DELAI_MS = 20_000;
const SORTIE_MAX = 1024 * 1024;

const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-][\d:]+)?)?$/;
type Genre = 'nombre' | 'texte' | 'date ISO' | 'code, tests, relecture ou correction' | 'marche ou arrete';
const EST: Record<Genre, (v: unknown) => boolean> = {
  nombre: (v) => typeof v === 'number' && Number.isFinite(v),
  texte: (v) => typeof v === 'string',
  // `Date.parse` accepte un 29, 30 ou 31 qui n'existe pas et le reporte sur le mois suivant : le jour se vérifie au calendrier
  'date ISO': (v) => typeof v === 'string' && ISO.test(v) && isCalendarDay(v.slice(0, 10)) && !Number.isNaN(Date.parse(v)),
  'code, tests, relecture ou correction': (v) => ['code', 'tests', 'relecture', 'correction'].includes(v as string),
  'marche ou arrete': (v) => v === 'marche' || v === 'arrete',
};
const MACHINE = { prises: 'nombre', places: 'nombre', temperature: 'nombre', ecartee: 'texte' } as const;
const SUIVI = { titre: 'texte', lot: 'texte', etat: 'texte' } as const;
const QUESTION = { texte: 'texte', depuis: 'date ISO' } as const;
const DE_FILE = { lot: 'texte', projet: 'texte', titre: 'texte' } as const;
const TRAVAIL = { nom: 'texte', detail: 'texte', machine: 'texte', debut: 'date ISO', colonne: 'code, tests, relecture ou correction', places: 'nombre' } as const;
const MOTEUR = { etat: 'marche ou arrete', depuis: 'date ISO', raison: 'texte' } as const;

/**
 * Le JSON imprimé par la commande : les champs connus du bon type (`donnees`), et le chemin de ceux du mauvais type (`ecartes`). Un champ inconnu est
 * ignoré, null vaut absent. Lève quand la sortie n'est pas un objet JSON.
 */
export function lireComplement(sortie: string): { donnees: DonneesComplement; ecartes: string[] } {
  let v: unknown;
  try { v = JSON.parse(sortie); } catch (x) { throw new Error(`sortie qui n’est pas du JSON (${(x as Error).message.split('\n')[0]})`, { cause: x }); }
  if (!isObject(v)) throw new Error('sortie qui n’est pas un objet JSON');
  const ecartes: string[] = [];
  const table = (x: unknown, ou: string, champs: Record<string, Genre>): Record<string, unknown> | null => {
    if (!isObject(x)) { ecartes.push(`${ou} : table attendue`); return null; }
    return Object.fromEntries(Object.entries(champs).flatMap(([cle, genre]) => {
      if (x[cle] == null) return [];
      if (EST[genre](x[cle])) return [[cle, x[cle]]];
      ecartes.push(`${ou}.${cle} : ${genre} attend${genre === 'date ISO' ? 'ue' : 'u'}`);
      return [];
    }));
  };
  const liste = (x: unknown, ou: string, champs: Record<string, Genre>) => {
    if (!Array.isArray(x)) { ecartes.push(`${ou} : liste attendue`); return undefined; }
    return x.flatMap((y, i) => table(y, `${ou}[${i}]`, champs) ?? []);
  };
  const machines = (x: unknown) => {
    if (!isObject(x)) { ecartes.push('machines : table attendue'); return undefined; }
    return Object.fromEntries(Object.entries(x).flatMap(([nom, m]) => {
      const lue = m == null ? null : table(m, `machines.${nom}`, MACHINE);
      return lue ? [[nom, lue]] : [];
    }));
  };
  const reste = (x: unknown) => {
    if (EST.nombre(x)) return x;
    ecartes.push('reste : nombre attendu');
    return undefined;
  };
  const file = (x: unknown) => {
    const total = table(x, 'file', { n: 'nombre' });
    const lots = total && isObject(x) && x.lots != null ? liste(x.lots, 'file.lots', DE_FILE) : undefined;
    return total ? { ...total, ...(lots ? { lots } : {}) } : undefined;
  };
  const lus = { machines: v.machines == null ? undefined : machines(v.machines), suivre: v.suivre == null ? undefined : liste(v.suivre, 'suivre', SUIVI),
    reste: v.reste == null ? undefined : reste(v.reste), questions: v.questions == null ? undefined : liste(v.questions, 'questions', QUESTION),
    file: v.file == null ? undefined : file(v.file), travaux: v.travaux == null ? undefined : liste(v.travaux, 'travaux', TRAVAIL),
    moteur: v.moteur == null ? undefined : table(v.moteur, 'moteur', MOTEUR) ?? undefined };
  return { donnees: Object.fromEntries(Object.entries(lus).filter(([, x]) => x !== undefined)) as DonneesComplement, ecartes };
}

/**
 * Les arguments de `sh` qui lancent `commande` avec sa propre limite, une seconde après celle de la salle : une salle tuée net (SIGKILL, terminal
 * fermé) n'arrête plus rien, la commande et ses fils s'arrêtent alors seuls. À lancer dans son propre groupe : c'est lui qui est tué.
 */
export const bornee = (commande: string, delaiMs: number): string[] =>
  ['-c', '(sleep "$2"; kill -9 0) </dev/null >/dev/null 2>&1 & exec sh -c "$1"', 'sh', commande, String(Math.ceil(delaiMs / 1000) + 1)];

/**
 * La sortie de `commande` (lancée par `sh -c`), ou une erreur qui dit pourquoi elle n'en a pas. Elle a son propre groupe de processus : au délai, à
 * l'arrêt de la salle (`signal`) ou passé 1 Mo de sortie, ses fils sont arrêtés avec elle ; un fils laissé derrière elle aussi.
 */
export function lireComplementParCommande(commande: string, env: NodeJS.ProcessEnv, signal: AbortSignal, delaiMs = DELAI_MS): Promise<string> {
  return new Promise((ok, ko) => {
    if (signal.aborted) { ko(new Error('arrêtée')); return; }
    const fils = spawn('sh', bornee(commande, delaiMs), { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const sortie: Buffer[] = [];
    let erreur = '', recu = 0, fini = false;
    const finir = (echec: string | null) => {
      if (fini) return;
      fini = true;
      clearTimeout(minuteur);
      signal.removeEventListener('abort', arreter);
      if (fils.pid !== undefined) {
        try { process.kill(-fils.pid, 'SIGKILL'); } catch { /* le groupe est déjà vide */ }
      }
      fils.stdout.destroy(); fils.stderr.destroy();
      if (echec === null) ok(Buffer.concat(sortie).toString('utf8')); else ko(new Error(echec));
    };
    const arreter = () => finir('arrêtée');
    const minuteur = setTimeout(() => finir(`pas de réponse en ${String(delaiMs / 1000).replace('.', ',')} s`), delaiMs);
    signal.addEventListener('abort', arreter);
    fils.stdout.on('data', (b: Buffer) => { sortie.push(b); recu += b.length; if (recu > SORTIE_MAX) finir('plus de 1 Mo de sortie'); });
    fils.stderr.on('data', (b: Buffer) => { erreur = (erreur + b.toString('utf8')).slice(-4096); });
    const sorti = (code: number | null, par: NodeJS.Signals | null) => {
      const raison = erreur.trim().split('\n').at(-1);
      finir(code === 0 ? null : `${code === null ? `arrêtée par ${par}` : `code ${code}`}${raison ? ` : ${raison}` : ''}`);
    };
    fils.once('error', (x) => finir(x.message));
    fils.once('close', sorti);
    // un fils laissé en arrière-plan garde les tubes ouverts : « close » ne viendrait qu'à sa fin
    fils.once('exit', (code, par) => { setTimeout(() => sorti(code, par), 500).unref(); });
  });
}

type EntreesComplement = {
  commande?: string | undefined; lire?: ((commande: string, signal: AbortSignal) => Promise<string>) | undefined; env: NodeJS.ProcessEnv;
  maintenant: () => Date; recomposer: () => void; estFerme: () => boolean;
};

/**
 * Le complément sans l'heure d'une lecture réussie, qui change sans rien dire de neuf. La raison d'un échec reste mot pour mot : deux raisons
 * différentes sont deux états (« code 1 » et « code 2 », « runner-1 » et « runner-2 »), aucune n'est rapprochée d'une autre par un motif.
 */
export const complementSansHeure = (c: VueSalle['complement']): VueSalle['complement'] => (c && !c.echec ? { ...c, lu: '' } : c);

/** Le complément à l'instant `t` : trop vieux, ses valeurs ne sont plus montrées comme actuelles ; son heure et sa raison d'échec restent. */
function aLInstant(c: NonNullable<VueSalle['complement']>, t: Date): NonNullable<VueSalle['complement']> {
  return c.lu && t.getTime() - Date.parse(c.lu) > (c.echec ? PERIME_EN_ECHEC_MS : PERIME_MS) ? { ...c, donnees: null } : c;
}

/** Le complément de la vue, relu au plus toutes les 30 s ; sans commande, rien n'est lu et la vue n'en a pas. */
export function suiviDuComplement(o: EntreesComplement) {
  const { commande } = o, lire = o.lire ?? ((c: string, signal: AbortSignal) => lireComplementParCommande(c, o.env, signal));
  const arret = new AbortController();
  let complement: VueSalle['complement'], luMs = -Infinity, enVol: Promise<void> | null = null;
  const lireUneFois = async (c: string, t: Date): Promise<void> => {
    let neuf: VueSalle['complement'];
    try {
      const { donnees, ecartes } = lireComplement(await lire(c, arret.signal));
      neuf = { donnees, lu: t.toISOString(), ...(ecartes.length ? { ecartes } : {}) };
    } catch (x) {
      neuf = { ...(complement ?? { donnees: null, lu: '' }), echec: (x instanceof Error ? x.message : String(x)).split('\n')[0]! };
    }
    enVol = null;
    if (o.estFerme()) return;
    const change = JSON.stringify(complementSansHeure(neuf)) !== JSON.stringify(complementSansHeure(complement));
    complement = neuf;
    if (change) o.recomposer(); // sinon la recomposition suivante de la salle prend la nouvelle heure de lecture
  };
  const relire = (t: Date): Promise<void> | null => {
    if (!commande || o.estFerme()) return null;
    const ecart = t.getTime() - luMs;
    if (enVol || (ecart >= 0 && ecart < RELU_MS)) return enVol;
    luMs = t.getTime();
    enVol = lireUneFois(commande, t);
    return enVol;
  };
  if (commande) void relire(o.maintenant());
  return {
    /** La vue avec la dernière lecture finie, s'il y en a une ; demande une relecture si c'est l'heure. */
    avec: (v: VueSalle, t: Date): VueSalle => { void relire(t); return complement ? { ...v, complement: aLInstant(complement, t) } : v; },
    /** La lecture en cours, attendue ; aucune : tout de suite. */
    attendre: async (): Promise<void> => { await enVol; },
    arreter: () => arret.abort(),
  };
}
