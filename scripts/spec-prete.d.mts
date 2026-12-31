/** Une question de la lecture à l'aveugle : le champ ou la règle visés, et la question. */
export interface QuestionSpec { cible: string; question: string }
export interface DefautSpec { gravite: 'bloquant' | 'majeur' | 'mineur'; ou: string; constat: string; correction: string }
export interface RelectureSpec { role: 'ux' | 'metier'; type: 'agent' | 'skill'; nom: string; defauts: DefautSpec[]; nonVerifie: string[] }
/** Le résultat de `cadence spec pret`, écrit à côté de la fiche. */
export interface ResultatSpec {
  version: 1;
  etat: 'prete' | 'relecture' | 'relue' | 'questions' | 'humain';
  date: string;
  empreinte: Record<string, string>;
  relecteurs: RelectureSpec[];
  avis: string[];
  /** Les lectures à l'aveugle du cycle (deux au plus) et les questions de la dernière. */
  lecture: { passes: number; questions: QuestionSpec[] };
  decision?: string;
}
export interface PiecesSpec { fichiers: string[]; maquettes: string[]; manquants: string[]; erreur?: string }
export function resultatDe(fiche: string): string;
export function lireFiche(repo: string, fiche: string): { doc?: Record<string, unknown>; erreur?: string };
export function piecesSpec(repo: string, fiche: string): PiecesSpec;
export function empreinteSpec(repo: string, fichiers: string[]): Record<string, string>;
export function changesDepuis(avant: Record<string, string>, apres: Record<string, string>): string[];
export function lireResultat(repo: string, fiche: string): ResultatSpec | { erreur: string } | null;
export function etatPret(repo: string, fiche: string): { prete: boolean; manque?: string; pieces: PiecesSpec; resultat?: ResultatSpec };
export function depuisIci(repo: string, cwd: string, f: string): string;
export function aCommiter(repo: string, cwd: string, fichiers: string[], message: string): { fichiers: string[]; ignores: string[]; commande: string } | null;
