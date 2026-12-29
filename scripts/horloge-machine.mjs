// L1127 : l'horloge de la machine surveillée pendant une porte. Vécu le 10-12 (plan, L1127) : sous WSL2, l'heure murale de Big-Blue sautait de +2,4 s
// toutes les ~30 s ; un test de minuterie était rouge sans défaut du code, et la porte ne disait rien de l'horloge.
// Une veille compare l'heure murale à l'horloge monotone (qui ne saute jamais) de la préparation de la porte à sa fin : une sonde jouée une fois avant
// les tests raterait un saut qui revient toutes les 30 s. Elle tourne dans un fil à part : la porte de cadence run bloque le sien (spawnSync).
// Elle nomme l'horloge et ne change aucun verdict : un saut ne prouve pas que le rouge vient de lui.
import { isMainThread, Worker, workerData } from 'node:worker_threads';

/** Un écart mur − monotone qui change d'autant (ms) entre deux mesures est un saut ; en dessous, un réglage ordinaire ou le bruit de la mesure. */
export const SAUT_MIN_MS = 200;
/** Entre deux mesures sur cette machine ; sur l'hôte d'une porte déportée (deux processus par mesure), plus rare. */
const PAS_MS = 100;
const PAS_HOTE_S = 0.5;
/** Une mesure dont les deux lectures monotones sont plus écartées (ms) a été préemptée : elle ne dit rien de l'horloge. */
const MESURE_MAX_MS = 20;
const MESURE_HOTE_MAX_MS = 100;
/** NTP règle l'heure murale sans saut à 500 ppm au plus : marge pour deux mesures éloignées (fil privé de processeur). */
const DERIVE = 0.001;
const SAUTS_MAX = 1000;
/** Attente (ms) d'une mesure demandée au fil, son démarrage compris. */
const REPONSE_MS = 2000;
// Cases partagées avec le fil : le nombre de sauts, la mesure demandée, la dernière mesure rendue, puis les sauts.
const [NOMBRE, DEMANDE, REPONSE, SAUTS] = [0, 1, 2, 3];

/** Une mesure (ms) : l'heure murale encadrée par deux lectures monotones ; null si la mesure a été préemptée. */
export function mesurer(mur, monotone) {
  const avant = monotone(), m = mur(), apres = monotone();
  return apres - avant > MESURE_MAX_MS ? null : { ecart: m - avant, a: avant };
}

/** Le saut (ms, signé) entre deux mesures, 0 s'il n'y en a pas. */
export function sautEntre(avant, apres) {
  const saut = Math.round(apres.ecart - avant.ecart);
  return Math.abs(saut) >= SAUT_MIN_MS + (apres.a - avant.a) * DERIVE ? saut : 0;
}

/** Le fil de la veille : une mesure tous les PAS_MS, ou dès que `sauts()` en demande une. */
function veiller({ cases, decalage }) {
  const monotone = () => Number(process.hrtime.bigint()) / 1e6;
  const mur = () => Date.now() + (decalage ? Atomics.load(decalage, 0) : 0);
  let derniere = null;
  for (;;) {
    const demande = Atomics.load(cases, DEMANDE), m = mesurer(mur, monotone);
    if (m) {
      const saut = derniere ? sautEntre(derniere, m) : 0, n = Atomics.load(cases, NOMBRE);
      if (saut && n < SAUTS_MAX) { Atomics.store(cases, SAUTS + n, saut); Atomics.store(cases, NOMBRE, n + 1); }
      derniere = m;
      Atomics.store(cases, REPONSE, demande);
      Atomics.notify(cases, REPONSE);
    }
    Atomics.wait(cases, DEMANDE, demande, PAS_MS);
  }
}
if (!isMainThread && workerData?.veilleHorloge) veiller(workerData.veilleHorloge);

/** Démarre la veille de cette machine. `sauts()` prend une mesure puis rend les sauts vus (ms) ; `inconnu()` : pourquoi l'horloge n'est pas surveillée,
 * null si elle l'est. `decalage` (tests) : un Int32Array partagé, en ms, ajouté à l'heure murale lue. */
export function veillerHorloge({ decalage } = {}) {
  const cases = new Int32Array(new SharedArrayBuffer(4 * (SAUTS + SAUTS_MAX)));
  let fil, raison = null;
  try {
    // execArgv vide : un module préchargé (l'horloge figée du golden master) ne remplace pas l'heure murale du fil
    fil = new Worker(new URL(import.meta.url), { workerData: { veilleHorloge: { cases, decalage } }, execArgv: [] });
    fil.on('error', (e) => { raison = e.message; });
    fil.unref();
  } catch (e) { raison = e.message; }
  return {
    sauts() {
      if (raison === null) {
        const n = Atomics.add(cases, DEMANDE, 1) + 1, fin = performance.now() + REPONSE_MS;
        Atomics.notify(cases, DEMANDE);
        for (let r = 0; (r = Atomics.load(cases, REPONSE)) < n && performance.now() < fin;) Atomics.wait(cases, REPONSE, r, fin - performance.now());
        if (Atomics.load(cases, REPONSE) === 0) raison = `le fil de surveillance n'a rien mesuré en ${REPONSE_MS / 1000} s`;
      }
      return [...cases.subarray(SAUTS, SAUTS + Atomics.load(cases, NOMBRE))];
    },
    inconnu: () => raison,
    arreter: () => { void fil?.terminate(); },
  };
}

