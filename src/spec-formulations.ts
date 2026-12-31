import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Scalar } from 'yaml';

// L1327, critère 2 : les formulations qui laissent une question au codeur. La liste vit ici et nulle part ailleurs ; `spec.formulations` de
// cadence.yaml la remplace (src/config/spec-keys.ts).

/** Une formulation refusée : le mot cherché ; `ou: 'enonce'`, seulement dans l'énoncé d'une règle (ailleurs, un exemple éclaire). */
export interface Formulation { mot: string; ou?: 'enonce' }

const partout = (...mots: string[]): Formulation[] => mots.map((mot) => ({ mot }));
const dansEnonce = (...mots: string[]): Formulation[] => mots.map((mot) => ({ mot, ou: 'enonce' as const }));

/**
 * La liste par défaut, français et anglais ensemble : une fiche française peut porter « TBD ». Le point final d'une abréviation n'est pas écrit
 * (« etc » trouve aussi « etc. » et « etc… ») ; un mot tout en capitales est cherché tel quel (« TODO », pas le statut « todo »).
 */
export const FORMULATIONS: readonly Formulation[] = Object.freeze([
  ...partout('etc', 'et cetera', 'si besoin', 'au besoin', 'si nécessaire', 'adapté', 'adaptée', 'adaptés', 'adaptées',
    'approprié', 'appropriée', 'appropriés', 'appropriées', 'à voir', 'à définir', 'TODO'),
  ...partout('if needed', 'as needed', 'if necessary', 'suitable', 'appropriate', 'to be decided', 'to be defined', 'TBD'),
  ...dansEnonce('par exemple', 'par ex', 'p. ex', 'p.ex', 'for example', 'for instance', 'e.g'),
]);

/** Une formulation trouvée : sa ligne dans le fichier, où elle est (`R1.enonce`), le mot tel qu'écrit et la valeur entière. */
export interface Trouvee { ligne: number; ou: string; mot: string; valeur: string }

const echappe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Le motif d'une formulation : mots entiers (ni « inadapté », ni l'id « suitable-items »), espaces souples, casse ignorée sauf mot en capitales. */
function motifDe(mot: string): RegExp {
  const net = mot.normalize('NFC').trim(), exact = net === net.toUpperCase() && net !== net.toLowerCase();
  const corps = net.split(/\s+/).map(echappe).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${corps}(?![\\p{L}\\p{N}_]|-\\p{Ll})`, exact ? 'gu' : 'giu');
}

/** Un chemin ou un appel : « /etc/hosts », « src/etc/x », « etc/x.ts » ; « adapté/approprié » n'en est pas un. */
const CHEMIN = /(?<![^\s"'(«[])(?:\.{0,2}\/[^\s"')»\]]+|[^\s"'(«[/]+\/[^\s"')»\]]*[/.][^\s"')»\]]+)/g;
const masque = (m: string): string => m.replace(/[^\n]/g, '¤');
/** Le code entre accents graves et les chemins ne sont pas des formulations : masqués, retours à la ligne gardés (on compte les lignes dessus). */
const aJuger = (t: string): string => t.normalize('NFC').replace(/`[^`]*`/g, masque).replace(CHEMIN, masque);

interface Texte { ou: string; cle: string; dansRegle: boolean; valeur: string; noeud: Scalar }
/** Les valeurs texte du document, dans l'ordre du fichier ; une entrée de liste est nommée par son id (ou son champ), sinon par son rang. */
function textes(source: string, lignes: LineCounter): Texte[] {
  const trouves: Texte[] = [];
  const parcourir = (n: unknown, ou: string, cle: string, dansRegle: boolean): void => {
    if (isScalar(n)) {
      if (typeof n.value === 'string') trouves.push({ ou, cle, dansRegle, valeur: n.value, noeud: n });
    } else if (isMap(n)) {
      for (const p of n.items) {
        const k = String(isScalar(p.key) ? p.key.value : p.key);
        parcourir(p.value, ou ? `${ou}.${k}` : k, k, dansRegle || (!ou && k === 'regles'));
      }
    } else if (isSeq(n)) {
      for (const [i, x] of n.items.entries()) {
        const nom = isMap(x) ? x.get('id') ?? x.get('champ') : undefined;
        parcourir(x, typeof nom === 'string' ? nom : `${ou}[${i + 1}]`, cle, dansRegle);
      }
    }
  };
  parcourir(parseDocument(source, { lineCounter: lignes }).contents, '', '', false);
  return trouves;
}

/** Les textes exacts (à l'écran, titres) et la source citée d'une règle ne se reformulent pas ; la source d'un champ ou d'une donnée se juge. */
const EXACTS = new Set(['message', 'libelle', 'titre']);
const seJuge = (t: Texte, f: Formulation): boolean => !EXACTS.has(t.cle) && !(t.dansRegle && t.cle === 'source')
  && (f.ou !== 'enonce' || (t.dansRegle && t.cle === 'enonce'));

/** La ligne de la `n`-ième occurrence dans le texte brut de la valeur ; à défaut (échappement, césure), la ligne où la valeur commence. */
function ligneDe(source: string, lignes: LineCounter, t: Texte, re: RegExp, n: number): number {
  const [debut, fin] = t.noeud.range ?? [0, 0];
  const brut = aJuger(source.slice(debut, fin)), m = [...brut.matchAll(re)][n];
  return lignes.linePos(debut).line + (m ? brut.slice(0, m.index).split('\n').length - 1 : 0);
}

/** Les formulations de `liste` trouvées dans les valeurs de la fiche `source` (texte YAML), dans l'ordre du fichier. Les commentaires ne sont pas lus. */
export function formulationsDouteuses(source: string, liste: readonly Formulation[] = FORMULATIONS): Trouvee[] {
  const lignes = new LineCounter();
  const motifs = liste.map((f) => ({ f, re: motifDe(f.mot) }));
  return textes(source, lignes).flatMap((t) => {
    const juge = aJuger(t.valeur);
    return motifs.filter(({ f }) => seJuge(t, f)).flatMap(({ re }) => [...juge.matchAll(re)]
      .map((m, n): Trouvee => ({ ligne: ligneDe(source, lignes, t, re, n), ou: t.ou, mot: m[0].replace(/\s+/g, ' '), valeur: t.valeur })));
  }).sort((a, b) => a.ligne - b.ligne);
}

/** Le même défaut dans une autre version de la fiche : même mot, même valeur (une ligne déplacée reste la même). */
export const cleTrouvee = (t: Trouvee): string => JSON.stringify([t.mot.toLowerCase(), t.valeur]);
export const phraseTrouvee = (t: Trouvee): string => `ligne ${t.ligne}, ${t.ou} : « ${t.mot} » laisse une question au codeur — écrire ce qui est attendu`;
