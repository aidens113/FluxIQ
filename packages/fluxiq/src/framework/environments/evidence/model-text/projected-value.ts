import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { EnvironmentFoundValues } from "./found-values.ts";
import { environmentKeyName } from "./key-name.ts";
import type { EnvironmentModelLens } from "./lens.ts";
import { environmentRecordForModel } from "./record-for-model.ts";
import { environmentRecordLike } from "./record-like.ts";
import { environmentTextHoldsRecordKeys } from "./text-keys.ts";
import { environmentWithheld } from "./withheld.ts";

const RECORD_WITHHELD = "environment.record_withheld" as const;

/**
 * A value as the model may read it, cut by structure (the first line of the
 * projection). At any depth:
 *
 * - an identity record exactly as Core writes it becomes what
 *   `environmentRecordForModel` makes of it, its attributes the model is shown;
 * - any other object shaped like a record or an attribute map
 *   (`environmentRecordLike`) is withheld whole;
 * - text keeps a record written in it as JSON, projected the same way, and is
 *   withheld whole when it writes a record any other way (re-encoded JSON, other
 *   quoting, other casing: `environmentTextHoldsRecordKeys`).
 *
 * JSON inside text is read once: text inside it (`encoded`) is never read as
 * JSON again, so a record encoded twice is withheld, never unwrapped. Every
 * record met, projected or withheld, has its values noted in `found`, apart by
 * whether the model is shown them, for the screen by value that follows.
 */
export function environmentProjectedValue(lens: EnvironmentModelLens, value: JsonValue, found: EnvironmentFoundValues, encoded = false): JsonValue {
  if (typeof value === "string") return projectedText(lens, value, found, encoded);
  if (Array.isArray(value)) return value.map((each) => environmentProjectedValue(lens, each, found, encoded));
  if (value === null || typeof value !== "object") return value;
  // A value that writes itself as JSON (a date) is projected as it would be sent.
  const toJSON = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJSON === "function") return environmentProjectedValue(lens, toJSON.call(value) as JsonValue, found, encoded);
  const record = environmentRecordForModel(lens, value);
  if (record) {
    note(lens, found, value);
    return record;
  }
  if (environmentRecordLike(lens, value)) {
    note(lens, found, value);
    return environmentWithheld(RECORD_WITHHELD);
  }
  const out: JsonObject = {};
  for (const [key, inner] of Object.entries(value)) {
    if (inner !== undefined) out[key] = environmentProjectedValue(lens, inner, found, encoded);
  }
  return out;
}

/** Text with each record written in it as JSON projected, or the withheld sentence when it writes one any other way. */
function projectedText(lens: EnvironmentModelLens, text: string, found: EnvironmentFoundValues, encoded: boolean): string {
  if (encoded || !text.includes("{")) return environmentTextHoldsRecordKeys(lens, text) ? environmentWithheld(RECORD_WITHHELD) : text;
  let out = "";
  let from = 0;
  const gaps: string[] = [];
  let open = text.indexOf("{");
  while (open !== -1) {
    const end = objectEnd(text, open);
    const parsed = end === undefined ? undefined : parsedObject(text.slice(open, end));
    if (end === undefined || parsed === undefined) {
      open = text.indexOf("{", open + 1);
      continue;
    }
    const projected = environmentProjectedValue(lens, parsed, found, true);
    const written = JSON.stringify(projected);
    gaps.push(text.slice(from, open));
    out += text.slice(from, open) + (written === JSON.stringify(parsed) ? text.slice(open, end) : written);
    from = end;
    open = text.indexOf("{", from);
  }
  gaps.push(text.slice(from));
  out += text.slice(from);
  return gaps.some((gap) => environmentTextHoldsRecordKeys(lens, gap)) ? environmentWithheld(RECORD_WITHHELD) : out;
}

/** Notes a record's values in `found`: under a key the model is shown, shown; anything else, hidden. */
function note(lens: EnvironmentModelLens, found: EnvironmentFoundValues, value: JsonValue): void {
  if (Array.isArray(value)) {
    for (const each of value) note(lens, found, each);
    return;
  }
  if (typeof value !== "object" || value === null) {
    found.hide(value);
    return;
  }
  for (const [key, inner] of Object.entries(value)) {
    if (lens.shown.some((name) => environmentKeyName(name) === environmentKeyName(key))) found.show(inner);
    else if (typeof inner === "object" && inner !== null && !boxOfNumbers(inner)) note(lens, found, inner);
    else found.hide(inner);
  }
}

function boxOfNumbers(value: object): boolean {
  return !Array.isArray(value) && Object.values(value).every((item) => typeof item === "number");
}

/** Where the JSON object starting at `open` ends, or undefined when it never closes. */
function objectEnd(text: string, open: number): number | undefined {
  let depth = 0;
  let quoted = false;
  for (let at = open; at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char === "\\") at += 1;
      else if (char === "\"") quoted = false;
    } else if (char === "\"") {
      quoted = true;
    } else if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) return at + 1;
    }
  }
  return undefined;
}

/** The object `text` holds as JSON; undefined when it is not JSON or not an object. */
function parsedObject(text: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : undefined;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}
