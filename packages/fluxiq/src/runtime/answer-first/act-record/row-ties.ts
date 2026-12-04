// Which row a by-hand press belongs to (plan D2, D6).
//
// D2's whole shape is that the model does the first row by hand, writes the loop and
// runs it on the rest. The rest is "every row not done", so the first row must be
// known done, and a by-hand press names a control, not a row. Missing this tie is a
// lasting act done twice on exactly the path the plan is built on.
//
// **What the real answers offer (web domain).** Three ties, tried in this order:
//
//   1. A handle printed in the row (`noteReadRows`), for a domain whose rows print one.
//      The web domain's do not today, and the record must not depend on it.
//   2. The answer's own sentence naming the item it acted on (`actedOn`,
//      `node-run/press-effect/acted-on.ts`). It is read for the row's own words, never
//      its place.
//   3. The page the act was made on: an act on a row's own page, opened by the row's
//      link, is that row's. A press on an item's own page has no list item to name.
//
// **When a sentence cannot tell rows apart, every row it fits is marked.** A row wrongly
// held done is a row the forward run leaves out, which a judge's no brings back by hand.
// A row wrongly held not done is a lasting act done twice.
//
// **A later read is tied the same way.** The sentence naming a by-hand press is kept, and each
// new read's rows are held against it (`note`, `ofWords`), so a Flow's read of quite different
// columns still finds the row the press named. Here a word most of that read shares does not
// count: every remaining row saying "Accept" is not the row an "Accept" was pressed on.
//
// **Whether two rows are one row is `./same-row.ts`'s.** This file holds what that rule reads:
// a row's hashed fields, which reads it was in, and which of its fields those reads shared. A value
// that is one number is held as that number's own writing, since `1,299.00` read back from text
// is `1299`. Every row any read returned is kept, with every read it was in, for as long as the
// record is (`./held-rows.ts`, each stored once): a row dropped by count was a row whose act could
// happen twice, and a read forgotten was two rows of it compared as any two are.
//
// **Nothing here is kept in the clear.** A row's words and addresses are hashed, so what
// is persisted beside a Flow holds no page text, and one read can still be matched
// against a sentence that came before it.
//
// **Words about a control, before it is pressed (`ofControlWords`, t870).** The domain can say
// what a call names before it is sent, and those words are read as an answer's sentence is. They
// are about a control rather than an item, so words every row holds (a column repeating the
// control's own name) name no row at all: held as naming all of them, one acted row would refuse
// a press on every other.

import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { AutomationStudioAttemptActNotedRow, AutomationStudioAttemptActRecordData } from "./contracts.ts";
import { AutomationStudioAttemptActHeldRows } from "./held-rows.ts";
import { automationStudioAttemptActDigest, automationStudioAttemptActRowIdentity } from "./identity/index.ts";
import { automationStudioAttemptActSameRows, automationStudioAttemptActSameValues } from "./same-row.ts";

/** How much of a field's words must be in a sentence: an item's words may be cut short (`structure/item-row.ts`). */
const FIELD_WORDS_NEEDED = 0.6;
const HASH_LENGTH = 16;
const MINTED_HANDLE = /^\$|handle/iu;
/** An evidence reference is minted per read as a handle is (`./identity/fields.ts`), and no call names one. */
const MINTED_REFERENCE = /evidence/iu;
/** A value that is one number, whatever marks it: read back from text, `1,299.00` and `1299` are one value. */
const ONE_NUMBER = /^[^\p{L}\p{N}]*\d[\d,]*(?:\.\d+)?[^\p{L}\p{N}]*$/u;
const ADDRESS_OR_PATH = /^(?:[a-z][a-z\d+.-]*:\/\/|\/)/iu;
const WORD = /[\p{L}\p{N}]+/gu;
/** A number this long is an id a person tells a row by: too long to be a count or a place on a page. */
const ID_NUMBER = /^\p{N}{6,}$/u;

const hashed = (text: string) => automationStudioAttemptActDigest(text).slice(0, HASH_LENGTH);

