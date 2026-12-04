// Whether two rows are one row, whatever shape each reached the record in: the one rule (plan
// D2, D6; t869 and t870 merged, `docs/working/answer-first-plan/reports/attempt-road/same-row-merge.md`).
//
// **Why.** A row's identity is a digest of its own fields, so it holds only while the row reads
// the same. A by-hand read, a walker's pass and a Flow's For Each each hold a row differently:
// columns renamed or dropped, a field cut short or derived, a field the first read had not, an
// address written whole, or simply the first press having changed the row. Each is a new digest,
// and that row is pressed again. The rule leans one way: a row wrongly held done is left out and
// told, which a judge's no brings back; a row wrongly held not done is an act done twice.
//
// **The rule, on hashed words alone, whatever a column is called.**
//
//   1. Two rows of one read are never one row: the list itself says they are two.
//   2. A value must tie them. A bare number or a date ties nothing, since different rows share
//      those all the time; a word with a letter, a long id or an address does.
//   3. Where a read has shown either row, that list decides, per earlier read: the row that fits
//      best is that row, and rows that fit equally all are. A kept value may differ here, because
//      the row it came from is already told from the rest of its list, and the press may have
//      changed it. A fit is a field a row can be told by, whole enough, found in the other row's
//      words, or a shared address. A field more than one row of a read holds ("Pending" on every
//      row) tells no row from another, unless the row has nothing else, or the other has: a row
//      all of whose values lie in this one may be this one, whatever this one's list shares. (A row
//      saying only its control's own name is held as no row at all, `./record.ts`.) A row
//      that fits nothing in an earlier list can still be found by elimination, since two rows of a
//      list are never one: rows of both lists that plainly match are set aside, and a row left over in the later list
//      is any row left over in the earlier one with most of its words the same. Where more than one
//      is left over, nothing can say which is which, so all of them are held: the answer is "cannot
//      tell", and a lasting act is refused on it rather than guessed.
//   4. Where no read has shown either (two rows only an act or a run carried), there is no list to
//      choose among, so all there is to go on is the values: every value of the row with fewer must
//      lie in the other. A kept value that differs says two rows. A run's own rows meet here, so
//      two of them with most words in common stay two.

import type { AutomationStudioAttemptActNotedRow as NotedRow } from "./contracts.ts";
import type { AutomationStudioAttemptActHeldRows as HeldRows } from "./held-rows.ts";

/** How much of a field's words must be in the other row: an item's words may be cut short (`structure/item-row.ts`). */
const FIELD_WORDS_NEEDED = 0.6;
/** A shared address outweighs any words: rows of one list rarely share one that is not their own. */
const SHARED_ADDRESS_WEIGHT = 8;
/** Where a row in no counted read sits: all such rows are taken as one list. */
const UNCOUNTED_LISTS: readonly number[] = [-1];
/** How much of the longer of two rows left over must be the same words: one word they happen to share (a control's "Accept") says nothing. */
const LEFT_OVER_WORDS_NEEDED = 0.5;

type Field = NotedRow["fields"][number];

/** What is read of a row again and again, worked out once for as long as that row is the one held: a row is never changed in place (`./held-rows.ts`). */
type Reading = { values: ReadonlyMap<string, boolean>; words: ReadonlySet<string>; telling: readonly Field[]; tellingWords: ReadonlySet<string>; tellingPaths: ReadonlySet<string> };
const readings = new WeakMap<NotedRow, Reading>();

function readingOf(row: NotedRow): Reading {
  const known = readings.get(row);
  if (known) return known;
  const tellingPaths = new Set(row.paths.filter((path) => !row.commonPaths?.includes(path)));
  const own = row.fields.filter((field) => field.common !== true);
  const telling = own.length > 0 || tellingPaths.size > 0 ? own : row.fields;
  const reading: Reading = { values: valuesIn(row), words: wordsIn(row.fields), telling, tellingWords: wordsIn(telling), tellingPaths };
  readings.set(row, reading);
  return reading;
}

/** The rows held that are the same row as `carried` (header), itself apart. */
export function automationStudioAttemptActSameRows(carried: NotedRow, held: HeldRows): string[] {
  const alongside = new Set(held.readIn(carried.row));
  const carriedWasRead = alongside.size > 0;
  const best = new Map<number, { score: number; rows: string[] }>();
  const byValues: string[] = [];
  for (const row of held.rows()) {
    const lists = held.readIn(row.row);
    if (row.row === carried.row || lists.some((list) => alongside.has(list))) continue;
    if (!carriedWasRead && lists.length === 0) {
      if (sameRow(valuesOf(carried), valuesOf(row))) byValues.push(row.row);
      continue;
    }
    const score = fitOf(carried, row);
    if (score === 0) continue;
    for (const list of lists.length > 0 ? lists : UNCOUNTED_LISTS) {
      const found = best.get(list);
      if (!found || score > found.score) best.set(list, { score, rows: [row.row] });
      else if (score === found.score) found.rows.push(row.row);
    }
  }
  return [...new Set([...byValues, ...[...best.values()].flatMap((found) => found.rows), ...byElimination(carried, held, alongside, best)])];
}

