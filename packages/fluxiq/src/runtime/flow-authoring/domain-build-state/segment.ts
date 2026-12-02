import { createHash } from "node:crypto";

// One path segment per domain, build or key, so that each value is a record of
// its own (`./store.ts`, t1124).
//
// **Never two names in one segment.** A domain id, build id or key may hold
// upper-case letters, `.`, `:` and `_` (`./formats.ts`). The folding Core's
// other stores use (`safeSegment`) lower-cases and replaces those, so `Shelf`
// and `shelf`, or `a:b` and `a_b`, would name one file -- and on a file system
// that ignores case they would anyway. A record that two names share is a value
// one of them overwrites. So every character that folding or a file system
// could merge is written out: an upper-case letter as `_` and its lower case,
// `.` as `_0`, `:` as `_1` and `_` as `_2`. Lower-case letters, digits and `-`
// stand for themselves. The result holds only `[a-z0-9_-]`, never a `.` (so no
// segment is a hidden, relative or trailing-dot name), and no two names give
// the same one.
//
// **Short enough for any file system.** A name whose written form passes
// `READABLE` characters is named instead by `_3` and the first 32 hex digits of
// its SHA-256. `_3` is never written for a character, so a hashed segment never
// equals a written one. Every record also carries its own names in full, and a
// record whose names differ from the ones asked for is refused rather than read
// (`./record.ts`), so a hash two names shared would show as a refusal, never as
// one name's value read for the other's.

/** The longest written form kept readable; a longer one is hashed (header). */
const READABLE = 48;

/** The segment that names `name` and no other (header). */
export function automationStudioDomainBuildStateSegment(name: string): string {
  let written = "";
  for (const character of name) {
    if (/[a-z0-9-]/u.test(character)) written += character;
    else if (/[A-Z]/u.test(character)) written += `_${character.toLowerCase()}`;
    else if (character === ".") written += "_0";
    else if (character === ":") written += "_1";
    else if (character === "_") written += "_2";
    else throw new Error(`domain_build_state.segment_unwritable: a name outside the build state's formats reached its layout`);
  }
  if (written.length <= READABLE) return written;
  return `_3${createHash("sha256").update(name, "utf8").digest("hex").slice(0, 32)}`;
}
