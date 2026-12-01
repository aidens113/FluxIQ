import type { CandidateHits } from "./hits.ts";
import { TextAutomaton } from "./text-automaton.ts";

/** The longest run of characters indexed: a text this long or shorter is found by its own entry. */
const GRAM = 3;

/**
 * The normalized texts of a column's candidates, indexed so that every
 * candidate whose text contains a given text, or is contained in it, is found
 * without reading the others. Texts inside the given one come from an automaton
 * over every distinct text. Texts holding the given one must hold each of its
 * three-character runs, so only the texts listed under its rarest run are
 * checked; a given text of three characters or fewer is itself a run, and its
 * list is exact.
 */
export class TextContainment {
  readonly #ids = new Map<string, number>();
  readonly #texts: string[] = [];
  readonly #positions: number[][] = [];
  readonly #grams = new Map<string, number[]>();
  readonly #automaton = new TextAutomaton();

  add(position: number, text: string): void {
    let id = this.#ids.get(text);
    if (id === undefined) {
      id = this.#texts.length;
      this.#ids.set(text, id);
      this.#texts.push(text);
      this.#positions.push([]);
      this.#automaton.add(text, id);
      for (const gram of gramsOf(text)) {
        const list = this.#grams.get(gram);
        if (list) list.push(id);
        else this.#grams.set(gram, [id]);
      }
    }
    this.#positions[id]?.push(position);
  }

  /** Every candidate whose text contains `text` or lies inside it; equal texts included. */
  related(text: string): CandidateHits {
    const inside = this.#automaton.occurring(text);
    const holding = this.#holding(text);
    let cost = holding.length;
    for (const id of inside) cost += this.#positions[id]?.length ?? 0;
    return {
      cost,
      visit: (found) => {
        for (const id of inside) for (const position of this.#positions[id] ?? []) found(position);
        for (const id of holding) {
          if (!(this.#texts[id] ?? "").includes(text)) continue;
          for (const position of this.#positions[id] ?? []) found(position);
        }
      }
    };
  }

  /** The texts that could hold `text`: exact for a short one, the rarest run's list (still to be checked) for a longer one. */
  #holding(text: string): readonly number[] {
    if (text.length <= GRAM) return this.#grams.get(text) ?? [];
    let rarest: readonly number[] | undefined;
    for (let offset = 0; offset + GRAM <= text.length; offset += 1) {
      const list = this.#grams.get(text.slice(offset, offset + GRAM));
      if (!list) return [];
      if (!rarest || list.length < rarest.length) rarest = list;
    }
    return rarest ?? [];
  }
}

/** Every distinct run of one to three characters in a text. */
function gramsOf(text: string): Set<string> {
  const grams = new Set<string>();
  for (let length = 1; length <= GRAM; length += 1) {
    for (let offset = 0; offset + length <= text.length; offset += 1) grams.add(text.slice(offset, offset + length));
  }
  return grams;
}
