type Exec = (args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }) => { stdout: string; code: number; erreur?: string };
type Lecture = { echec: string | null; resultat: string; cout: number };
export function lotPourRelecture(repo: string, lot: string | undefined): string | undefined;
export function promptRelecture(demande: string, o?: { lot?: string; plan?: string; pieces?: string[] }): string;
export function decisionsDe(texte: string): string[];
export function argsRelecture(prompt: string, modele: string, pieces: boolean): string[];
export function relireBrief(a: { repo: string; demande: string; lot?: string; pieces: string[]; modele: string; env: NodeJS.ProcessEnv; out: (l: string) => void; err: (l: string) => void },
  o: { exec: Exec; lire: (b: { stdout: string; code: number; erreur?: string }) => Lecture; lienHote: RegExp }): number;
