import type { EnvironmentHeldValues } from "./held-values-type.ts";
import { environmentTextPieces, type EnvironmentTextPiece } from "./text-pieces.ts";

type EnvironmentHeldSequence = readonly (readonly string[])[];

/** Where one state of the search leads, and the longest held value that ends at it. */
type State = { next: Map<string, number>; fail: number; longest: number };

/** Where in a text, in its normalised form, held values stand. */
export type EnvironmentHeldSpans = { readonly normalised: string; readonly spans: readonly { readonly from: number; readonly to: number }[] };

/**
 * Finds where held values stand in any of `texts`: every place one is written
 * as a whole run of tokens. A text is split on Unicode letters and digits and
 * case is ignored, so "on" is not found inside "Connection" and "SAVE" is found
 * as "save"; a number is compared as a number (4821 is "4821.00" and "4,821"),
 * and a value of several words is found only as those words in order. One pass
 * over each text whatever is held, and one over the held values that start in
 * any of them, so the work grows with their size and not with the two
 * multiplied.
 *
 * A number is one thing however it is spelled. A spelling that reads as two
 * numbers (`4,821`) stands for both, and for this search so do they for each
 * other: at worst one more number is withheld.
 */
export function environmentHeldSpans(held: EnvironmentHeldValues, texts: readonly string[]): (text: string) => EnvironmentHeldSpans {
  const none = (text: string): EnvironmentHeldSpans => ({ normalised: text, spans: [] });
  if (held.byFirstKey.size === 0) return none;
  const read = new Map([...new Set(texts)].map((text) => [text, environmentTextPieces(text)] as const));
  const same = new SameKeys();
  const inTexts = new Set<string>();
  for (const { pieces } of read.values()) for (const { keys } of pieces) {
    same.join(keys);
    for (const key of keys) inTexts.add(spelled(key));
  }
  const candidates = new Set<EnvironmentHeldSequence>();
  for (const [key, sequences] of held.byFirstKey) {
    if (inTexts.has(spelled(key))) for (const sequence of sequences) if (sequence.every((keys) => keys.length > 0)) candidates.add(sequence);
  }
  for (const sequence of candidates) for (const keys of sequence) same.join(keys);
  const states = searchFor([...candidates].map((sequence) => sequence.map((keys) => same.of(keys[0]!))));
  return (text) => {
    const found = read.get(text);
    return found === undefined ? none(text) : { normalised: found.normalised, spans: spansIn(states, found.pieces, (piece) => same.of(piece.keys[0]!)) };
  };
}

/** The search over every sequence at once: its states, each knowing where to go on from when a token does not follow. */
function searchFor(sequences: readonly (readonly string[])[]): readonly State[] {
  const states: State[] = [{ next: new Map(), fail: 0, longest: 0 }];
  for (const sequence of sequences) {
    let at = 0;
    for (const key of sequence) {
      let to = states[at]!.next.get(key);
      if (to === undefined) {
        to = states.push({ next: new Map(), fail: 0, longest: 0 }) - 1;
        states[at]!.next.set(key, to);
      }
      at = to;
    }
    states[at]!.longest = sequence.length;
  }
  const queue = [...states[0]!.next.values()];
  for (let head = 0; head < queue.length; head += 1) {
    const state = states[queue[head]!]!;
    state.longest = Math.max(state.longest, states[state.fail]!.longest);
    for (const [key, to] of state.next) {
      states[to]!.fail = follow(states, state.fail, key);
      queue.push(to);
    }
  }
  return states;
}

function follow(states: readonly State[], from: number, key: string): number {
  let at = from;
  while (at !== 0 && !states[at]!.next.has(key)) at = states[at]!.fail;
  return states[at]!.next.get(key) ?? 0;
}

/** Every piece a held value covers, neighbours as one span. */
function spansIn(states: readonly State[], pieces: readonly EnvironmentTextPiece[], keyOf: (piece: EnvironmentTextPiece) => string): { from: number; to: number }[] {
  const starts: number[] = [];
  let at = 0;
  pieces.forEach((piece, index) => {
    at = follow(states, at, keyOf(piece));
    starts.push(index + 1 - states[at]!.longest);
  });
  const spans: { from: number; to: number }[] = [];
  let start = pieces.length;
  for (let index = pieces.length - 1; index >= 0; index -= 1) {
    start = Math.min(start, starts[index]!);
    if (start > index) continue;
    const piece = pieces[index]!;
    const last = spans.at(-1);
    if (last !== undefined && (last.from < piece.to || last.from === pieces[index + 1]?.from)) last.from = piece.from;
    else spans.push({ from: piece.from, to: piece.to });
  }
  return spans.reverse();
}

/** A key as it is compared: a final sigma is a sigma, since which one a lower-cased word ends in depends on what follows it. */
function spelled(key: string): string {
  return key.replaceAll("ς", "σ");
}

/** Which keys one token was found to carry together, so each set of them is searched for as one. */
class SameKeys {
  readonly #parent = new Map<string, string>();

  /** The one key a key's set is searched for by. */
  of(key: string): string {
    let top = spelled(key);
    const from = top;
    for (let up = this.#parent.get(top); up !== undefined; up = this.#parent.get(top)) top = up;
    for (let step = from; step !== top;) {
      const up = this.#parent.get(step)!;
      this.#parent.set(step, top);
      step = up;
    }
    return top;
  }

  join(keys: readonly string[]): void {
    for (const key of keys.slice(1)) {
      const [one, other] = [this.of(keys[0]!), this.of(key)];
      if (one !== other) this.#parent.set(other, one);
    }
  }
}
