// L1133 : les défauts hors de la fiche d'un lot, que sa revue a rendus (bloc cadence.sous-lots/1 du fichier de revue, écrit par moteur-revues.ts),
// deviennent des sous-lots au plan : `raf add --under <lot>` (une sous-tâche, `--parent`, empêcherait raf done du lot), la preuve en note. Le moteur les
// crée avec la revue qu'il note, dans le même commit du plan ; quand il ne touche pas au plan (banc dû), il donne les commandes au lead.
import { existsSync, readFileSync } from 'node:fs';
import { planLoader } from '../plan/plan-config.js';
import { sousLotsDeRevue, type Defaut } from '../../scripts/echanges-ia.mjs';
import { argShell } from '../../scripts/porte-rapide.mjs';
import type { Cli } from './moteur-integration.js';

/** Ce qu'il faut pour lire la revue d'un lot et jouer raf dans son dépôt. */
interface Revue { depot: string; lot: string; sha: string; fichier: string; env: NodeJS.ProcessEnv; cli: Cli }

const uneLigne = (t: unknown): string => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '');
const parent = (r: Pick<Revue, 'lot'>): string => r.lot.split('/')[0]!;

/** Le titre du sous-lot : où et quel cas, en entier (deux cas de même début restent deux sous-lots) ; sans scénario, la commande qui le montre. */
function titre(r: Pick<Revue, 'lot'>, d: Defaut): string {
  const ou = uneLigne(d.ou);
  return `Hors fiche de ${parent(r)}${ou ? ` (${ou})` : ''} : ${uneLigne(d.scenario) || uneLigne(d.preuve)}`;
}

const lots = (r: Revue) => planLoader(r.depot)().lots();
const defauts = (r: Revue): Defaut[] => (existsSync(r.fichier) ? sousLotsDeRevue(readFileSync(r.fichier, 'utf8')) : []);

/** Un sous-lot du lot porte déjà ce titre : la même revue rejouée, ou une passe qui rend le même cas. */
const dejaAuPlan = (r: Revue, t: string): boolean => lots(r).some((l) => l.parent === parent(r) && l.title === t);

/** Joue raf ; jette sa sortie quand il refuse. */
function raf(r: Revue, args: string[]): void {
  const x = r.cli('raf', args, r.depot, r.env);
  if (x.code !== 0) throw new Error(`raf ${args[0]} refusé : ${uneLigne(x.sortie)}`);
}

/**
 * Crée les sous-lots de la revue qui ne sont pas au plan ; rend leurs ids. Jette au premier refus de raf : l'appelant remet le plan d'avant. Le plan est
 * relu avant chaque ajout.
 */
export function creerSousLots(r: Revue): string[] {
  const crees: string[] = [];
  for (const d of defauts(r)) {
    const t = titre(r, d);
    if (dejaAuPlan(r, t)) continue;
    const avant = new Set(lots(r).map((l) => l.id));
    raf(r, ['add', '--under', parent(r), '--', t]);
    const id = lots(r).find((l) => !avant.has(l.id))?.id;
    if (!id) throw new Error(`raf add n'a pas ajouté le sous-lot « ${t} »`);
    raf(r, ['note', id, '--', `défaut ${d.id} de la revue auto ${r.sha.slice(0, 9)} de ${r.lot}, hors de sa fiche ; preuve : ${uneLigne(d.preuve)} ; sortie : ${uneLigne(d.sortie)}`]);
    crees.push(id);
  }
  return crees;
}

/** Les commandes des sous-lots qui ne sont pas au plan, à coller dans un terminal du dépôt. */
export const commandesSousLots = (r: Revue): string[] => defauts(r).map((d) => titre(r, d)).filter((t) => !dejaAuPlan(r, t))
  .map((t) => `raf add --under ${parent(r)} -- ${argShell(t)}`);

/** Ce que la ligne du salon dit des sous-lots créés ; vide sans eux. */
export const ditSousLots = (ids: string[]): string => (ids.length ? `, hors fiche en sous-lot : ${ids.join(', ')}` : '');
