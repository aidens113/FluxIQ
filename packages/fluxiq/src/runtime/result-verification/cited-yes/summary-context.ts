import { automationStudioRecordAskedColumns, type AutomationStudioRecordProcessing, type AutomationStudioRecordSchema } from "@fluxiq/contracts/automation";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { AutomationStudioResultRecordSetSummary, AutomationStudioRunResultSummary } from "../contracts/index.ts";
import { AutomationStudioRequestRowHandle, automationStudioRequestStoredRow, type AutomationStudioRequestStoredRow } from "../request-rows/index.ts";
import { automationStudioResultReadWorkingSets } from "../read-account/index.ts";

const fold = AutomationStudioRequestRowHandle.fold;
type DeriveSpec = NonNullable<AutomationStudioRecordProcessing["derive"]>[number];

export type CitedSummaryInput = Pick<AutomationStudioRunResultSummary, "reads" | "recordSets" | "resultEvidence" | "referenceNow"> & {
  columnLabels?: Record<string, string> | undefined;
};

export type CitedStoredRowContext = {
  row: AutomationStudioRequestStoredRow;
  rawRow: Record<string, JsonValue | undefined>;
  keptRow?: JsonObject | undefined;
  aliases: ReadonlyMap<string, readonly string[]>;
  deriveSpecs: readonly DeriveSpec[];
  referenceNow: number;
};

export type CitedSummaryContext = {
  complete: boolean;
  rows: AutomationStudioRequestStoredRow[];
  contexts: CitedStoredRowContext[];
};

/**
 * Builds per-row verification context for answer record sets, combining stored sample rows
 * with derived column rules, kept processed rows, `columnLabels`, read field mappings,
 * `declaration.bindings`, and `answerContract` column placements.
 */
export function automationStudioResultCitedSummaryContext(summary: CitedSummaryInput): CitedSummaryContext {
  const working = automationStudioResultReadWorkingSets(summary);
  const answer = summary.recordSets.filter((set) => !working.has(set.datasetId));
  const complete = answer.length > 0 && answer.every((set) => !set.truncated && (set.sampleRows?.length ?? 0) >= set.recordCount);
  const aliases = collectColumnAliases(summary, answer);
  const deriveSpecs = collectDeriveSpecs(summary);
  const keptRows = collectKeptRows(summary);
  const referenceNow = summary.referenceNow ?? Date.now();
  const contexts: CitedStoredRowContext[] = [];
  const rows: AutomationStudioRequestStoredRow[] = [];

  for (const set of answer) {
    const sampleRows = set.sampleRows ?? [];
    for (let index = 0; index < sampleRows.length; index += 1) {
      const rawRow = sampleRows[index]!;
      const stored = automationStudioRequestStoredRow(set.columns, rawRow);
      if (!stored) continue;
      rows.push(stored);
      contexts.push({
        row: stored,
        rawRow,
        keptRow: matchKeptRow(stored, index, sampleRows.length, keptRows),
        aliases,
        deriveSpecs,
        referenceNow
      });
    }
  }
  return { complete, rows, contexts };
}

function cellString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

