import {
  automationStudioRecordDerivedValue,
  type AutomationStudioRecordProcessing,
  type AutomationStudioRecordSchema
} from "@fluxiq/contracts/automation";
import type { JsonObject } from "../../../../../core/index.ts";

export type DerivedColumnSpec = NonNullable<AutomationStudioRecordProcessing["derive"]>[number];
type DerivedColumnValueType = AutomationStudioRecordSchema["fields"][number]["valueType"];

/**
 * Splits derived column ids listed under `columns` out before calling `@fluxiq/contracts`
 * (`parseAutomationStudioRecordProcessing`), replacing each derived column id with its `from`
 * stored field while preserving `requestedColumns` in exact answer order so answer tables
 * can project the declared derived columns directly.
 */
export function lowerDerivedColumnsForContract(raw: unknown): { process: unknown; requestedColumns?: readonly string[] } {
  if (!isPlainObject(raw) || !Array.isArray(raw.derive) || !Array.isArray(raw.columns)) return { process: raw };
  const deriveFrom = new Map<string, string>();
  for (const entry of raw.derive) {
    if (!isPlainObject(entry)) continue;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const from = typeof entry.from === "string" ? entry.from.trim() : "";
    if (id && from) deriveFrom.set(id, from);
  }
  if (!deriveFrom.size) return { process: raw };
  const requested: string[] = [];
  for (const item of raw.columns) {
    if (typeof item !== "string" || !item.trim()) return { process: raw };
    requested.push(item.trim());
  }
  if (new Set(requested).size !== requested.length) return { process: raw };
  if (!requested.some((id) => deriveFrom.has(id))) return { process: raw };
  const lowered: string[] = [];
  const seen = new Set<string>();
  for (const id of requested) {
    const mapped = deriveFrom.get(id) ?? id;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      lowered.push(mapped);
    }
  }
  return { process: { ...raw, columns: lowered }, requestedColumns: requested };
}

/**
 * Resolves the requested answer column list against a bound processing spec, preserving derived
 * column ids from `derive` while translating aliases/labels for non-derived columns to their
 * stored schema ids.
 */
export function resolveRequestedDerivedColumns(
  requestedColumns: readonly string[] | undefined,
  bound: AutomationStudioRecordProcessing,
  schema: AutomationStudioRecordSchema,
  aliases: Readonly<Record<string, string>> = {}
): readonly string[] | undefined {
  if (!requestedColumns?.length || !bound.derive?.length) return undefined;
  const derivedIds = new Set(bound.derive.map((entry) => entry.id));
  if (!requestedColumns.some((id) => derivedIds.has(id))) return undefined;
  const schemaIds = new Set(schema.fields.filter((field) => field.handling !== "exclude").map((field) => field.id));
  const labelToId = new Map<string, string>();
  for (const field of schema.fields) {
    if (field.handling === "exclude") continue;
    const folded = field.label.trim().toLowerCase();
    if (!labelToId.has(folded)) labelToId.set(folded, field.id);
    else labelToId.set(folded, "");
  }
  return requestedColumns.map((col) => {
    if (derivedIds.has(col) || schemaIds.has(col)) return col;
    if (aliases[col] && schemaIds.has(aliases[col]!)) return aliases[col]!;
    const mapped = labelToId.get(col.trim().toLowerCase());
    return mapped || col;
  });
}

/** Projects derived column values onto kept rows from `retainedRows`, keeping column order in `effectiveColumns`. */
export function projectDerivedColumnRows(input: {
  rows: readonly JsonObject[];
  retainedRows: readonly Readonly<Record<string, unknown>>[];
  derive: readonly DerivedColumnSpec[] | undefined;
  columns: readonly string[];
  now: number;
  narrowToColumns?: boolean;
}): JsonObject[] {
  const { rows, retainedRows, derive, columns, now, narrowToColumns = true } = input;
  const deriveById = new Map((derive ?? []).map((entry) => [entry.id, entry] as const));
  const requestedDerived = columns.flatMap((id) => {
    const entry = deriveById.get(id);
    return entry ? [entry] : [];
  });
  return rows.map((row, index) => {
    const source = retainedRows[index] ?? row;
    const computed: Record<string, unknown> = {};
    for (const spec of requestedDerived) {
      const value = automationStudioRecordDerivedValue(source, spec, now);
      if (value !== undefined) computed[spec.id] = value;
    }
    if (!narrowToColumns) {
      return { ...row, ...computed } as JsonObject;
    }
    const projected: JsonObject = {};
    for (const col of columns) {
      if (deriveById.has(col)) {
        if (Object.hasOwn(computed, col) && computed[col] !== undefined) projected[col] = computed[col] as JsonObject[string];
      } else if (Object.hasOwn(row, col) && row[col] !== undefined) {
        projected[col] = row[col];
      } else if (Object.hasOwn(source, col) && source[col] !== undefined) {
        projected[col] = source[col] as JsonObject[string];
      }
    }
    return projected;
  });
}

/** Schema field valueType matching a `derive` rule's `as` declaration. */
export function derivedColumnValueType(spec: DerivedColumnSpec): DerivedColumnValueType {
  if (spec.as === "number") return "number";
  if (spec.as === "date") return "datetime";
  return "string";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
