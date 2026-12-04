/**
 * Items in their order, of which some are taken as they go. Walking what is left
 * never reads a taken item twice.
 */
export class InOrder<Item> {
  readonly #items: readonly Item[];
  /** For each place, the first place from it on that may still be left. */
  readonly #from: number[];

  constructor(items: readonly Item[]) {
    this.#items = items;
    this.#from = Array.from({ length: items.length + 1 }, (_, place) => place);
  }

  /** The first place from `place` on that is left, or nothing. */
  next(place: number): number | undefined {
    let first = place;
    while (this.#from[first] !== first) first = this.#from[first]!;
    for (let at = place; at !== first; ) {
      const after = this.#from[at]!;
      this.#from[at] = first;
      at = after;
    }
    return first < this.#items.length ? first : undefined;
  }

  item(place: number): Item {
    return this.#items[place]!;
  }

  take(place: number): void {
    this.#from[place] = place + 1;
  }

  isLeft(place: number): boolean {
    return this.#from[place] === place;
  }
}
