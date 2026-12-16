/**
 * `cadence release` écrit elle-même les formes de la version qui manquent à docs/whats-new.md, tirées des entrées de la
 * section de version (les fragments de changelog.d/ assemblés, plus ce que [Unreleased] portait) : la ligne de « In two lines »
 * (≤ 240 caractères) et le paragraphe long en tête de « Version by version ». Sans cela, une publication s'arrête
 * sur ces deux formes absentes, et un agent doit les écrire. Une forme déjà présente dans le fichier, même mal
 * placée, n'est jamais réécrite ni doublée : la vérification la signale comme avant.
 */

import { posix } from 'node:path';

/** Longueur maximale (en caractères) de la ligne d'une version dans la liste courte de docs/whats-new.md. */
export const SHORT_LINE_MAX = 240;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Les entrées d'un corps de section Keep a Changelog : chaque puce `- …`, ses lignes de suite jointes par une espace. */
export function changelogEntries(body: string): string[] {
  const entries: string[] = [];
  let current: string | null = null;
  const close = () => {
    if (current !== null && current.trim() !== '') entries.push(current.trim());
    current = null;
  };
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    if (/^#{1,6}\s/.test(line) || line.trim() === '') close();
    else if (/^[-*]\s+/.test(line)) {
      close();
      current = line.replace(/^[-*]\s+/, '');
    } else if (current !== null) current += ` ${line.trim()}`;
  }
  close();
  return entries;
}

/**
 * Les liens relatifs d'une entrée du CHANGELOG réécrits pour docs/whats-new.md : la cible est résolue depuis la racine (où le CHANGELOG se
 * lit), puis rendue relative à docs/. Une cible qui sort de la racine a été écrite depuis le fragment (changelog.d/<lot>.md : `../docs/x.md`)
 * et se résout depuis changelog.d/ — L1106 : la 3.1.0 en tirait `../../docs/qualite.md`. Une cible qui sort encore du dépôt reste telle quelle :
 * le contrôle des liens d'avant le rejeu de la CI la signale. URL, ancre seule et chemin absolu : inchangés. Un titre entre guillemets
 * (`[p](docs/x.md "Titre")`, que scripts/check-links.mjs lit aussi) est gardé tel quel (revue L1106).
 */
export function relinkForDocs(text: string): string {
  return relierLiens(text, (cible) => posix.relative('docs', cible) || '.');
}

/**
 * Réécrit chaque lien relatif de `text` (`[x](cible)`, titre entre guillemets gardé) : `vers` reçoit la cible résolue depuis la racine du dépôt —
 * depuis changelog.d/ quand, lue depuis la racine, elle en sortirait (un lien écrit dans un fragment : `deFragment`) — et rend le nouveau chemin,
 * ou null pour garder le lien. URL, ancre seule, chemin absolu et cible qui sort encore du dépôt : inchangés.
 */
export function relierLiens(text: string, vers: (cible: string, deFragment: boolean) => string | null): string {
  return text.replace(/\]\(([^)\s]+)(\s+"[^"]*")?\)/g, (all, target: string, titre: string | undefined) => {
    if (/^([a-z][a-z0-9+.-]*:|#|\/)/i.test(target)) return all;
    const hash = target.indexOf('#');
    const path = hash < 0 ? target : target.slice(0, hash);
    const anchor = hash < 0 ? '' : target.slice(hash);
    const depuisRacine = posix.normalize(path);
    const deFragment = sortDuDepot(depuisRacine);
    const cible = deFragment ? posix.normalize(posix.join('changelog.d', path)) : depuisRacine;
    const nouveau = sortDuDepot(cible) ? null : vers(cible, deFragment);
    return nouveau === null ? all : `](${nouveau}${anchor}${titre ?? ''})`;
  });
}

const sortDuDepot = (p: string) => p === '..' || p.startsWith('../');

type CutKind = 'clause' | 'comma' | 'space';
interface Cut { at: number; kind: CutKind }

/** La coupure que permet le caractère `i` hors code et hors (…), […], « … » : null quand il n'en permet aucune. */
function cutAt(text: string, i: number): Cut | null {
  const c = text[i];
  const next = text[i + 1];
  if (c === '(' && text[i - 1] === ' ') return { at: i - 1, kind: 'clause' };
  if ((c === ';' || c === '.') && (next === ' ' || next === undefined)) return { at: i, kind: 'clause' };
  if (c === ' ') return { at: i, kind: next === '—' ? 'clause' : 'space' };
  if (c === ',' && next === ' ') return { at: i, kind: 'comma' };
  return null;
}

/**
 * Les positions où le texte peut être coupé, hors code (`…`), lien ([…](…)), parenthèses et guillemets « … » :
 * `clause` avant « ( », « ; », « . », « — » (fin de la proposition de tête), `comma` avant « , », `space` avant une espace.
 */