/** For each earlier list `carried` fits nothing in, the rows of it `carried` may be, all of them where nothing can say which (header, 3). */
function byElimination(carried: NotedRow, held: HeldRows, alongside: ReadonlySet<number>, fitted: ReadonlyMap<number, unknown>): string[] {
  const later = held.lastReadIn(carried.row);
  if (later === undefined) return [];
  const found: string[] = [];
  for (let earlier = 0; earlier < held.listCount; earlier += 1) {
    if (alongside.has(earlier) || fitted.has(earlier)) continue;
    if (!unmatched(held, later, earlier).some((left) => left.row === carried.row)) continue;
    found.push(...unmatched(held, earlier, later).filter((gone) => mostWordsShared(carried, gone)).map((gone) => gone.row));
  }
  return found;
}

/** The rows of one list that plainly match none of another. */
function unmatched(held: HeldRows, list: number, other: number): NotedRow[] {
  return held.working(`unmatched:${list}:${other}`, () => {
    const others = held.rowsOf(other);
    const ids = new Set(others.map((row) => row.row));
    return held.rowsOf(list).filter((row) => !ids.has(row.row) && !others.some((against) => fitOf(row, against) > 0));
  });
}

function mostWordsShared(one: NotedRow, other: NotedRow): boolean {
  const { words } = readingOf(one);
  const otherWords = readingOf(other).words;
  const shared = [...words].filter((word) => otherWords.has(word)).length;
  return shared / Math.max(words.size, otherWords.size) >= LEFT_OVER_WORDS_NEEDED && one.fields.some((field) => field.lettered.some((word) => otherWords.has(word)));
}

/** A row's values, whatever key holds each, and whether each ties two rows (header, 2). */
function valuesOf(row: NotedRow): ReadonlyMap<string, boolean> {
  return readingOf(row).values;
}

function valuesIn(row: NotedRow): Map<string, boolean> {
  const values = new Map<string, boolean>();
  for (const field of row.fields) {
    const value = `words:${field.words.join(" ")}`;
    values.set(value, values.get(value) === true || field.lettered.length > 0);
  }
  for (const path of row.paths) values.set(`path:${path}`, true);
  return values;
}

/** Whether every value of the row with fewer lies in the other, one of them tying them (header, 4). */
function sameRow(one: ReadonlyMap<string, boolean>, other: ReadonlyMap<string, boolean>): boolean {
  const [fewer, more] = one.size <= other.size ? [one, other] : [other, one];
  let proven = false;
  for (const [value, proves] of fewer) {
    if (!more.has(value)) return false;
    proven ||= proves || more.get(value) === true;
  }
  return proven;
}

/** Whether every value of the row with fewer lies in the other, whatever either's list says (header, 4). A handle a read printed asks this of a row no read has shown (`./row-ties.ts`). */
export function automationStudioAttemptActSameValues(one: NotedRow, other: NotedRow): boolean {
  return sameRow(valuesOf(one), valuesOf(other));
}

/** How well `row` fits `carried`: 0 where it does not (header, 3). Bare numbers count towards which fits best, never towards whether one fits. A row is told by its own fields, and by all of them where nothing else tells it. */
function fitOf(carried: NotedRow, row: NotedRow): number {
  const from = readingOf(carried);
  const to = readingOf(row);
  let addresses = 0;
  for (const path of from.tellingPaths) if (to.tellingPaths.has(path)) addresses += 1;
  if (addresses > 0 || from.telling.some((field) => fieldFits(field, to.words)) || to.telling.some((field) => fieldFits(field, from.tellingWords))) return sharedCount(from.tellingWords, to.words) + addresses * SHARED_ADDRESS_WEIGHT;
  // What tells `carried` is not in `row`, and all `row` says is in `carried`: `row` has nothing else to be told by.
  return automationStudioAttemptActSameValues(carried, row) ? Math.max(1, sharedCount(from.words, to.words)) : 0;
}

function sharedCount(words: ReadonlySet<string>, among: ReadonlySet<string>): number {
  let shared = 0;
  for (const word of words) if (among.has(word)) shared += 1;
  return shared;
}

function wordsIn(fields: readonly Field[]): ReadonlySet<string> {
  return new Set(fields.flatMap((field) => field.words));
}

function fieldFits(field: Field, words: ReadonlySet<string>): boolean {
  const found = field.words.filter((word) => words.has(word)).length;
  return found / field.words.length >= FIELD_WORDS_NEEDED && field.lettered.some((word) => words.has(word));
}
