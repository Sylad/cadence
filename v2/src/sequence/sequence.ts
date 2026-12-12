import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { BancInvalide, remplir } from '../bench/banc.js';
import type { Sortie } from '../bench/juges.js';
import { referenceDeclaree, type Epingle } from '../../../scripts/temoins-calibrage.mjs';
import { lireEcran, type Ecran } from '../bench/ecran.js';

export type TailleEtape = 'retouche' | 'fonction';
/** `references_depot` : documents présents dans le clone (relatifs au dépôt), à lire comme les pièces. */
/** `texte` : la demande telle que le bras la reçoit, variables résolues sur la machine qui joue. */
export interface Etape { k: number; lot: string; demande: string; texte?: string; pieces: string[]; references_depot: string[]; taille: TailleEtape }
export interface Cache { fichiers: string[]; commande: string }
export interface Sequence { id: string; dir: string; secrets: string; projet: string; source: string; base: string;
  install: string; tests: string; visible: boolean; suite_projet: { vitest_json: string; build: string; portee: string }; etapes: Etape[]; caches: Record<number, Cache>;
  regression: { a_partir_de: number; fichiers: string[]; commande: string }; /** R35 : sorties attendues cachées, dans l'ordre des étapes ([] : aucune). */ sorties: Sortie[];
  /** L1089 : commit de la solution de référence (sha complet), témoin « oui » des sorties, et sha de la base validée, témoin « non » ; absents sans sortie. */ reference?: string; baseTemoin?: string;
  /** l'app que sert la recette d'écran des bras (clé `ecran:`) */ ecran?: Ecran }

const TAILLES: TailleEtape[] = ['retouche', 'fonction'];
const REQUIS = ['projet', 'source', 'base', 'install', 'tests'] as const;
type Obj = Record<string, unknown>;

const dedans = (base: string, c: string) => { const r = relative(resolve(base), resolve(c)); return r !== '' && r !== '..' && !r.startsWith('..' + '/') && !isAbsolute(r); };
const texte = (v: unknown): v is string => typeof v === 'string' && v !== '';
const liste = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => texte(x)) ? (v as string[]) : null);