function cuts(text: string): Cut[] {
  const out: Cut[] = [];
  let code = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '`') code = !code;
    if (code) continue;
    const cut = depth === 0 ? cutAt(text, i) : null;
    if (cut) out.push(cut);
    if ('([«'.includes(c)) depth++;
    else if (')]»'.includes(c)) depth = Math.max(0, depth - 1);
  }
  return out;
}

const tidy = (s: string) => s.replace(/[\s,;:.—]+$/, '');

/** La proposition de tête d'une entrée : jusqu'à la première fin de proposition hors code, lien, parenthèses et guillemets. */
export function entryHead(entry: string): string {
  const first = cuts(entry).find((c) => c.kind === 'clause');
  return tidy(first ? entry.slice(0, first.at) : entry);
}

/** Coupe une tête trop longue à la dernière virgule, sinon à la dernière espace, qui tient dans `room` (points de suspension compris). */
function shorten(head: string, room: number): string | null {
  const fits = cuts(head).filter((c) => c.at + 1 <= room);
  const at = [...fits].reverse().find((c) => c.kind === 'comma') ?? [...fits].reverse().find((c) => c.kind === 'space');
  if (!at) return null;
  const cut = tidy(head.slice(0, at.at));
  return cut === '' ? null : `${cut}…`;
}

/**
 * La ligne de « In two lines » : les têtes des entrées, dans l'ordre de la section, chacune gardée si elle tient encore dans les
 * 240 caractères (une tête trop longue est sautée, les suivantes sont essayées) ; la première tête, seule trop longue, est coupée.
 */
export function shortLine(version: string, entries: string[]): string | null {
  const prefix = `- **${version}**: `;
  const heads = entries.map((e) => relinkForDocs(entryHead(e))).filter((h) => h !== '');
  const kept: string[] = [];
  for (const h of heads) {
    if (`${prefix}${[...kept, h].join('; ')}.`.length <= SHORT_LINE_MAX) kept.push(h);
    else if (kept.length === 0) {
      const cut = shorten(h, SHORT_LINE_MAX - prefix.length - 1);
      if (cut) {
        kept.push(cut);
        break;
      }
    }
  }
  if (kept.length === 0) return null;
  const line = `${prefix}${kept.join('; ')}`;
  return line.endsWith('…') ? line : `${line}.`;
}

/**
 * Longueur maximale (en caractères) du paragraphe long que la commande écrit (L1106 : celui de la 3.1.0 en faisait 86 533, toutes les entrées
 * recopiées). Les paragraphes déjà écrits, à la main ou avant, ne sont pas relus contre cette borne.
 */
export const LONG_PARAGRAPH_MAX = 8000;

const CHANGELOG_LINK = '[CHANGELOG.md](../CHANGELOG.md)';
const closed = (e: string) => (/[.!?…]$/.test(e) ? e : `${e}.`);
const renvoi = (omises: number) => (omises > 0
  ? ` ${omises} more ${omises > 1 ? 'entries' : 'entry'} in ${CHANGELOG_LINK}.`
  : ` The full entries are in ${CHANGELOG_LINK}.`);

/**
 * Le paragraphe long : les entrées, dans l'ordre de la section, en une ligne, chacune close par un point. Au-delà de LONG_PARAGRAPH_MAX : la
 * proposition de tête de chaque entrée tant qu'elle tient — à la première qui ne tient pas, elle et les suivantes sont omises (revue L1106 : une
 * entrée plus loin n'en prend jamais la place) ; une première tête trop longue seule est coupée à une virgule ou une espace, finie par « … » —,
 * puis, dans l'ordre, une tête remplacée par son entrée entière quand la place le permet ; un renvoi au CHANGELOG clôt alors le paragraphe.
 */
export function longParagraph(version: string, entries: string[]): string | null {
  if (entries.length === 0) return null;
  const prefix = `**${version}**: `;
  const whole = entries.map((e) => closed(relinkForDocs(e).trim()));
  const all = `${prefix}${whole.join(' ')}`;
  if (all.length <= LONG_PARAGRAPH_MAX) return all;
  // la place du renvoi, le plus long des deux (« N more entries » ou « The full entries »), réservée d'avance
  const room = LONG_PARAGRAPH_MAX - Math.max(renvoi(entries.length).length, renvoi(0).length);
  // d'abord la tête de chaque entrée, dans l'ordre, tant qu'elle tient ; puis, dans l'ordre, une tête remplacée par l'entrée entière si elle tient
  const heads = entries.map((e) => relinkForDocs(entryHead(e))).map((h) => (h === '' ? '' : closed(h)));
  const parts: (string | null)[] = entries.map(() => null);
  let length = prefix.length;
  const fits = (more: number) => length + more <= room;
  for (const [i, h] of heads.entries()) {
    const tete = i === 0 && h !== '' && !fits(h.length + 1) ? shorten(h, room - length - 1) : h;
    if (tete === null || tete === '' || !fits(tete.length + 1)) break;
    parts[i] = tete;
    length += tete.length + 1;
  }
  whole.forEach((w, i) => {
    const now = parts[i];
    if (now === null || now === w || !fits(w.length - now.length)) return;
    parts[i] = w;
    length += w.length - now.length;
  });
  const kept = parts.filter((x): x is string => x !== null);
  const omises = entries.length - kept.length;
  return `${prefix}${[...kept, renvoi(omises).trim()].join(' ')}`;
}

