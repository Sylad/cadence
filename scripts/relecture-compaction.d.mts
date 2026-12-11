export interface Fenetre { compaction: number; ecritures: number; sans_relecture: number; incertaines: number; premiere: 'sans_relecture' | 'incertaine' | 'relue' | 'sans_reference' | null; refus_hook: boolean; manquantes: string[] }
export interface MesureFil { clone: string | null; compactions: number; fenetres: Fenetre[] }
export interface Mesure { fils: number; sans_pieces: number; mesures: number; compactions: number; fenetres_avec_ecriture: number; ecritures_apres_compaction: number;
  ecritures_sans_relecture: number; ecritures_incertaines: number; premieres_sans_relecture: number; illisibles: { fichier: string; erreur: string }[];
  detail: ({ fichier: string; pieces: string[]; mesure: false } | ({ fichier: string; pieces: string[]; mesure: true } & MesureFil))[] }
export function piecesNommees(texte: unknown): string[];
export function piecesDuFil(lignes: string[]): string[];
export interface PieceDatee { piece: string; i?: number; t?: string }
export function piecesDatees(lignes: string[]): PieceDatee[];
export function mesurerFil(lignes: string[], pieces: (string | PieceDatee)[], clone?: string): MesureFil;
export function transcriptsSous(chemins: string[]): { fichiers: { fichier: string; principal: string }[]; illisibles: { fichier: string; erreur: string }[] };
export function mesurer(chemins: string[], pieces?: string[] | null, lire?: (f: string) => string): Mesure;
export function verdict(r: Mesure): 'incomplet' | 'rien' | 'positif' | 'incertain' | 'zero';
export function rendre(r: Mesure): string;
export function argumentsDe(a: string[]): { erreur: string } | { erreur?: undefined; pieces: string[] | null; json: boolean; chemins: string[] };