const citations = (t: string, seq: string, etape: string, racine: string, h = process.env.HOME ?? '/') => t.split(/[\s'"`()<>[\]*,;]+/).map((x) => x.replace(/[.:!?]+$/, '')) // [cité, absolu] des fichiers cités : ~, $HOME, absolus sous le home ou le banc ou existants (pas une route « /api/x »), relatifs existants
  .map((x): [string, string | undefined] => [x, /^(~|\$HOME)\//.test(x) ? resolve(h, x.replace(/^\S+?\//, '')) : x.startsWith('/') ? [resolve(x)].find((c) => c.startsWith(`${h}/`) || dedans(racine, c) || existsSync(c))
    : x.includes('/') && !/^[a-z]+:/i.test(x) ? [resolve(etape, x), resolve(seq, x)].find((c) => existsSync(c)) : undefined]).filter((v): v is [string, string] => v[1] !== undefined);

/** Variables d'une séquence, résolues sur la machine qui joue (sequence.yaml, demande.md) : jamais un chemin en dur d'une autre machine. */
export const VARIABLES = ['SEQUENCE', 'RACINE', 'SOURCE'] as const;
export type Variables = Record<(typeof VARIABLES)[number], string>;
/** `source` : `~/…` ou `$HOME/…` (le home de la machine qui joue), `{{RACINE}}/…`, relative au dossier de la séquence, ou absolue. */
export const resoudreSource = (brut: string, dir: string, racine: string, h = process.env.HOME ?? '/'): string => {
  const t = remplir(brut, { RACINE: resolve(racine), SEQUENCE: dir });
  return /^(~|\$HOME)(\/|$)/.test(t) ? resolve(h, t.replace(/^(~|\$HOME)\/?/, '')) : resolve(dir, t);
};
/** Le home d'un autre utilisateur (/home/x, /Users/x) qui contient `p`, hors de la racine du banc ; null sinon. */
export const homeEtranger = (p: string, racine: string, h = process.env.HOME ?? '/'): string | null => {
  const m = /^\/(home|Users)\/[^/]+(?=\/|$)/.exec(p)?.[0];
  return m && m !== resolve(h) && !`${resolve(h)}/`.startsWith(`${m}/`) && !dedans(racine, p) && resolve(racine) !== resolve(p) ? m : null;
};
/** Chemins absolus cités par un texte (commande ou demande), ponctuation finale retirée. */
const sansPoint = (x: string) => { let n = x.length; while (n > 0 && '.:!?'.includes(x[n - 1])) { n--; } return x.slice(0, n); };
export const absolusCites = (t: string): string[] => [...new Set(t.split(/[\s'"`()<>[\]*,;=|&]+/).map(sansPoint).filter((x) => /^\/[^/]/.test(x)))];
/** Premier chemin absolu de `t` propre à un autre utilisateur, ou sous le home ou la racine et introuvable ici ; la cause, sinon null. */
export function cheminNonPortable(t: string, racine: string, h = process.env.HOME ?? '/'): string | null {
  for (const p of absolusCites(t)) {
    const autre = homeEtranger(p, racine, h);
    if (autre) return `« ${p} » est propre à un autre utilisateur (${autre}, ici ${h})`;
    if ((p.startsWith(`${resolve(h)}/`) || dedans(racine, p)) && !existsSync(p)) return `« ${p} » est introuvable sur cette machine`;
  }
  return null;
}
const AIDE_PORTABLE = 'écrire {{SEQUENCE}}/… (dossier de la séquence), {{RACINE}}/… (racine du banc), {{SOURCE}} (la source) ou ~/…, jamais un chemin en dur';
type Ko = (m: string) => never;
/** Rend `t` s'il est portable, sinon refuse la séquence (avant tout bras) en nommant le champ, le chemin et le remède. */
const exiger = (ko: Ko, racine: string) => (ou: string, t: string): string => { const c = cheminNonPortable(t, racine); return c ? ko(`${ou} : ${c} ; ${AIDE_PORTABLE}`) : t; };
/** Source résolue, variables de la séquence, install, tests et suite_projet remplis et vérifiés. */
function champsPortables(y: Obj, dir: string, racine: string, ko: Ko) {
  const portable = exiger(ko, racine);
  const source = resoudreSource(portable('« source »', y.source as string), dir, racine);
  if (!existsSync(source) || !statSync(source).isDirectory()) ko(`« source » ${String(y.source)} n'est pas un dossier existant`);
  const v: Variables = { SEQUENCE: dir, RACINE: resolve(racine), SOURCE: source };
  const cmd = (ou: string, c: unknown) => (texte(c) ? portable(ou, remplir(c, v)) : c);
  for (const k of ['install', 'tests'] as const) y[k] = cmd(`« ${k} »`, y[k]);
  const sp = Object.fromEntries(Object.entries((y.suite_projet ?? {}) as Obj).map(([k, c]) => [k, cmd(`« suite_projet.${k} »`, c)])) as Obj;
  return { source, v, portable, sp };
}

/** L1089 : le champ `reference` et la base résolus, ou le refus du chargement. */
const exigerReference = (r: { reference?: string } | { refus: string }, ko: Ko) => ('refus' in r ? ko(r.refus) : r);
/** `epingle` (L1089) : référence et base déjà résolues par le parent d'un passage en parallèle, qui priment sur le fichier et la branche. */
export function chargerSequence(racine: string, id: string, epingle?: Epingle): Sequence {
  const ko = (m: string): never => { throw new BancInvalide(`séquence ${id} : ${m}`); };
  const lire = (f: string): Obj => {
    if (!existsSync(f)) ko(`fichier ${f} absent`);
    try { return (parse(readFileSync(f, 'utf8')) ?? {}) as Obj; } catch (e) { return ko(`YAML invalide dans ${f} (${(e as Error).message.split('\n')[0]})`); }
  };
  const dir = join(racine, 'sequences', id);
  const secrets = join(racine, 'secrets', 'sequences', id);
  const y = lire(join(dir, 'sequence.yaml'));
  for (const k of REQUIS) if (!texte(y[k])) ko(`champ « ${k} » manquant`);
  const { source, v, portable, sp } = champsPortables(y, dir, racine, ko), ecran = lireEcran(y.ecran, ko); // résolus ici, refusés avant tout bras
  if (!texte(sp.vitest_json) || !sp.vitest_json.includes('<sortie>') || !texte(sp.build)) ko('« suite_projet » : vitest_json (avec <sortie>) et build requis');
  const dossier = /^cd (\S+) &&/.exec(sp.vitest_json as string)?.[1]; // portée affichée par étape : ce que la suite ne voit pas, seul le juge final le voit
  const portee = texte(sp.portee) ? sp.portee : `Suite mesurée : ${dossier ? `${dossier} uniquement (le reste du dépôt est vu par le juge final)` : 'tout le dépôt'}`;
  const brutes = Array.isArray(y.etapes) ? (y.etapes as Obj[]) : [];
  if (!brutes.length) ko('champ « etapes » manquant ou vide');
  const abs = (base: string, p: string) => (isAbsolute(p) ? p : join(base, p));
  const public_ = (ou: string, p: string) => { const c = abs(dir, p); return dedans(dir, c) ? c : ko(`${ou} « ${p} » sort du dossier de la séquence`); };
  const etapes = brutes.map((e, i): Etape => {
    if (e?.k !== i + 1) ko(`étape ${i + 1} : « k » doit valoir ${i + 1} (étapes numérotées 1..${brutes.length})`);
    if (!texte(e.lot)) ko(`étape ${i + 1} : champ « lot » manquant`);
    if (!texte(e.demande)) ko(`étape ${i + 1} : champ « demande » manquant`);
    const dem = public_(`étape ${i + 1} : demande`, e.demande as string);
    if (basename(dem) !== 'demande.md' || dirname(dem) === dir) ko(`étape ${i + 1} : la demande doit être <dossier de l'étape>/demande.md`);
    if (!existsSync(dem)) ko(`étape ${i + 1} : demande « ${String(e.demande)} » absente`);
    if (!TAILLES.includes(e.taille as TailleEtape)) ko(`étape ${i + 1} : taille « ${String(e.taille)} » inconnue (${TAILLES.join(', ')})`);
    const pieces = (e.pieces === undefined ? [] : liste(e.pieces)) ?? ko(`étape ${i + 1} : « pieces » doit être une liste de chemins`);
    const chemins = pieces.map((p) => public_(`étape ${i + 1} : pièce`, portable(`étape ${i + 1} : pièce`, remplir(p, v))));
    for (const [j, c] of chemins.entries()) if (!existsSync(c)) ko(`étape ${i + 1} : pièce « ${pieces[j]} » absente`);
    const refs = (e.references_depot === undefined ? [] : liste(e.references_depot)) ?? ko(`étape ${i + 1} : « references_depot » doit être une liste`);
    for (const x of refs) if (isAbsolute(x) || x.split('/').includes('..')) ko(`étape ${i + 1} : référence « ${x} » hors du dépôt`);
    return { k: i + 1, lot: e.lot as string, demande: dem, pieces: chemins, references_depot: refs, taille: e.taille as TailleEtape };
  });
  for (const e of etapes) e.texte = portable(`étape ${e.k} : la demande`, remplir(readFileSync(e.demande, 'utf8'), v)); // le bras lit le chemin réel de la pièce
  for (const e of etapes) { // un bras ouvre ce que sa demande cite ; hors des pièces permises, le détecteur de fuites en compte une
    const avant = etapes.slice(0, e.k), hors = citations(e.texte ?? '', dir, dirname(e.demande), racine).find(([, c]) => !avant.some((x) => [dirname(x.demande), ...x.pieces].some((p) => c === p || c.startsWith(`${p}/`))));
    if (hors) ko(`étape ${e.k} : la demande cite « ${hors[0]} », hors des pièces de son étape et des étapes d'avant ; pièces permises : ${avant.flatMap((x) => x.pieces).map((p) => relative(dir, p)).join(', ') || 'aucune'} (la déclarer dans « pieces » de sequence.yaml, ou corriger le chemin)`); }

  const s = lire(join(secrets, 'sequence-secrets.yaml'));
  const fichiers = (ou: string, v: unknown, cmd: unknown): Cache => {
    const l = liste(v) ?? ko(`${ou} : « fichiers » doit être une liste`);
    if (!texte(cmd)) ko(`${ou} : « commande » manquante`);
    if (!l.length) ko(`${ou} : « fichiers » vide (rien à mesurer)`);
    const chemins = l.map((f) => { const c = abs(secrets, f); return dedans(secrets, c) ? c : ko(`${ou} : fichier caché « ${f} » sort du dossier des secrets`); });
    for (const [j, c] of chemins.entries()) if (!existsSync(c)) ko(`${ou} : fichier caché « ${l[j]} » absent`);
    return { fichiers: chemins, commande: cmd as string };
  };
  const bruts = (s.caches ?? {}) as Record<string, Obj>;
  const caches: Record<number, Cache> = Object.fromEntries(etapes.map((e) => {
    const c = bruts[String(e.k)] ?? ko(`caches : étape ${e.k} sans tests cachés`); return [e.k, fichiers(`caches ${e.k}`, c.fichiers, c.commande)]; }));
  for (const k of Object.keys(bruts)) if (!etapes.some((e) => String(e.k) === k)) ko(`caches : clé « ${k} » hors des étapes 1..${etapes.length}`);
  const r = (s.regression as Obj | undefined) ?? ko('champ « regression » manquant'), a = r.a_partir_de;
  if (!Number.isInteger(a) || (a as number) < 1 || (a as number) > etapes.length) ko(`regression : « a_partir_de » doit être entre 1 et ${etapes.length}`);
  const reg = fichiers('regression', r.fichiers, r.commande);
  const so = ('sorties' in s ? s.sorties : {}) as Record<string, unknown>; // m5 : présente, nulle ou d'un autre type = refusée
  if (!so || typeof so !== 'object' || Array.isArray(so)) ko('« sorties » doit associer une étape à une liste de sorties');
  for (const k of Object.keys(so)) if (!etapes.some((e) => String(e.k) === k)) ko(`sorties : clé « ${k} » hors des étapes 1..${etapes.length}`);
  const sorties = etapes.flatMap((e) => (so[e.k] === undefined ? [] : liste(so[e.k])?.length ? liste(so[e.k])! : ko(`sorties ${e.k} : liste de textes non vides attendue`)).map((sortie) => ({ k: e.k, sortie })));
  const mesure = join(secrets, 'mesure.md'); // B1 : le juge lance l'app des copies comme le dit sa section Écran (sinon `npm start` peut viser la prod)
  if (sorties.length && !(existsSync(mesure) && /^#+ .*Écran/m.test(readFileSync(mesure, 'utf8')))) ko(`sorties déclarées : ${mesure} avec une section « Écran » (titre) requis, pour lancer l'app des copies`);
  const ref = exigerReference(referenceDeclaree(sorties.length, source, y.base as string, s.reference, epingle), ko); // L1089 : sha résolu une fois par passage
  return { id, dir, secrets, ecran, ...ref, projet: y.projet as string, source, base: y.base as string,
    install: y.install as string, tests: y.tests as string, visible: y.visible === true, suite_projet: { vitest_json: sp.vitest_json as string, build: sp.build as string, portee }, etapes, caches, regression: { a_partir_de: a as number, ...reg }, sorties };
}
