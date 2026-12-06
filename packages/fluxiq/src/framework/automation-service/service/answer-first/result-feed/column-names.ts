// The other names the data stage knows for the result's stored fields (t1074), from evidence the framework holds:
//
// - **A renamed read.** The output read's own `fields` say which key each named column is read from (`title` from
//   `link_text`). A declaration written over the keys an earlier read held still names those keys after the result
//   moves to the renamed read; each such key names its new column (run-mwyfx9fs-06a170bf, 0067-0081).
// - **The request's columns.** Where the request names its columns surely, each is placed on the stored field that holds
//   it by name, by its values or by the declaration's own order (`automationStudioRecordAskedColumns`, contracts), and
//   names that field (run-mwyn25dg-3ba0b41c: `bids` held as `text_5`).
//
// Binding tries an alias only after an exact id and a unique label (`bindAutomationStudioRecordProcessing`). `text` says
// the placing to the model in ids and the request's own names only, never a cell's value.
import { automationStudioRecordAskedColumns, type AutomationStudioRecordAskedColumns, type AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import { automationStudioResultHeldColumn } from "../../../../../runtime/result-verification/index.ts";

export type AutomationStudioAnswerFirstColumnNames = { aliases: Record<string, string>; asked?: AutomationStudioRecordAskedColumns; text?: string };

const BY: Record<AutomationStudioRecordAskedColumns["held"][number]["by"], string> = { name: "", values: " (its values name it)", order: " (the declaration's order)" };

export function automationStudioAnswerFirstColumnNames(input: { schema: AutomationStudioRecordSchema; rows: readonly Readonly<Record<string, unknown>>[]; asked?: readonly string[] | undefined; renamed?: Readonly<Record<string, string>> | undefined; columns?: readonly string[] | undefined }): AutomationStudioAnswerFirstColumnNames {
  const ids = new Set(input.schema.fields.map((field) => field.id));
  const aliases: Record<string, string> = {};
  for (const [key, column] of Object.entries(input.renamed ?? {})) if (!ids.has(key) && ids.has(column)) aliases[key] = column;
  if (!input.asked?.length) return { aliases };
  const raw = automationStudioRecordAskedColumns({ asked: input.asked, schema: input.schema, rows: input.rows, columns: input.columns });
  const held = [...raw.held];
  const unheld: string[] = [];
  const taken = new Set(held.map((entry) => entry.field));
  const stored = input.schema.fields.filter((field) => field.handling !== "exclude");
  for (const name of raw.unheld) {
    const matches = stored.filter((field) => !taken.has(field.id) && matchesSuffixOrParenthesizedTag(field, name));
    const chosen = matches.length === 1 ? matches[0] : matches.length > 1 ? disambiguateTagMatches(matches, name, input.rows) : undefined;
    if (chosen) {
      held.push({ asked: name, field: chosen.id, by: "name" });
      taken.add(chosen.id);
    } else {
      unheld.push(name);
    }
  }
  const asked: AutomationStudioRecordAskedColumns = { held, unheld };
  for (const { asked: name, field } of asked.held) if (!ids.has(name)) aliases[name] = field;
  if (asked.held.every(({ asked: name, field }) => name === field) && !asked.unheld.length) return { aliases, asked };
  const heldWords = asked.held.map(({ asked: name, field, by }) => `${name} is ${field}${BY[by]}`);
  const text = [
    heldWords.length ? `The request's columns on these rows: ${heldWords.join(", ")}. The answer shows each under the request's name, and processing may name either.` : "",
    asked.unheld.length ? `No field is known to hold ${asked.unheld.join(", ")}: list columns in the request's order, or name the field that holds each.` : ""
  ].filter(Boolean).join(" ");
  return { aliases, asked, text };
}

function matchesSuffixOrParenthesizedTag(field: { id: string; label: string }, askedName: string): boolean {
  const target = (askedName.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  if (!target.length) return false;
  for (const match of field.label.matchAll(/\(([^()]+)\)/gu)) {
    const tag = (match[1] ?? "").trim();
    if (tag && automationStudioResultHeldColumn(tag, [askedName]) !== undefined) return true;
  }
  const idParts = field.id.split(/[_-]+/u).filter(Boolean);
  if (idParts.length > target.length) {
    const tail = idParts.slice(-target.length).join(" ");
    if (automationStudioResultHeldColumn(tail, [askedName]) !== undefined) return true;
  }
  return false;
}

const SECONDARY_QUALIFIERS = ["shipping", "postage", "delivery", "freight", "handling", "fee", "tax", "duty", "approx", "estimate", "converted", "discount", "original", "retail", "msrp", "was", "previous", "old"] as const;
const POSITIONAL_TAG_ID = /^\d+(?:[_-]\d+)*[_-]/u;

function disambiguateTagMatches(
  matches: readonly { id: string; label: string }[],
  askedName: string,
  rows: readonly Readonly<Record<string, unknown>>[]
): { id: string; label: string } | undefined {
  const askedTokens = new Set(askedName.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const activeQualifiers = SECONDARY_QUALIFIERS.filter((word) => !askedTokens.has(word));
  const stats = matches.map((field, index) => {
    const values = rows.map((row) => row[field.id]).filter((value) => value !== null && value !== undefined && (typeof value !== "string" || value.trim().length > 0));
    const qualifierHits = activeQualifiers.some((word) => new RegExp(`\\b${word}\\b`, "iu").test(`${field.id.replace(/[_-]+/gu, " ")} ${field.label}`));
    const secondaryValues = values.filter((value) => {
      if (typeof value !== "string") return false;
      const text = value.trim();
      return /^\+|^(?:approx|est)\.?\b/iu.test(text) || activeQualifiers.some((word) => new RegExp(`\\b${word}\\b`, "iu").test(text));
    }).length;
    const secondary = qualifierHits || (values.length > 0 && secondaryValues * 2 > values.length);
    return { field, index, secondary, nonEmptyCount: values.length };
  });
  const primary = stats.filter((entry) => !entry.secondary);
  if (primary.length === 1) return primary[0]!.field;
  const pool = primary.length > 0 ? primary : stats;
  if (!matches.every((field) => POSITIONAL_TAG_ID.test(field.id))) return undefined;
  const bestCoverage = Math.max(...pool.map((entry) => entry.nonEmptyCount));
  const topCovered = pool.filter((entry) => entry.nonEmptyCount === bestCoverage);
  if (topCovered.length === 1) return topCovered[0]!.field;
  return topCovered.sort((one, other) => compareCoordinates(one.field.id, other.field.id) || one.index - other.index)[0]?.field;
}

function compareCoordinates(oneId: string, otherId: string): number {
  const parse = (id: string): number[] => (id.match(/^\d+(?:[_-]\d+)*/u)?.[0]?.split(/[_-]/u).map(Number) ?? []);
  const left = parse(oneId);
  const right = parse(otherId);
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    if (left[i]! !== right[i]!) return left[i]! - right[i]!;
  }
  return left.length - right.length;
}
