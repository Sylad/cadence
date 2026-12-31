import { performance } from 'node:perf_hooks';
import { gateLabel, type GateTest } from '../porte/gate-parts.js';
import type { Ran } from '../porte/remote-gate.js';

/** L1331 : au-delà de cette part de son délai, une commande d'une étape verte est signalée (warhammer40k, 31-12 : 28 min sur 30). */
const PART_SIGNALEE = 0.7;

/** Le temps pris par une commande de la porte et le délai qu'elle avait, en ms ; `coupee` : tuée à ce délai (code 124, et le délai est passé). */
export interface Temps { ms: number; delaiMs: number; coupee: boolean }

/**
 * `run` dont chaque résultat porte son temps et le délai `delaiMs` appliqué à la commande. `chrono` : une horloge monotone en ms (l'heure murale saute
 * sous WSL2, L1127) ; posée par les tests, qui ne durent pas 28 min.
 */
export function chronometrer<R extends Ran>(run: (cmd: string) => Promise<R>, delaiMs: number, chrono = () => performance.now()): (cmd: string) => Promise<R & { temps: Temps }> {
  return async (cmd) => {
    const debut = chrono();
    const r = await run(cmd);
    const ms = chrono() - debut;
    return { ...r, temps: { ms, delaiMs, coupee: r.code === 124 && ms >= delaiMs } };
  };
}

const nb = (x: number): string => (Math.round(x * 10) / 10).toLocaleString('fr-FR');
const duree = (ms: number): string => (ms < 60_000 ? `${nb(ms / 1000)} s` : `${nb(ms / 60_000)} min`);

/**
 * Ce que la fin de la porte dit d'une étape verte : une ligne quand une de ses commandes a pris plus de 70 % de son délai, aucune sinon. Le délai vaut
 * par commande : dans une porte en parties, chaque partie se compare au sien, et la ligne nomme celles qui en approchent. `temps` : ceux des commandes
 * de l'étape, dans l'ordre des parties, sans les rejeux.
 */
export function lignesDelai(short: string, step: { name: string; gate: GateTest }, temps: Temps[]): string[] {
  const commandes = Array.isArray(step.gate) ? step.gate.map((p) => gateLabel([p])) : [step.gate];
  const longues = temps.flatMap(({ ms, delaiMs, coupee }, i) => {
    if (ms <= PART_SIGNALEE * delaiMs) return [];
    const part = Math.max(100 * PART_SIGNALEE + 0.1, (100 * ms) / delaiMs); // 70,04 % ne s'écrit pas « 70 % » à côté de « plus de 70 % »
    return [`${step.name} (${commandes[i].replace(/\s+/g, ' ').trim()}) : durée ${duree(ms)}, délai ${duree(delaiMs)}, part ${nb(part)} %${coupee ? ', coupée à son délai' : ''}`];
  });
  return longues.length ? [`verify --gate ${short} : étape verte à plus de ${100 * PART_SIGNALEE} % de son délai — ${longues.join(' ; ')} (L1331)`] : [];
}