export interface WhatsNewDraft {
  /** Le texte de docs/whats-new.md avec les formes écrites (identique à l'entrée si rien n'est écrit). */
  text: string;
  /** Les formes écrites par la commande, dans l'ordre : « ligne de « In two lines » », « paragraphe long ». */
  written: string[];
}

/**
 * Écrit dans docs/whats-new.md les formes de `version` qui n'y sont nulle part, à leur place : la ligne en tête de la liste de
 * « In two lines », le paragraphe juste après l'introduction de « Version by version ». Une forme déjà présente (même mal placée,
 * même dans l'autre section), une section absente ou une section de version sans entrée : rien n'est écrit pour cette forme.
 */
export function draftWhatsNew(text: string, version: string, body: string): WhatsNewDraft {
  const entries = changelogEntries(body);
  const lines = text.split('\n');
  const v = esc(version);
  const hasShort = lines.some((l) => new RegExp(`^- \\*\\*${v}\\*\\*`).test(l));
  const hasLong = lines.some((l) => new RegExp(`^\\*\\*${v}\\*\\*:`).test(l));
  const long = hasLong ? null : longParagraph(version, entries);
  const wroteLong = long !== null && insertLong(lines, long);
  const short = hasShort ? null : shortLine(version, entries);
  const wroteShort = short !== null && insertShort(lines, short);
  const written = [...(wroteShort ? ['ligne de « In two lines »'] : []), ...(wroteLong ? ['paragraphe long'] : [])];
  return { text: lines.join('\n'), written };
}

/** Une ligne qui ouvre le paragraphe long d'une version (`**x.y.z**:`) : jamais une ligne de l'introduction. */
export const LONG_PARAGRAPH = /^\*\*(\d+\.\d+\.\d+)\*\*:/;
const IN_TWO_LINES = /^##\s+In two lines\s*$/;
const VERSION_BY_VERSION = /^##\s+Version by version\s*$/;

/**
 * La structure que la commande sait remplir — « ## In two lines » puis « ## Version by version », une fois chacun. Rend
 * l'écart en une phrase, ou null ; la commande le refuse avant tout écrit plutôt que d'écrire au mauvais endroit.
 */
export function whatsNewStructureIssue(text: string): string | null {
  const lines = text.split('\n');
  const at = (re: RegExp) => lines.flatMap((l, i) => (re.test(l) ? [i] : []));
  const short = at(IN_TWO_LINES);
  const long = at(VERSION_BY_VERSION);
  for (const [name, hits] of [['## In two lines', short], ['## Version by version', long]] as const) {
    if (hits.length === 0) return `titre « ${name} » introuvable`;
    if (hits.length > 1) return `titre « ${name} » présent ${hits.length} fois (lignes ${hits.map((i) => i + 1).join(', ')})`;
  }
  if (long[0] < short[0]) return `« ## Version by version » (ligne ${long[0] + 1}) avant « ## In two lines » (ligne ${short[0] + 1})`;
  return null;
}

/**
 * Le paragraphe long en tête des paragraphes de version de « Version by version » : avant le premier `**x.y.z**:`, l'introduction
 * (tout ce qui précède, sur un ou plusieurs paragraphes, ou rien) restant au-dessus ; à la fin de la section quand elle n'a encore
 * aucune version. Faux sans cette section. Sans introduction, l'ancien premier paragraphe n'est plus pris pour elle.
 */
function insertLong(lines: string[], long: string): boolean {
  const heading = lines.findIndex((l) => VERSION_BY_VERSION.test(l));
  if (heading < 0) return false;
  const next = lines.findIndex((l, i) => i > heading && /^##\s/.test(l));
  const end = next < 0 ? lines.length : next;
  const first = lines.findIndex((l, i) => i > heading && i < end && LONG_PARAGRAPH.test(l));
  if (first >= 0) {
    lines.splice(first, 0, long, '');
    return true;
  }
  let last = end - 1;
  while (last > heading && lines[last].trim() === '') last--;
  lines.splice(last + 1, 0, '', long);
  return true;
}

/** La ligne en tête de la liste de « In two lines » (sous son titre si la liste est vide) ; faux sans cette section. */
function insertShort(lines: string[], short: string): boolean {
  const heading = lines.findIndex((l) => /^##\s+In two lines\s*$/.test(l));
  if (heading < 0) return false;
  const next = lines.findIndex((l, i) => i > heading && l.startsWith('## '));
  const end = next < 0 ? lines.length : next;
  const first = lines.findIndex((l, i) => i > heading && i < end && /^- \*\*\d+\.\d+\.\d+\*\*/.test(l));
  if (first >= 0) lines.splice(first, 0, short);
  else lines.splice(heading + 1, 0, '', short);
  return true;
}
