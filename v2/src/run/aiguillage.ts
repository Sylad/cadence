// Aiguillage de cadence run : le brief complet ne gagne au banc que quand la demande a des références à lire
// (normes, captures) ; sans elles, Claude seul fait aussi bien plus vite (banc court).
// La règle est mécanique : une pièce donnée, ou un mot de `references.run` de cadence.yaml dans le titre ou les notes du lot (L1276 ; dans la demande sans lot) (lue par scripts/references.mjs, comme cadence ref).
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { DefBras } from '../session/claude.js';
import { lireReferences } from '../../../scripts/references.mjs';
import { aLireDuRun, avecFigures, notesDesMots, piecesALire } from '../../../scripts/pieces-run.mjs';
import { texteDuLot } from '../../../scripts/nouveautes-du-run.mjs';

const BRIEFS = join(import.meta.dirname, '..', '..', 'briefs');
export const BRAS_COMPLET: DefBras = { nom: 'sequence-v2d', modele: 'opus', brief: join(BRIEFS, 'bras-sequence-v2d.md'), settings: join(BRIEFS, 'settings-sequence-v2.json') };
export const BRAS_LEGER: DefBras = { nom: 'A', modele: 'opus', brief: join(BRIEFS, 'bras-A.md') };
/** Les modèles qu'une session de cadence run peut prendre ; le banc a mesuré les deux bras en opus, qui reste le défaut. */
export const MODELES = ['opus', 'fable'];
/** Le modèle du run : l'option, sinon la variable d'environnement, sinon opus. Une valeur inconnue lève, avant toute création. */
export function modeleRun(option?: string, env?: string): string {
  const m = option ?? (env || 'opus');
  if (!MODELES.includes(m)) throw new Error(`cadence run : modèle inconnu : « ${m} »${option === undefined ? ' (CADENCE_RUN_MODELE)' : ''} ; attendu : ${MODELES.join(', ')}`);
  return m;
}
export interface Aiguillage { mode: 'complet' | 'leger'; bras: DefBras; pieces: string[]; raison: string; notes: string[]; migration?: string } // notes : la part de la raison qui appelle un geste (L1276) ; migration : ancienne forme de references

/** Chemin d'une pièce ou d'une référence : relatif au dépôt, absolu, ou sous ~ (une base de connaissance hors du dépôt). */
export const chemin = (repo: string, p: string): string => resolve(repo, p.replace(/^~(?=\/|$)/, homedir()));
/** Fichiers des pièces (dossier et glob développés), en chemins absolus de l'arbre principal `repo` ; pièce illisible refusée (scripts/pieces-run.mjs). */
export const piecesDuRun = (repo: string, pieces: string[] = [], relire = false): string[] => piecesALire(pieces, (p) => chemin(repo, p), { relire });
const plat = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const contient = (texte: string, mot: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${plat(mot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}($|[^\\p{L}\\p{N}])`, 'u').test(texte);

/** La clé `references:` du cadence.yaml du dépôt ; une forme mal formée lève (refus clair plutôt qu'un aiguillage faux). */
export const referencesDuDepot = (repo: string, f = join(repo, 'cadence.yaml')): ReturnType<typeof lireReferences> =>
  lireReferences(existsSync(f) ? (parse(readFileSync(f, 'utf8')) as { references?: unknown } | null)?.references : undefined, 'cadence.yaml');

/** Le brief complet nomme les pièces et les documents de référence que le hook exige (chemins absolus), au lieu de les laisser découvrir par
 * un refus : au banc, 9 premières étapes sur 12 écrivaient le registre avant la norme ajoutée par l'aiguillage, refusées par le hook
 * (docs/etudes/temps-mode-complet-2026-12-02.md). L1017 : les images qu'une pièce cite aussi, le hook les exige. Sans pièce, la marque s'efface. */
export const avecPiecesALire = (brief: string, pieces: string[]): string =>
  brief.replaceAll('{{A_LIRE}}', pieces.length ? ` ; ici : ${avecFigures(pieces).map((p) => `\`${p}\``).join(', ')}` : '');
/** `pieces` : relatives au dépôt. Rend les pièces à lire (données d'abord, puis documents des références trouvées, existants). L1235 : `run`, l'aiguillage d'un cadence run (au lancement dans l'arbre principal, puis dans le worktree) : la doc de cadence analyse que la demande ou le lot cite est jointe et comptée à part des pièces.
 * L1276 (#104) : avec un lot lisible au plan, les mots se cherchent dans son titre et ses notes, plus dans la demande (une consigne commune à tous les lots y citait un mot et joignait ses documents à chacun) ;
 * un mot de la seule demande est dit dans la raison avec le `--piece` qui joint son document (`principal` : l'arbre où une --piece se résout). Lot absent du plan : la demande, et la raison le dit.
 * Le plan est lu dans l'arbre principal (`principal`), là où `raf add` et `raf note` écrivent sans commiter : le terminal et le run lisent le même lot, commité ou non. */
export function aiguiller(demande: string, repo: string, pieces: string[], forcer = false, run?: { lot?: string; principal?: string }): Aiguillage {
  const refs = referencesDuDepot(repo), duLot = texteDuLot(run?.principal ?? repo, run?.lot);
  const dans = duLot === undefined ? 'la demande' : `le titre ou les notes du lot ${run?.lot}`, vus = trouver(refs.run, duLot ?? demande);
  // L1067, L1068 : un document dossier devient ses fichiers (chemins absolus), comme une --piece, sous la même borne ; vide, il compte comme absent ; illisible, refusé
  const { parDoc, tous: docs, donnees } = aLireDuRun({ repo, demande, pieces, run, dans }, vus, (x) => chemin(repo, x));
  const trouves = vus.map((v) => `${v.mot} → ${v.docs.flatMap((x) => parDoc.get(x) ?? []).join(', ') || 'aucun document présent'}`);
  const complet = forcer || donnees.length > 0 || trouves.length > 0;
  const lus = [...(forcer ? ['--complet'] : []), ...donnees, ...trouves].join(' ; ') || `aucune référence dans ${dans}`;
  const notes = notesDesMots({ repo, run, regles: refs.run.length, duLot, cites: trouver(refs.run, demande), pieces, joints: parDoc, chemin });
  const raison = [lus, ...notes].join(' ; ');
  return { mode: complet ? 'complet' : 'leger', bras: complet ? BRAS_COMPLET : BRAS_LEGER, pieces: docs, raison, notes, ...(refs.migration ? { migration: refs.migration } : {}) };
}
const trouver = (refs: { mots: string[]; docs: string[] }[], texte: string) => refs.flatMap((r) => {
  const mot = r.mots.find((m) => contient(plat(texte), m));
  return mot ? [{ mot, docs: r.docs }] : [];
});
