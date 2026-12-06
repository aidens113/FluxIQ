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
    if (matches.length === 1) {
      held.push({ asked: name, field: matches[0]!.id, by: "name" });
      taken.add(matches[0]!.id);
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
