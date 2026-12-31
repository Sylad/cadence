/**
 * Ce qu'une commande bash joue, sans ce qu'elle cite : le corps de ses heredocs et ses commentaires (L1366). Un « | » ou un « && » y est du texte, pas un
 * pipe ni une condition.
 */

/** Un texte entre guillemets, un caractère échappé, un commentaire, un `<<<`, l'ouverture d'un heredoc et son mot de fin, ou un caractère. */
const PIECE = new RegExp([
  /"(?:\\[\s\S]|[^"\\])*"?/, /'[^']*'?/, /\\[\s\S]/, /(?<![^\s;&|()])#[^\n]*/, /<<</, /<<-?[ \t]*(?:"[^"\n]+"|'[^'\n]+'|\\?[\w.-]+)/, /[\s\S]/,
].map((part) => part.source).join('|'), 'y');

/** La place, dans `command`, de la fin du corps d'un heredoc qui commence en `from` (son mot de fin compris), ou -1 s'il n'est jamais fermé. */
function endOfBody(command: string, from: number, opening: string): number {
  const word = opening.replace(/^<<-?[ \t]*/, '').replace(/["'\\]/g, '');
  let at = from;
  for (const line of command.slice(from).split('\n')) {
    if ((opening.startsWith('<<-') ? line.replace(/^\t+/, '') : line) === word) return at + line.length;
    at += line.length + 1;
  }
  return -1;
}

/** Le texte lu jusqu'à une fin de ligne, continué par des espaces à la place des corps des heredocs ouverts sur cette ligne, l'un après l'autre. */
function skipBodies(command: string, text: string, openings: string[]): string {
  let at = text.length;
  for (const opening of openings) {
    // Le corps d'un second heredoc commence à la ligne d'après le premier.
    const end = endOfBody(command, at > text.length ? at + 1 : at, opening);
    if (end >= 0) at = end;
  }
  return text.padEnd(at, ' ');
}

/** La commande, à longueur égale, où les commentaires et les corps de heredoc sont des espaces : une place y vaut la même place dans la commande. */
export function playedText(command: string): string {
  let text = '';
  let openings: string[] = [];
  while (text.length < command.length) {
    PIECE.lastIndex = text.length;
    const piece = PIECE.exec(command)![0];
    text += piece.startsWith('#') ? ' '.repeat(piece.length) : piece;
    if (/^<<[^<]/.test(piece)) openings.push(piece);
    if (piece !== '\n') continue;
    text = skipBodies(command, text, openings);
    openings = [];
  }
  return text;
}
