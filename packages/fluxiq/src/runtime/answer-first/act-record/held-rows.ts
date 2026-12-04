// Every row an act record holds and every read each was in, stored once and kept current as each read comes
// (`./row-ties.ts` says what the rows are for, `./same-row.ts` what is read of them).
//
// **A read is the set of rows it returned, stored once.** The same list read again is the same set: only that it was
// read again is added. Two reads of one set say the same of which rows are two and which is which, so what is asked of
// the reads is asked of the sets, and reading one list a thousand times costs each answer nothing.
//
// A row is never changed in place: a read that says more of it replaces it, so what is worked out from a row stands for
// as long as that row is the one held.

import type { AutomationStudioAttemptActNotedRead, AutomationStudioAttemptActNotedRow } from "./contracts.ts";
import { automationStudioAttemptActDigest } from "./identity/index.ts";

export class AutomationStudioAttemptActHeldRows {
  private readonly held = new Map<string, AutomationStudioAttemptActNotedRow>();
  /** Where each row is in the order they are held. */
  private readonly places = new Map<string, number>();
  private readonly lists: Array<{ rows: string[]; reads: number[] }> = [];
  private readonly listOf = new Map<string, number>();
  private readonly listsOf = new Map<string, number[]>();
  private readonly byHandle = new Map<string, Set<string>>();
  private readonly byPath = new Map<string, Set<string>>();
  private lastRead = 0;
  private newest: number | undefined;
  /** Worked out from the rows and lists alone, and from those and which list was read last. */
  private readonly worked = new Map<string, unknown>();
  private readonly workedInOrder = new Map<string, unknown>();

  constructor(rows: readonly AutomationStudioAttemptActNotedRow[] = [], reads: readonly AutomationStudioAttemptActNotedRead[] = []) {
    for (const row of rows) this.put(row);
    for (const read of reads) {
      const list = read.rows.flatMap((index) => rows[index]?.row ?? []);
      if (list.length > 0 && read.reads.length > 0) this.addList(list, [...read.reads]);
    }
    this.lists.forEach((list, index) => {
      const last = list.reads.at(-1)!;
      if (last < this.lastRead) return;
      this.lastRead = last;
      this.newest = index;
    });
  }

  get size(): number {
    return this.held.size;
  }

  rows(): IterableIterator<AutomationStudioAttemptActNotedRow> {
    return this.held.values();
  }

  row(id: string): AutomationStudioAttemptActNotedRow | undefined {
    return this.held.get(id);
  }

  /** Those of `ids` that are held, each once, in the order they are held. */
  among(ids: Iterable<string>): AutomationStudioAttemptActNotedRow[] {
    return [...new Set(ids)].flatMap((id) => this.held.get(id) ?? []).sort((left, right) => this.places.get(left.row)! - this.places.get(right.row)!);
  }

  /** Holds a row, or what a new reading of it adds (`merge`). */
  hold(noted: AutomationStudioAttemptActNotedRow, merge: (known: AutomationStudioAttemptActNotedRow, noted: AutomationStudioAttemptActNotedRow) => AutomationStudioAttemptActNotedRow): void {
    const known = this.held.get(noted.row);
    const next = known ? merge(known, noted) : noted;
    if (next !== known) this.put(next);
  }

  /** Counts one read of these rows. */
  noteRead(rows: readonly string[]): void {
    const distinct = [...new Set(rows)];
    if (distinct.length === 0) return;
    this.lastRead += 1;
    const known = this.listOf.get(listKey(distinct));
    if (known === undefined) this.newest = this.addList(distinct, [this.lastRead]);
    else {
      this.lists[known]!.reads.push(this.lastRead);
      if (this.newest !== known) this.workedInOrder.clear();
      this.newest = known;
    }
  }

  /** The lists a row was read in, none for a row only an act or a run carried. */
  readIn(row: string): readonly number[] {
    return this.listsOf.get(row) ?? [];
  }

  /** The list of those a row was read in that was read last. */
  lastReadIn(row: string): number | undefined {
    let last: number | undefined;
    for (const list of this.readIn(row)) if (last === undefined || this.lists[list]!.reads.at(-1)! > this.lists[last]!.reads.at(-1)!) last = list;
    return last;
  }

  /** How many different lists were read. */
  get listCount(): number {
    return this.lists.length;
  }

  rowsOf(list: number): AutomationStudioAttemptActNotedRow[] {
    return this.working(`rows:${list}`, () => this.among(this.lists[list]!.rows));
  }

  /** The rows of the newest read, in the order they are held. */
  newestRead(): string[] {
    return this.newest === undefined ? [] : this.rowsOf(this.newest).map((row) => row.row);
  }

  ofHandle(handle: string): string[] {
    return this.among(this.byHandle.get(handle) ?? []).map((row) => row.row);
  }

  ofPath(path: string): string[] {
    return this.among(this.byPath.get(path) ?? []).map((row) => row.row);
  }

  /** What was worked out under `key`, worked out again only once a row or a list has changed, or, for what rests on it (`inOrder`), another list was read last. */
  working<T>(key: string, work: () => T, inOrder = false): T {
    const worked = inOrder ? this.workedInOrder : this.worked;
    if (!worked.has(key)) worked.set(key, work());
    return worked.get(key) as T;
  }

  data(): { rows: AutomationStudioAttemptActNotedRow[]; reads: AutomationStudioAttemptActNotedRead[] } {
    return { rows: [...this.held.values()], reads: this.lists.map((list) => ({ rows: list.rows.map((row) => this.places.get(row)!), reads: [...list.reads] })) };
  }

  private put(row: AutomationStudioAttemptActNotedRow): void {
    if (!this.places.has(row.row)) this.places.set(row.row, this.places.size);
    this.held.set(row.row, row);
    for (const handle of row.handles) addTo(this.byHandle, handle, row.row);
    for (const path of row.paths) addTo(this.byPath, path, row.row);
    this.changed();
  }

  private addList(rows: string[], reads: number[]): number {
    const key = listKey(rows);
    const known = this.listOf.get(key);
    if (known !== undefined) {
      this.lists[known]!.reads = [...this.lists[known]!.reads, ...reads].sort((left, right) => left - right);
      return known;
    }
    const list = this.lists.push({ rows, reads }) - 1;
    this.listOf.set(key, list);
    for (const row of rows) {
      const lists = this.listsOf.get(row);
      if (lists) lists.push(list);
      else this.listsOf.set(row, [list]);
    }
    this.changed();
    return list;
  }

  private changed(): void {
    this.worked.clear();
    this.workedInOrder.clear();
  }
}

function listKey(rows: readonly string[]): string {
  return automationStudioAttemptActDigest([...rows].sort().join(" "));
}

function addTo(index: Map<string, Set<string>>, key: string, row: string): void {
  const rows = index.get(key);
  if (rows) rows.add(row);
  else index.set(key, new Set([row]));
}
