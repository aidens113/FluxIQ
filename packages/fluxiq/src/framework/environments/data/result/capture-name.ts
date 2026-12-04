import { createHash } from "node:crypto";

/** How long a name a capture is kept under may be. */
const LONGEST = 200;

/** How a name told apart by a digest ends, which no name kept as it is may. */
const DIGESTED = /\.sha[0-9a-f]{16}$/u;

/**
 * A name a capture may be kept under, for a name of any text: the same one for
 * the same text, and another for another. A text that is such a name already
 * stands as it is. One that is not (a character it may not hold, too long, or
 * ending as this function ends the others) keeps what it can of itself and is
 * told apart by a digest of the whole.
 */
export function environmentCaptureName(name: string): string {
  const plain = name.replace(/[^A-Za-z0-9._:-]/gu, "_");
  if (plain === name && name.length > 0 && name.length <= LONGEST && !DIGESTED.test(name)) return name;
  const digest = `.sha${createHash("sha256").update(name).digest("hex").slice(0, 16)}`;
  return `${plain.slice(0, LONGEST - digest.length)}${digest}`;
}
