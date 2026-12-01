/** Distinct UTF-16 code units: a state and a code unit fold into one map key below 2^53. */
const CODES = 65_536;

/**
 * A fixed set of texts that finds, in one pass over another text, every one of
 * them occurring inside it (an Aho-Corasick automaton over UTF-16 code units,
 * the units `String.prototype.includes` compares). Texts are added with an id;
 * adding after a search rebuilds the links on the next search.
 */
export class TextAutomaton {
  readonly #next = new Map<number, number>();
  readonly #children: number[][] = [[]];
  readonly #fail: number[] = [0];
  readonly #ends: number[][] = [[]];
  /** The nearest state along the fail links that ends an added text, or -1. */
  readonly #nextEnd: number[] = [-1];
  #built = true;

  add(text: string, id: number): void {
    let state = 0;
    for (let offset = 0; offset < text.length; offset += 1) {
      const code = text.charCodeAt(offset);
      let next = this.#next.get(state * CODES + code);
      if (next === undefined) {
        next = this.#fail.length;
        this.#next.set(state * CODES + code, next);
        this.#children[state]?.push(code);
        this.#children.push([]);
        this.#fail.push(0);
        this.#ends.push([]);
        this.#nextEnd.push(-1);
      }
      state = next;
    }
    this.#ends[state]?.push(id);
    this.#built = false;
  }

  /** The id of every added text that occurs in `text`, the text itself included, each once. */
  occurring(text: string): number[] {
    if (!this.#built) this.#build();
    const found = new Set<number>();
    let state = 0;
    for (let offset = 0; offset < text.length; offset += 1) {
      state = this.#step(state, text.charCodeAt(offset));
      let end = this.#ends[state]?.length ? state : (this.#nextEnd[state] ?? -1);
      while (end !== -1) {
        for (const id of this.#ends[end] ?? []) found.add(id);
        end = this.#nextEnd[end] ?? -1;
      }
    }
    return [...found];
  }

  /** Fail links breadth first, so every shallower state's link is final before a deeper one reads it. */
  #build(): void {
    const queue: number[] = [];
    for (const code of this.#children[0] ?? []) {
      const child = this.#next.get(code) ?? 0;
      this.#fail[child] = 0;
      this.#nextEnd[child] = -1;
      queue.push(child);
    }
    for (let head = 0; head < queue.length; head += 1) {
      const state = queue[head] ?? 0;
      for (const code of this.#children[state] ?? []) {
        const child = this.#next.get(state * CODES + code) ?? 0;
        const fallback = this.#step(this.#fail[state] ?? 0, code);
        this.#fail[child] = fallback;
        this.#nextEnd[child] = this.#ends[fallback]?.length ? fallback : (this.#nextEnd[fallback] ?? -1);
        queue.push(child);
      }
    }
    this.#built = true;
  }

  #step(from: number, code: number): number {
    let state = from;
    for (;;) {
      const next = this.#next.get(state * CODES + code);
      if (next !== undefined) return next;
      if (state === 0) return 0;
      state = this.#fail[state] ?? 0;
    }
  }
}