/** La veille de l'hôte d'une porte déportée, en sh : /proc/uptime contre `date`, une ligne « saut <ms> » ou « inconnu <raison> » ; elle finit seule quand
 * le worktree `dossier` (expression sh) est retiré. */
export const scriptVeilleHote = (dossier) => `[ -r /proc/uptime ] || { echo "inconnu pas de /proc/uptime"; exit 0; }; p=; while [ -d ${dossier} ]; do `
  + 'read -r a b < /proc/uptime; u=${a%.*}${a#*.}0; w=$(date +%s%3N); read -r a b < /proc/uptime; v=${a%.*}${a#*.}0; '
  + 'case "$w" in ""|*[!0-9]*) echo "inconnu date sans millisecondes"; exit 0;; esac; '
  + `if [ $((v - u)) -le ${MESURE_HOTE_MAX_MS} ]; then d=$((w - u)); if [ -z "$p" ]; then echo veille; else s=$((d - p)); `
  + `if [ $s -ge ${SAUT_MIN_MS} ] || [ $s -le -${SAUT_MIN_MS} ]; then echo "saut $s"; fi; fi; p=$d; fi; sleep ${PAS_HOTE_S}; done`;

/** Ce que dit la sortie de `scriptVeilleHote` : les sauts, et pourquoi l'horloge de l'hôte n'est pas surveillée (rien d'écrit : aucune mesure). */
export function lireVeilleHote(sortie) {
  const lignes = sortie.split('\n').map((l) => l.trim());
  const sauts = lignes.flatMap((l) => (/^saut -?\d+$/.test(l) ? [Number(l.slice(5))] : []));
  const inconnu = lignes.find((l) => l.startsWith('inconnu '))?.slice(8);
  return { sauts, inconnu: inconnu ?? (lignes.includes('veille') ? null : 'aucune mesure reçue') };
}

const INSTABLE = 'horloge de la machine instable';
const enSecondes = (ms) => `${ms > 0 ? '+' : '−'}${(Math.abs(ms) / 1000).toFixed(1).replace('.', ',')} s`;
const DITS_MAX = 5;

/** « horloge de la machine instable : l'heure murale a sauté 2 fois (+2,4 s, +2,4 s) par rapport à l'horloge monotone depuis le début de la porte ». */
function constat(sauts) {
  const dits = sauts.slice(0, DITS_MAX).map(enSecondes).join(', ');
  return `${INSTABLE} : l'heure murale a sauté ${sauts.length} fois (${dits}${sauts.length > DITS_MAX ? ', …' : ''}) par rapport à l'horloge monotone depuis le début de la porte`;
}

/** Ce qu'une porte dit de l'horloge : `avant(out)`, avant une commande, au premier saut vu ; `rouge()`, à côté d'un rouge (excusé au rejeu compris), la
 * ligne ou '' ; `fin()` arrête la veille. */
export function suivreHorloge(qui, veille = veillerHorloge()) {
  let dit = false;
  return {
    avant(out) {
      const sauts = veille.sauts();
      if (dit || !sauts.length) return;
      dit = true;
      out(`${qui} : ${constat(sauts)} — un test de minuterie peut être rouge sans défaut du code (L1127)`);
    },
    rouge() {
      const sauts = veille.sauts(), raison = veille.inconnu();
      if (sauts.length) return `${qui} : ${constat(sauts)} — un rouge de minuterie peut venir d'elle et non du code : le rejouer une fois l'horloge stable avant de le corriger (L1127)`;
      return raison === null ? '' : `${qui} : horloge de la machine non surveillée (${raison}) : un saut de l'heure murale n'aurait pas été vu (L1127)`;
    },
    fin: () => veille.arreter(),
  };
}

/** Une ligne de `rouge()` écrite par la porte de cadence run en fin de sortie : 'instable', 'inconnu', ou null pour une autre ligne. */
export function ligneHorloge(ligne) {
  if (ligne.startsWith(`porte du run : ${INSTABLE} : `)) return 'instable';
  return ligne.startsWith('porte du run : horloge de la machine non surveillée (') ? 'inconnu' : null;
}
