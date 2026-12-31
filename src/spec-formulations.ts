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
interface Trouvee { ligne: number; ou: string; mot: string; valeur: string }

const echappe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Le motif d'une formulation : mots entiers (ni « inadapté », ni l'id « suitable-items »), espaces souples, casse ignorée sauf mot en capitales. */
function motifDe(mot: string): RegExp {
  const net = mot.normalize('NFC').trim(), exact = net === net.toUpperCase() && net !== net.toLowerCase();
  const corps = net.split(/\s+/).map(echappe).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${corps}(?![\\p{L}\\p{N}_]|-\\p{Ll})`, exact ? 'gu' : 'giu');
}

/** Un chemin ou un appel : « /etc/hosts », « src/etc/x », « etc/x.ts », ou un fuseau (« Etc/UTC ») ; « adapté/approprié » n'en est pas un. */
const CHEMIN = /(?<![^\s"'(«[])(?:\.{0,2}\/[^\s"')»\]]+|[^\s"'(«[/]+\/[^\s"')»\]]*[/.][^\s"')»\]]+)/g;
const FUSEAU = /\bEtc\/[A-Z][\w+-]*/g;
/** Une énumération, pas un chemin : « couleurs/polices/etc. », « clair/lisible/adapté ». Seul ce qui précède son dernier mot est masqué. */
const FIN_ENUMERATION = /^(?:etc|adaptée?s?|appropriée?s?)(?![\p{L}\d_-]|\.\w)/iu;
/** Un texte cité entre guillemets est exact (un libellé, un titre) : il ne se reformule pas. */
const CITE = /«[^«»]*»|“[^“”]*”|"[^"]*"/g;
const masque = (m: string): string => m.replace(/[^\n]/g, '¤');
function masqueChemin(m: string): string {
  const fin = m.lastIndexOf('/');
  return fin > 0 && !/^[./]/.test(m) && FIN_ENUMERATION.test(m.slice(fin + 1)) ? masque(m.slice(0, fin)) + m.slice(fin) : masque(m);
}
/** Le code entre accents graves, les textes cités et les chemins ne sont pas des formulations : masqués, retours à la ligne gardés (on compte les lignes dessus). */
const aJuger = (t: string): string => t.normalize('NFC').replace(/`[^`]*`/g, masque).replace(CITE, masque).replace(FUSEAU, masque).replace(CHEMIN, masqueChemin);

/** Le nom d'une entrée de liste : son id, sinon son champ. */
function nomEntree(x: unknown): string | null {
  const nom = isMap(x) ? x.get('id') ?? x.get('champ') : null;
  return typeof nom === 'string' ? nom : null;
}

interface Texte { ou: string; cle: string; dansRegle: boolean; valeur: string; noeud: Scalar }
/** Les valeurs texte du document, dans l'ordre du fichier ; une entrée de liste est nommée par son id (ou son champ), sinon par son rang. */
function textes(n: unknown, ou = '', cle = '', dansRegle = false): Texte[] {
  if (isScalar(n)) return typeof n.value === 'string' ? [{ ou, cle, dansRegle, valeur: n.value, noeud: n }] : [];
  if (isMap(n)) {
    return n.items.flatMap((p) => {
      const k = String(isScalar(p.key) ? p.key.value : p.key);
      return textes(p.value, ou ? `${ou}.${k}` : k, k, dansRegle || (!ou && k === 'regles'));
    });
  }
  return isSeq(n) ? n.items.flatMap((x, i) => textes(x, nomEntree(x) ?? `${ou}[${i + 1}]`, cle, dansRegle)) : [];
}

/** Les textes exacts (à l'écran, titres), les titres de tests et la source citée d'une règle ne se reformulent pas ; la source d'un champ ou d'une donnée se juge. */
const EXACTS = new Set(['message', 'libelle', 'titre']);
const seJuge = (t: Texte, f: Formulation): boolean => !EXACTS.has(t.cle) && !(t.dansRegle && (t.cle === 'source' || t.cle === 'tests'))
  && (f.ou !== 'enonce' || (t.dansRegle && t.cle === 'enonce'));

/** La ligne de la `n`-ième occurrence dans le texte brut de la valeur ; à défaut (échappement, césure), la ligne où la valeur commence. */
function ligneDe(source: string, lignes: LineCounter, t: Texte, re: RegExp, n: number): number {
  const [debut, fin] = t.noeud.range ?? [0, 0];
  const brut = aJuger(source.slice(debut, fin).replace(/^"([\s\S]*)"$/, '¤$1¤')), // les guillemets YAML ne citent rien
     m = [...brut.matchAll(re)][n];
  return lignes.linePos(debut).line + (m ? brut.slice(0, m.index).split('\n').length - 1 : 0);
}

/** Les formulations de `liste` trouvées dans les valeurs de la fiche `source` (texte YAML), dans l'ordre du fichier. Les commentaires ne sont pas lus. */
export function formulationsDouteuses(source: string, liste: readonly Formulation[] = FORMULATIONS): Trouvee[] {
  const lignes = new LineCounter();
  const motifs = liste.map((f) => ({ f, re: motifDe(f.mot) }));
  return textes(parseDocument(source, { lineCounter: lignes }).contents).flatMap((t) => {
    const juge = aJuger(t.valeur);
    return motifs.filter(({ f }) => seJuge(t, f)).flatMap(({ re }) => [...juge.matchAll(re)]
      .map((m, n): Trouvee => ({ ligne: ligneDe(source, lignes, t, re, n), ou: t.ou, mot: m[0].replace(/\s+/g, ' '), valeur: t.valeur })));
  }).sort((a, b) => a.ligne - b.ligne);
}

/** Le même défaut dans une autre version de la fiche : même mot, même valeur (une ligne déplacée reste la même). */
export const cleTrouvee = (t: Trouvee): string => JSON.stringify([t.mot.toLowerCase(), t.valeur]);
export const phraseTrouvee = (t: Trouvee): string => `ligne ${t.ligne}, ${t.ou} : « ${t.mot} » laisse une question au codeur — écrire ce qui est attendu`;
