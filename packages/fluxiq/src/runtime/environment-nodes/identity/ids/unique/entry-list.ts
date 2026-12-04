/** A range of entries, the end left out. */
export type EntryRange = { readonly from: number; readonly to: number };

/**
 * Entries that share something, rising. A visit skips a whole range without
 * reading it, and gone entries are dropped once they are enough of the list, so
 * what is gone is not read again and again.
 */
export class EntryList {
  #entries: number[] = [];

  /** Adds an entry, not below the last one added; the last one again is not added twice. */
  add(entry: number): void {
    if (this.#entries.at(-1) !== entry) this.#entries.push(entry);
  }

  /** How many entries a visit reads at most. */
  cost(skip: EntryRange): number {
    if (skip.from === skip.to) return this.#entries.length;
    return this.#entries.length - (this.#at(skip.to) - this.#at(skip.from));
  }

  /** Visits each entry outside `skip` that is not gone, until `found` says to stop. */
  visit(skip: EntryRange, gone: (entry: number) => boolean, found: (entry: number) => boolean): void {
    let read = 0;
    for (let index = 0; index < this.#entries.length; index += 1) {
      const entry = this.#entries[index]!;
      if (entry >= skip.from && entry < skip.to) {
        index = this.#at(skip.to) - 1;
        continue;
      }
      if (gone(entry)) read += 1;
      else if (found(entry)) break;
    }
    if (read * 4 > this.#entries.length) this.#entries = this.#entries.filter((entry) => !gone(entry));
  }

  /** The first index whose entry is `entry` or past it. */
  #at(entry: number): number {
    let low = 0;
    let high = this.#entries.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.#entries[middle]! < entry) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
