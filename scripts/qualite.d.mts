export const BASELINE: string;
export type Mesure = Record<string, number>;
export function lireEslint(json: { filePath: string; messages: { ruleId: string | null; message: string }[] }[], racine: string): Mesure;
export function lireKnip(json: { files?: string[]; issues?: Record<string, unknown>[] }, racine: string): Mesure;
/** `perimetres[nom]` : les fichiers (relatifs à `racine`) que l'outil de la directive `nom` analyse. */
export function lireDirectives(racine: string, perimetres: Record<string, Iterable<string>>): Mesure;
/** Les fichiers que chaque outil a analysés ; pour knip, les globs `project` moins `ignore` de knip.json (le `!` final de production retiré). */
export function perimetres(racine: string, eslint: { filePath: string }[], jscpd: { statistics?: { formats?: Record<string, { sources?: Record<string, unknown> }> } }): Record<'eslint-disable' | 'jscpd-ignore' | 'knip-tag', string[]>;
export function lireJscpd(rapport: { duplicates?: { firstFile: { name: string }; secondFile: { name: string }; lines?: number }[] }): Mesure;
export function comparer(base: Mesure, courant: Mesure): { pires: { cle: string; avant: number; apres: number }[]; mieux: { cle: string; avant: number; apres: number }[] };
export function serialiser(mesure: Mesure): string;
export function lireBase(racine: string): Mesure;
export function mesurer(racine: string): Mesure;
/** Le chemin d'une clé « outil|chemin|règle[|total] » : il peut contenir « | ». */
export function cheminDeCle(cle: string): string;
/** La hausse réelle telle quelle si elle est du lot (base écrite, ou fichier touché et allongé depuis le départ), sinon avec en `note` la raison qui l'en écarte. */
export function attributionAuLot(racine: string, ref: Ref, ecrites: Pire[]): (reelle: Pire) => Pire;
/** Les longueurs des seuls `fichiers`, par ESLint seul. */
export function mesurerLongueurs(racine: string, fichiers: string[]): Mesure;
export type Ref = { nom: string; base: Mesure | null; existe?: (chemin: string) => boolean; contenu?: (chemin: string) => string | null; config?: (chemin: string) => string | null; fichiers?: () => string[]; touches?: () => string[]; commits?: () => { sha?: string; sujet: string; fichiers: string[]; lotsConfig?: Set<string> }[]; contenuA?: (commit: string, chemin: string) => string | null; nonCommites?: () => string[]; mesureA?: (commit: string) => Mesure; plage?: boolean; lotsConfig?: Set<string>; lotConfig?: string };
export type Pire = { cle: string; avant: number; apres: number; note?: string };
/** `lien(neuf)` : la source liée ou null ; `lien.proche(neuf)` : la source la plus proche même sous le seuil, avec la part des lignes du fichier neuf qui en viennent. */
export type Lien = ((neuf: string) => string | null) & { proche?: (neuf: string) => { source: string; part: number } | null };
/** `lecture` : le contenu d'un fichier au point de départ (null s'il n'y était pas ; lève si git échoue), de la source aujourd'hui (null si disparue) et du fichier neuf. */
export function creerLien(base: Mesure, lecture: { depart: (chemin: string) => string | null; courant: (chemin: string) => string | null; neuf: (chemin: string) => string | null }): Lien;
export function comparerMigration(avant: Mesure, apres: Mesure, existe: (chemin: string) => boolean, lien?: Lien, depart?: Mesure): Pire[];
/** `plage` (la CI) : `ref` est le départ d'une plage poussée, jugée lot par lot avec la règle de leurs portes (docs/qualite.md). */
export function lireRef(racine: string, ref: string, options?: { plage?: boolean }): Ref;
export function appliquer(racine: string, mode: 'verifier' | 'init' | 'ecrire' | 'migrer', mesure?: Mesure, ref?: Ref | null): { code: number; texte: string };
export function retardSurBranche(racine: string, ref: string): { code: number; texte: string } | null;
export function refDepartLot(racine: string, branche?: string): string;
export function remontees(depart: Mesure, base: Mesure, mesure: Mesure, existe: (chemin: string) => boolean, lien?: Lien): Pire[];
export function neufsAuDessus(base: Mesure, mesure: Mesure, existe: (chemin: string) => boolean): Pire[];
export function ligne(p: Pire): string;
/** Vrai pour une clé de longueur (ligne ou fichier) : sa hausse est signalée, jamais refusée (L1308). */
export function estLongueur(cle: string): boolean;
/** Le signal « À surveiller » des hausses de longueur parmi `hausses`, vide sans hausse. */
export function aSurveiller(hausses: Pire[]): string;
/** Les hausses du signal d'aSurveiller dont l'en-tête est `lignes[i]`, une ligne chacune, sans celles que le lot n'a pas faites ; [] si cette ligne n'en est pas un. */
export function haussesDuSignal(lignes: string[], i: number): string[];
/** Les lignes d'un détail de run, hausses de longueur à la fin. */
export function haussesEnDernier(lignes: string[]): string[];
