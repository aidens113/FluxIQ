// What a run has been shown, kept to answer one question: was this name in it?
//
// **Each piece of text is kept once.** A look at a page is one long string, and the next look at it is nearly the same
// one. A text is cut where its own words say to (`pieces`), so the same words are the same piece wherever they stand,
// and a look that changed one line adds the pieces around that line. What is kept is what was shown, not how often.
//
// **The answer is the one the whole texts would give.** Every text is one piece after another, and every pair that
// stood together is kept, so a name that begins in one piece and ends in the next is found. No piece but a text's last
// is shorter than `SHORTEST`, so a name up to that long lies in one piece or across one pair; a longer one is looked for
// in each text put together again. Nothing is ever forgotten: the run owns this, through its gate, and it ends with it.

/** No piece but a text's last is shorter than this, so no name up to this long crosses two cuts. */
const SHORTEST = 512;
/** A piece is cut here whatever it says; only where a text never says to. */
const LONGEST = 8_192;
/** One place in this many is a cut, so pieces run about this long past the shortest. */
const CUT_MASK = 0x1ff;

export class AutomationStudioActionPermissionShownText {
  private readonly pieces = new Map<string, number>();
  private readonly pieceOf: string[] = [];
  /** Pairs of pieces that stood together, as `first * 2^26 + second`. */
  private readonly pairs = new Set<number>();
  /** Each distinct text of more than one piece, as its pieces in order. */
  private readonly texts = new Set<string>();

  /** Records a text, its spaces and line breaks read as single spaces. */
  note(text: string): void {
    const shown = text.replace(/\s+/gu, " ").trim();
    if (!shown) return;
    const order = cut(shown).map((piece) => this.piece(piece));
    if (order.length === 1) return;
    for (let index = 1; index < order.length; index += 1) this.pairs.add(order[index - 1]! * 0x4000000 + order[index]!);
    this.texts.add(order.join(" "));
  }

  /** Whether `name` stood in any text noted. */
  holds(name: string): boolean {
    if (this.pieces.has(name)) return true;
    for (const piece of this.pieceOf) if (piece.includes(name)) return true;
    if (name.length > SHORTEST) {
      for (const text of this.texts) if (text.split(" ").map((id) => this.pieceOf[Number(id)]!).join("").includes(name)) return true;
      return false;
    }
    const reach = name.length - 1;
    if (reach < 1) return false;
    for (const pair of this.pairs) {
      const second = pair % 0x4000000;
      const before = this.pieceOf[(pair - second) / 0x4000000]!;
      if (`${before.slice(-reach)}${this.pieceOf[second]!.slice(0, reach)}`.includes(name)) return true;
    }
    return false;
  }

  /** How many characters are kept: every piece once. */
  get keptChars(): number {
    return this.pieceOf.reduce((total, piece) => total + piece.length, 0);
  }

  private piece(text: string): number {
    const known = this.pieces.get(text);
    if (known !== undefined) return known;
    // A slice of a long text holds the whole of it; a copy holds itself.
    const kept = Buffer.from(text, "utf16le").toString("utf16le");
    const id = this.pieceOf.length;
    this.pieceOf.push(kept);
    this.pieces.set(kept, id);
    return id;
  }
}

/** `text` cut where its own words say to: a mark over the characters just before each place, so it does not move when what comes earlier changes. */
function cut(text: string): string[] {
  if (text.length <= SHORTEST) return [text];
  const pieces: string[] = [];
  let start = 0;
  let mark = 0;
  for (let index = 0; index < text.length; index += 1) {
    // Only the last 32 characters weigh in a 32-bit mark doubled at each.
    mark = ((mark << 1) + Math.imul(text.charCodeAt(index) + 1, 0x9e3779b1)) | 0;
    const run = index + 1 - start;
    if (run < SHORTEST || (((mark >>> 12) & CUT_MASK) !== 0 && run < LONGEST)) continue;
    pieces.push(text.slice(start, index + 1));
    start = index + 1;
  }
  if (start < text.length) pieces.push(text.slice(start));
  return pieces;
}
