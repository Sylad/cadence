export const GOLDEN: string;
export const INSTANT: string;
export function construirePaquet(dans: string): string;
export const OUTILS: string[];
export function cheminReduit(dans: string, chemin?: string): string;
export function optionsNode(module: string): string;
export const DELAI_CAS: number;
export const PAS_HORLOGE: number;
export const DATE_GIT: string;
export interface Entree { texte?: string; binaire?: string; brut?: Buffer; lien?: string; lienBrut?: Buffer; dossier?: boolean; exec: boolean }
/** La normalisation d'un contenu avant son empreinte (L1043). */
export interface Normaliseur { texte: (t: string) => string; octets: (b: Buffer) => Buffer }
export interface Photographie { fichiers: Record<string, Entree>; refs: Record<string, string> }
export function photographier(zones: {
  projet: string; home?: string; service?: string; tmp?: string; parent?: string; cas?: { dossier: string }; env?: NodeJS.ProcessEnv;
}): Photographie;
export const VIDE: string;
export const SANS_SAUT_FINAL: string;
export function echapper(texte: string): string;
export function exact(texte: string): string;
export function blancsVisibles(texte: string): string;
export function rendu(texte: string): string;
export function binaire(brut: Buffer): string;
export function texteFidele(brut: Buffer): string | undefined;
export function contenuNormalise(brut: Buffer, norm?: Normaliseur): Buffer;
export function entreeDe(chemin: string): Entree;
export function nomVisible(nom: string): string;
export function fichierNeuf(chemin: string, entree: Entree, options?: { genre?: string; marque?: string; norm?: Normaliseur }): string;
export function etatGit(cwd: string, env: NodeJS.ProcessEnv, base?: string, norm?: Normaliseur): string;
export function ecartsHorsArbre(avant: Photographie, apres: Photographie, norm?: Normaliseur): string;
export function etiquettesCommits(projet: string, env?: NodeJS.ProcessEnv): [string, string][];
export function normaliser(texte: string, ctx: ContexteNormalisation & { latin1?: boolean }): string;
type ContexteNormalisation = { racine: string; pkg: string; version?: string; chemins?: [string, string][]; commits?: [string, string][]; objets?: string[] };
export function normaliseur(ctx: ContexteNormalisation): Normaliseur;
export function objetsDuDepot(projet: string, env?: NodeJS.ProcessEnv): string[];
export const HORS_DES_CAS: string;
export function bilanEnregistrement(sorties: Record<string, string>): { code: number; texte: string };
export function casEnParallele(coeurs?: number): number;
export function memesFichiers(a: Record<string, Entree>, b: Record<string, Entree>): boolean;
export function jouer(options?: { pkg?: string; filtre?: string; noms?: string[]; ordre?: 'inverse'; paralleles?: number; delaiCas?: number; releves?: string[]; repit?: number }): Promise<Record<string, string>>;
export function delaiDuRejeu(n: number, o?: { paralleles?: number; delaiCas?: number }): number;
export function lireGolden(dir?: string): Record<string, string>;
export function ecarts(attendu: Record<string, string>, obtenu: Record<string, string>): string[];
export function bilanRejeu(attendu: Record<string, string>, sorties: Record<string, string>, duree: string): { code: number; texte: string };
export function main(args: string[], io?: { out: (l: string) => void; err: (l: string) => void }): Promise<number>;