function collectColumnAliases(
  summary: CitedSummaryInput,
  answer: readonly AutomationStudioResultRecordSetSummary[]
): Map<string, string[]> {
  const aliases = new Map<string, Set<string>>();
  const add = (alias: string | undefined, target: string | undefined) => {
    const a = alias?.trim();
    const t = target?.trim();
    if (!a || !t) return;
    const existing = aliases.get(a) ?? new Set<string>();
    existing.add(t);
    aliases.set(a, existing);
  };
  for (const [key, label] of Object.entries(summary.columnLabels ?? {})) add(label, key);
  for (const read of summary.reads ?? []) {
    const fields = isPlainObject(read) && "fields" in read ? (read as Record<string, unknown>).fields : undefined;
    if (isPlainObject(fields)) {
      for (const [col, source] of Object.entries(fields)) {
        if (typeof source === "string") {
          add(col, source);
          add(source, col);
        }
      }
    }
  }
  const evidence = summary.resultEvidence;
  if (evidence) {
    const pages = Array.isArray(evidence.pages) ? evidence.pages : [];
    const working = Array.isArray(evidence.working) ? evidence.working : [];
    for (const entry of [...pages, ...working]) {
      if (!isPlainObject(entry)) continue;
      if (isPlainObject(entry.fields)) {
        for (const [col, source] of Object.entries(entry.fields)) {
          if (typeof source === "string") {
            add(col, source);
            add(source, col);
          }
        }
      }
    }
    const processing = isPlainObject(evidence.processing) ? evidence.processing : undefined;
    const declared = processing && isPlainObject(processing.declared) ? processing.declared : undefined;
    const declaration = declared && isPlainObject(declared.declaration) ? declared.declaration : undefined;
    const bindings = declaration && isPlainObject(declaration.bindings) ? declaration.bindings : undefined;
    if (bindings) {
      for (const [alias, target] of Object.entries(bindings)) {
        if (typeof target === "string") add(alias, target);
      }
    }
    const contract = isPlainObject(evidence.answerContract) ? evidence.answerContract : undefined;
    const asked = contract && Array.isArray(contract.columns) ? contract.columns.filter((col): col is string => typeof col === "string") : undefined;
    if (asked?.length) {
      for (const set of answer) {
        if (!set.columns.length || !set.sampleRows?.length) continue;
        const schema: AutomationStudioRecordSchema = {
          schemaVersion: "0.1",
          fields: set.columns.map((id) => ({ id, label: summary.columnLabels?.[id] ?? id, valueType: "string" }))
        };
        const placed = automationStudioRecordAskedColumns({
          asked,
          schema,
          rows: set.sampleRows as readonly Readonly<Record<string, unknown>>[],
          columns: set.columns
        });
        const taken = new Set(placed.held.map((entry) => entry.field));
        for (const held of placed.held) add(held.asked, held.field);
        for (const unheldName of placed.unheld) {
          const matches = schema.fields.filter((field) => !taken.has(field.id) && matchesFieldTagOrSuffix(field, unheldName));
          if (matches.length === 1) {
            add(unheldName, matches[0]!.id);
            taken.add(matches[0]!.id);
          }
        }
      }
    }
  }
  return new Map([...aliases].map(([k, v]) => [k, [...v]]));
}

function matchesFieldTagOrSuffix(field: { id: string; label: string }, askedName: string): boolean {
  const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const target = words(askedName);
  if (!target.length) return false;
  for (const match of field.label.matchAll(/\(([^()]+)\)/gu)) {
    const tag = words(match[1] ?? "");
    if (tag.length === target.length && tag.every((w, i) => w === target[i])) return true;
  }
  const idParts = field.id.split(/[_-]+/u).filter(Boolean);
  if (idParts.length > target.length) {
    const tail = words(idParts.slice(-target.length).join(" "));
    if (tail.length === target.length && tail.every((w, i) => w === target[i])) return true;
  }
  return false;
}

function collectDeriveSpecs(summary: Pick<AutomationStudioRunResultSummary, "resultEvidence">): DeriveSpec[] {
  const processing = isPlainObject(summary.resultEvidence?.processing) ? summary.resultEvidence?.processing : undefined;
  const declared = processing && isPlainObject(processing.declared) ? processing.declared : undefined;
  const rawDerive = declared?.derive;
  if (!Array.isArray(rawDerive)) return [];
  return rawDerive.filter((entry): entry is DeriveSpec => isPlainObject(entry) && typeof entry.id === "string" && typeof entry.from === "string");
}

function collectKeptRows(summary: Pick<AutomationStudioRunResultSummary, "resultEvidence">): JsonObject[] {
  const processing = isPlainObject(summary.resultEvidence?.processing) ? summary.resultEvidence?.processing : undefined;
  const raw = processing?.keptRows;
  return Array.isArray(raw) ? raw.filter((row): row is JsonObject => isPlainObject(row)) : [];
}

function matchKeptRow(stored: AutomationStudioRequestStoredRow, index: number, totalSample: number, keptRows: readonly JsonObject[]): JsonObject | undefined {
  if (!keptRows.length) return undefined;
  const expectedLabel = fold(stored.label);
  const directMatches = keptRows.filter((kept) => Object.values(kept).some((value) => {
    const text = cellString(value);
    return text.length > 0 && fold(text) === expectedLabel;
  }));
  if (directMatches.length === 1) return directMatches[0];
  if (directMatches.length > 1) {
    const cellEntries = Object.entries(stored.cells);
    const best = directMatches.find((kept) => cellEntries.every(([k, v]) => kept[k] === undefined || fold(cellString(kept[k])) === fold(v)));
    if (best) return best;
  }
  if (keptRows.length === totalSample && index < keptRows.length) return keptRows[index];
  return undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
