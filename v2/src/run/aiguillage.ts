// Aiguillage de cadence run (10-11) : le brief complet ne gagne au banc que quand la demande a des références à lire
// (normes, captures : AetherWX) ; sans elles, Claude seul fait aussi bien plus vite (banc court du 10-11).
// La règle est mécanique : une pièce donnée, ou un mot de `references.run` de cadence.yaml dans la demande (lue par scripts/references.mjs, comme cadence ref : L760).
import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { DefBras } from '../bench/bras.js';
import { lireReferences } from '../../../scripts/references.mjs';

const BRIEFS = join(import.meta.dirname, '..', '..', 'briefs');
export const BRAS_COMPLET: DefBras = { nom: 'sequence-v2d', modele: 'opus', brief: join(BRIEFS, 'bras-sequence-v2d.md'), settings: join(BRIEFS, 'settings-sequence-v2.json') };
export const BRAS_LEGER: DefBras = { nom: 'A', modele: 'opus', brief: join(BRIEFS, 'bras-A.md') };
/** L699 : les modèles qu'une session de cadence run peut prendre ; le banc a mesuré les deux bras en opus, qui reste le défaut. */
export const MODELES = ['opus', 'fable'];
/** Le modèle du run : l'option, sinon la variable d'environnement, sinon opus. Une valeur inconnue lève, avant toute création. */
export function modeleRun(option?: string, env?: string): string {
  const m = option ?? (env || 'opus');
  if (!MODELES.includes(m)) throw new Error(`cadence run : modèle inconnu : « ${m} »${option === undefined ? ' (CADENCE_RUN_MODELE)' : ''} ; attendu : ${MODELES.join(', ')}`);
  return m;
}
export interface Aiguillage { mode: 'complet' | 'leger'; bras: DefBras; pieces: string[]; raison: string; migration?: string } // migration : ancienne forme de references (L760)

/** Chemin d'une pièce ou d'une référence : relatif au dépôt, absolu, ou sous ~ (une base de connaissance hors du dépôt). */
export const chemin = (repo: string, p: string): string => resolve(repo, p.replace(/^~(?=\/|$)/, homedir()));
/** L1042 : une pièce que le hook de lecture ne pourra jamais voir lue est refusée au lancement, avant le worktree et avant --fond : chemin absent,
 * dossier vide, motif glob qui ne désigne aucun fichier. Vécu 03-12 (L1032) : `cadence-L1032/*` sur un dossier vide, run bloqué avant toute écriture.
 * Rend la raison, ou null pour une pièce valide (fichier, dossier non vide, glob qui trouve un fichier ; gardée telle quelle). */
export function pieceIllisible(repo: string, p: string): string | null {
  const c = chemin(repo, p);
  if (/[*?[]/.test(c) && !existsSync(c)) return globSync(c).some((x) => statSync(x, { throwIfNoEntry: false })?.isFile()) ? null : 'le motif ne désigne aucun fichier';
  const s = statSync(c, { throwIfNoEntry: false });
  if (!s) return 'chemin introuvable';
  return s.isDirectory() && !readdirSync(c).length ? 'dossier vide' : null;
}
/** Lève sur la première pièce illisible, en la nommant (telle que donnée, et résolue si elle diffère). `repo` : la racine du dépôt, d'où
 * se lisent les pièces relatives, comme au worktree. */
export function refuserPiecesIllisibles(repo: string, pieces: string[] = []): void {
  for (const p of pieces) {
    const r = pieceIllisible(repo, p), c = chemin(repo, p);
    if (r) throw new Error(`cadence run : pièce refusée : ${p}${c !== p ? ` (${c})` : ''} : ${r} ; le hook de lecture attendrait une lecture impossible, rien n'est lancé`);
  }
}
const plat = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const contient = (texte: string, mot: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${plat(mot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(texte);

/** La clé `references:` du cadence.yaml du dépôt ; une forme mal formée lève (refus clair plutôt qu'un aiguillage faux). */
export const referencesDuDepot = (repo: string, f = join(repo, 'cadence.yaml')): ReturnType<typeof lireReferences> =>
  lireReferences(existsSync(f) ? (parse(readFileSync(f, 'utf8')) as { references?: unknown } | null)?.references : undefined, 'cadence.yaml');

/** L1015 : le brief complet nomme les pièces et les documents de référence que le hook exige (chemins absolus), au lieu de les laisser découvrir par
 * un refus : au banc du 01-12, 9 premières étapes sur 12 écrivaient le registre avant la norme ajoutée par l'aiguillage, refusées par le hook
 * (docs/etudes/temps-mode-complet-2026-12-02.md). Sans pièce, la marque s'efface. */
export const avecPiecesALire = (brief: string, pieces: string[]): string =>
  brief.replaceAll('{{A_LIRE}}', pieces.length ? ` ; ici : ${pieces.map((p) => `\`${p}\``).join(', ')}` : '');
/** `pieces` : relatives au dépôt. Rend les pièces à lire (données d'abord, puis documents des références trouvées, existants). */
export function aiguiller(demande: string, repo: string, pieces: string[], forcer = false): Aiguillage {
  const refs = referencesDuDepot(repo);
  const texte = plat(demande), trouves: string[] = [], docs = [...pieces];
  for (const r of refs.run) {
    const mot = r.mots.find((m) => contient(texte, m));
    if (!mot) continue;
    const ici = r.docs.filter((x) => existsSync(chemin(repo, x)));
    trouves.push(`${mot} → ${ici.join(', ') || 'aucun document présent'}`);
    for (const x of ici) if (!docs.includes(x)) docs.push(x);
  }
  const complet = forcer || pieces.length > 0 || trouves.length > 0;
  const raison = [forcer ? '--complet' : '', pieces.length ? `pièces données : ${pieces.join(', ')}` : '', ...trouves].filter(Boolean).join(' ; ');
  return { mode: complet ? 'complet' : 'leger', bras: complet ? BRAS_COMPLET : BRAS_LEGER, pieces: docs, raison: raison || 'aucune référence dans la demande', ...(refs.migration ? { migration: refs.migration } : {}) };
}