export class AutomationStudioAttemptActRowTies {
  private readonly held: AutomationStudioAttemptActHeldRows;
  /** A row as it was last read, by a digest of it whole: the same row read again is not hashed word by word again. None for a row that can be told from no other. */
  private readonly readings = new Map<string, AutomationStudioAttemptActNotedRow | undefined>();

  constructor(seed: Pick<AutomationStudioAttemptActRecordData, "rows" | "reads"> = { rows: [] }) {
    this.held = new AutomationStudioAttemptActHeldRows(seed.rows, seed.reads ?? []);
  }

  /** The hashed words of a sentence, for comparing with a row's. */
  static wordsOf(sentence: string): string[] {
    return [...new Set((sentence.toLowerCase().match(WORD) ?? []).map(hashed))];
  }

  /** The hashed path of an address, trailing slash and origin aside; none for what is no address. */
  static pathOf(address: string): string | undefined {
    const trimmed = address.trim();
    if (!ADDRESS_OR_PATH.test(trimmed)) return undefined;
    return hashed(trimmed.replace(/^[a-z][a-z\d+.-]*:\/\/[^/?#]+/iu, "").replace(/#.*$/u, "").replace(/\/+$/u, "") || "/");
  }

  /** Holds `rows`, the rows of one read, beside every row held before. Answers the digests of the rows it read. */
  note(rows: readonly JsonObject[]): string[] {
    const batch = markedCommon(rows.flatMap((row) => this.read(row) ?? []));
    for (const noted of batch) this.held.hold(noted, mergedRow);
    const read = batch.map((row) => row.row);
    this.held.noteRead(read);
    return read;
  }

  /** Holds one row an act is on. It is no read, so it counts in none (`./same-row.ts`). */
  noteActed(row: JsonObject): void {
    const noted = this.read(row);
    if (noted) this.held.hold(noted, mergedRow);
  }

  private read(row: JsonObject): AutomationStudioAttemptActNotedRow | undefined {
    const key = automationStudioAttemptActDigest(JSON.stringify(row));
    if (!this.readings.has(key)) this.readings.set(key, notedRow(row));
    return this.readings.get(key);
  }

  /** The digests `row` answers to: its own, and those of the rows held that are the same row (`./same-row.ts`). None for a row that can be told from no other. */
  sameAs(row: JsonObject): string[] {
    const carried = this.read(row);
    if (!carried) return [];
    return this.sameOf(this.held.row(carried.row) ?? carried);
  }

  /** Which of `among` are these held rows in another shape (`./same-row.ts`). */
  sameAsHeld(rows: readonly string[], among: ReadonlySet<string>): string[] {
    if (among.size === 0 || rows.length === 0) return [];
    return [...new Set(this.held.among(rows).flatMap((held) => this.sameOf(held)))].filter((row) => among.has(row));
  }

  /** `sameAsHeld`, for a handle a read printed: that names one row exactly, so a row no read has shown is read by its values alone, and a word the two happen to share does not make a press on it a repeat. */
  sameAsPrinted(rows: readonly string[], among: ReadonlySet<string>): string[] {
    const printed = this.held.among(rows);
    return this.sameAsHeld(rows, among).filter((row) => {
      const held = this.held.row(row);
      return held !== undefined && (this.held.readIn(row).length > 0 || printed.some((named) => automationStudioAttemptActSameValues(named, held)));
    });
  }

  /** Whether two held rows are known to be two: each is held, and neither is the other (`./same-row.ts`). One not held cannot be said to differ. */
  toldApart(one: string, other: string): boolean {
    const [first, second] = [one, other].map((row) => this.held.row(row));
    return first !== undefined && second !== undefined && !this.sameOf(first).includes(second.row) && !this.sameOf(second).includes(first.row);
  }

  /** Every held row `row` may be, itself among them, in any shape (`./same-row.ts`). */
  fitsOf(row: string): string[] {
    const held = this.held.row(row);
    return held ? this.sameOf(held) : [row];
  }

  /** How many rows these are, one row in several shapes counted once (`./same-row.ts`), the row that may be fewest of them first: one that may be either of two others, which stay two, is neither alone. A row not held counts as its own. */
  distinct(rows: ReadonlySet<string>): number {
    const held = this.held.among(rows);
    const ties = new Map(held.map((row) => [row.row, new Set<string>()]));
    for (const row of held) {
      for (const same of this.sameOf(row)) {
        if (same === row.row || !ties.has(same)) continue;
        ties.get(row.row)!.add(same);
        ties.get(same)!.add(row.row);
      }
    }
    const kept: string[] = [];
    for (const row of [...ties.keys()].sort((a, b) => ties.get(a)!.size - ties.get(b)!.size)) if (!kept.some((other) => ties.get(row)!.has(other))) kept.push(row);
    return kept.length + rows.size - held.length;
  }

  /** The digests a held row answers to, its own first: every question of sameness here goes through this one rule, worked out once until a row or a read changes. */
  private sameOf(held: AutomationStudioAttemptActNotedRow): string[] {
    const same = () => [held.row, ...automationStudioAttemptActSameRows(held, this.held)];
    return this.held.row(held.row) === held ? this.held.working(`same:${held.row}`, same, true) : same();
  }

  /** The rows of the newest read. */
  newestRead(): string[] {
    return this.held.newestRead();
  }

  /** The rows that printed `handle`. */
  ofHandle(handle: string): string[] {
    return this.held.ofHandle(handle);
  }

  /** The rows whose address is this hashed path. */
  ofPath(path: string): string[] {
    return this.held.ofPath(path);
  }

  /** Every row whose own words best fit a sentence's hashed words, none where no row's fit (header). `among`: only those of one read, by what tells its rows apart. */
  ofWords(sentence: readonly string[], among?: readonly string[]): string[] {
    const words = new Set(sentence);
    let best = 0;
    let found: string[] = [];
    for (const row of among === undefined ? this.held.rows() : this.held.among(among)) {
      const score = fitOf(row, words, among !== undefined);
      if (score === 0 || score < best) continue;
      if (score > best) {
        best = score;
        found = [];
      }
      found.push(row.row);
    }
    return found;
  }

  /** `ofWords`, for words about a control: none where they fit every row and there is more than one row to tell apart (header). */
  ofControlWords(sentence: readonly string[]): string[] {
    const found = this.ofWords(sentence);
    if (found.length < 2 || found.length < this.held.size) return found;
    const [oldest] = this.held.rows();
    const first = new Set(this.sameOf(oldest!));
    return [...this.held.rows()].every((row) => first.has(row.row)) ? found : [];
  }

  /** The rows and the reads as the record persists them: the rows themselves, which are never changed in place. */
  data(): Pick<AutomationStudioAttemptActRecordData, "rows" | "reads"> {
    const { rows, reads } = this.held.data();
    return { rows, ...(reads.length > 0 ? { reads } : {}) };
  }
}

/** One row as the record holds it, or none for a row that can be told from no other. */
function notedRow(row: JsonObject): AutomationStudioAttemptActNotedRow | undefined {
  const identity = automationStudioAttemptActRowIdentity(row);
  if (identity === undefined) return undefined;
  const noted: AutomationStudioAttemptActNotedRow = { row: identity, handles: [], fields: [], paths: [] };
  for (const [key, value] of Object.entries(row)) noteValue(noted, key, value);
  return noted;
}

function noteValue(noted: AutomationStudioAttemptActNotedRow, key: string, value: JsonValue | undefined): void {
  if (Array.isArray(value)) {
    for (const item of value) noteValue(noted, key, item);
    return;
  }
  if (value && typeof value === "object") {
    for (const [inner, item] of Object.entries(value)) noteValue(noted, inner, item);
    return;
  }
  if (typeof value === "boolean") {
    // Tells two rows apart as any value does, and is no word on the page: no sentence fits it and it proves nothing.
    if (!MINTED_HANDLE.test(key) && !MINTED_REFERENCE.test(key)) noted.fields.push({ words: [hashed(String(value))], lettered: [] });
    return;
  }
  if (typeof value !== "string" && typeof value !== "number") return;
  const text = String(value);
  if (MINTED_HANDLE.test(key)) {
    if (text) noted.handles.push(text);
    return;
  }
  if (MINTED_REFERENCE.test(key)) return;
  const path = AutomationStudioAttemptActRowTies.pathOf(text);
  if (path) {
    noted.paths.push(path);
    return;
  }
  const words = plainNumber(text).toLowerCase().match(WORD) ?? [];
  // A long number is an id only as it is written: `1,250,000.00` is an amount.
  if (words.length > 0) noted.fields.push({ words: words.map(hashed), lettered: words.filter((word) => /\p{L}/u.test(word) || (ID_NUMBER.test(word) && text.includes(word))).map(hashed) });
}

const fieldKey = (field: { words: readonly string[] }) => field.words.join(" ");

/** The rows of one read, each marked with what more than one of them holds (`./same-row.ts`). A read of one row can say nothing of it. */
function markedCommon(batch: readonly AutomationStudioAttemptActNotedRow[]): AutomationStudioAttemptActNotedRow[] {
  const seen = new Map<string, number>();
  for (const row of batch) {
    for (const key of new Set([...row.fields.map(fieldKey), ...row.paths])) seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  const shared = (key: string): boolean => (seen.get(key) ?? 0) > 1;
  return batch.map((row) => {
    const commonPaths = row.paths.filter(shared);
    if (commonPaths.length === 0 && !row.fields.some((field) => shared(fieldKey(field)))) return row;
    return { ...row, fields: row.fields.map((field) => shared(fieldKey(field)) ? { ...field, common: true as const } : field), ...(commonPaths.length > 0 ? { commonPaths } : {}) };
  });
}

/** A row seen again: what either read said of it, or the row known where the new one says nothing more. A field common in any read tells no row from another. */
function mergedRow(known: AutomationStudioAttemptActNotedRow, noted: AutomationStudioAttemptActNotedRow): AutomationStudioAttemptActNotedRow {
  const common = new Set(noted.fields.filter((field) => field.common).map(fieldKey));
  const commonPaths = [...new Set([...(known.commonPaths ?? []), ...(noted.commonPaths ?? [])])];
  const handles = [...new Set([...known.handles, ...noted.handles])];
  const toldLess = known.fields.some((field) => field.common !== true && common.has(fieldKey(field)));
  if (handles.length === known.handles.length && commonPaths.length === (known.commonPaths ?? []).length && !toldLess) return known;
  return {
    ...known,
    handles,
    fields: known.fields.map((field) => common.has(fieldKey(field)) ? { ...field, common: true as const } : field),
    ...(commonPaths.length > 0 ? { commonPaths } : {})
  };
}

/** A value that is one number as that number's own writing (`ONE_NUMBER`); anything else, or one too long to read exactly, as it stands. */
function plainNumber(text: string): string {
  if (!ONE_NUMBER.test(text)) return text;
  const number = Number(text.replace(/[^\d.]/gu, ""));
  return Number.isFinite(number) && Math.abs(number) <= Number.MAX_SAFE_INTEGER ? String(number) : text;
}

/**
 * How many of a row's words fit, counting only fields that fit whole enough and with a
 * word with a letter in the sentence. A sentence names an item's place too ("item 2/3"),
 * so a field of bare numbers fits by accident, and would pick the wrong one of two rows
 * only it tells apart, leaving the right one held not done.
 */
function fitOf(row: AutomationStudioAttemptActNotedRow, words: ReadonlySet<string>, tellingOnly = false): number {
  let score = 0;
  for (const field of row.fields) {
    if (tellingOnly && field.common === true) continue;
    const inSentence = field.words.filter((word) => words.has(word)).length;
    if (inSentence / field.words.length < FIELD_WORDS_NEEDED || !field.lettered.some((word) => words.has(word))) continue;
    score += inSentence;
  }
  return score;
}
