import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { WorkingMemoryState } from "../working-memory/index.ts";
import type { FieldAliasIndex } from "./constraints.ts";
import { resolveRecordFieldValue } from "./extraction-field-match.ts";

const HEADING_TEXT_ATTRS = ["text", "label", "title"] as const;
const PROSE_TEXT_ATTRS = ["text", "label"] as const;
const PROSE_NODE_KINDS = new Set<string>(["text", "paragraph", "section"]);
const EXCLUDED_PROSE_ROLES = new Set<string>([
  "link",
  "button",
  "nav",
  "nav_item",
  "navigation",
  "control",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "checkbox",
  "radio",
  "switch",
  "textbox",
  "combobox",
  "searchbox",
  "listbox",
  "grid",
  "table",
  "row",
  "columnheader",
  "rowheader",
  "heading"
]);
const EXCLUDED_PROSE_ACTIONS = new Set<string>(["activate", "type", "select", "read_list"]);
const BOILERPLATE_PREFIXES = ["skip to", "report a problem"] as const;
const SUMMARY_PROSE_CHARS = 24;
const SUMMARY_PROSE_WORDS = 4;
const WHITESPACE_RUN_RE = /\s+/g;
const HAS_ALNUM_RE = /[\p{L}\p{N}]/u;

function normalizeWhitespace(value: string): string {
  return value.trim().replace(WHITESPACE_RUN_RE, " ");
}

function normalizeToken(value: JsonValue | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function readNodeStringAttr(
  attributes: Readonly<Record<string, JsonValue>>,
  keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const raw = attributes[key];
    if (typeof raw !== "string") continue;
    const cleaned = normalizeWhitespace(raw);
    if (cleaned.length > 0) return cleaned;
  }
  return undefined;
}

function isSubstantiveProse(text: string): boolean {
  if (text.length < SUMMARY_PROSE_CHARS) return false;
  const words = text.split(WHITESPACE_RUN_RE).filter((token) => HAS_ALNUM_RE.test(token));
  return words.length >= SUMMARY_PROSE_WORDS;
}

/** Collects node IDs in deterministic pre-order traversal starting at `rootNodeId`. */
export function collectSubtreeNodeIds(
  workingMemory: WorkingMemoryState,
  rootNodeId: string
): readonly string[] {
  const ordered: string[] = [];
  const stack: string[] = [rootNodeId];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    ordered.push(current);
    const node = workingMemory.nodes.get(current);
    if (node === undefined) continue;
    for (let index = node.childIds.length - 1; index >= 0; index -= 1) {
      const childId = node.childIds[index];
      if (childId !== undefined) stack.push(childId);
    }
  }
  return ordered;
}

/**
 * Synthesizes a domain-neutral single-view summary record from primary heading, opening
 * substantive prose, and non-empty string entries of `workingMemory.context`.
 */
export function extractViewSummaryRecord(
  workingMemory: WorkingMemoryState
): JsonObject | undefined {
  let primaryH1: string | undefined;
  let fallbackHeading: string | undefined;

  for (const node of workingMemory.nodes.values()) {
    const kind = normalizeToken(node.attributes.kind);
    const role = normalizeToken(node.attributes.role);
    if (primaryH1 === undefined && kind === "h1") {
      const candidate = readNodeStringAttr(node.attributes, HEADING_TEXT_ATTRS);
      if (candidate !== undefined) primaryH1 = candidate;
    }
    if (fallbackHeading === undefined && (kind === "heading" || role === "heading")) {
      const candidate = readNodeStringAttr(node.attributes, HEADING_TEXT_ATTRS);
      if (candidate !== undefined) fallbackHeading = candidate;
    }
    if (primaryH1 !== undefined) break;
  }

  const contextTitleRaw = workingMemory.context.title;
  const contextTitle =
    typeof contextTitleRaw === "string" && contextTitleRaw.trim().length > 0
      ? normalizeWhitespace(contextTitleRaw)
      : undefined;
  const heading = primaryH1 ?? fallbackHeading ?? contextTitle;
  const normHeading = heading?.toLowerCase();

  let summary: string | undefined;
  for (const node of workingMemory.nodes.values()) {
    const kind = normalizeToken(node.attributes.kind);
    if (!PROSE_NODE_KINDS.has(kind)) continue;
    const role = normalizeToken(node.attributes.role);
    if (role.length > 0 && EXCLUDED_PROSE_ROLES.has(role)) continue;
    if (node.actions.some((action) => EXCLUDED_PROSE_ACTIONS.has(action))) continue;
    const candidate = readNodeStringAttr(node.attributes, PROSE_TEXT_ATTRS);
    if (candidate === undefined) continue;
    const lowered = candidate.toLowerCase();
    if (normHeading !== undefined && lowered === normHeading) continue;
    if (BOILERPLATE_PREFIXES.some((prefix) => lowered.startsWith(prefix))) continue;
    if (!isSubstantiveProse(candidate)) continue;
    summary = candidate;
    break;
  }

  if (heading === undefined && summary === undefined) return undefined;

  const record: Record<string, JsonValue> = {};
  if (heading !== undefined) {
    record.title = heading;
    record.heading = heading;
  }
  if (summary !== undefined) {
    record.summary = summary;
    record.description = summary;
  }
  for (const [key, rawValue] of Object.entries(workingMemory.context)) {
    if (typeof rawValue !== "string") continue;
    const trimmed = rawValue.trim();
    if (trimmed.length === 0 || Object.hasOwn(record, key)) continue;
    record[key] = trimmed;
  }
  return record;
}

function countMissingRequestedFields(
  records: readonly JsonObject[],
  requestedFields: readonly string[],
  aliasIndex: FieldAliasIndex | undefined
): number {
  if (records.length === 0) return requestedFields.length;
  let missing = 0;
  for (const field of requestedFields) {
    let present = 0;
    for (const record of records) {
      if (resolveRecordFieldValue(record, field, aliasIndex).found) present += 1;
    }
    if (present === 0 || present * 2 < records.length) missing += 1;
  }
  return missing;
}

/**
 * Keeps regular working-memory records when they cover `requestedFields`, or falls back
 * to the single-view summary record when regular rows are absent or miss requested fields.
 */
export function selectWorkingMemoryWithViewSummary(
  regularRecords: readonly JsonObject[],
  workingMemory: WorkingMemoryState,
  requestedFields: readonly string[] | undefined,
  aliasIndex: FieldAliasIndex | undefined
): readonly JsonObject[] {
  if (
    regularRecords.length > 0 &&
    requestedFields !== undefined &&
    requestedFields.length > 0 &&
    countMissingRequestedFields(regularRecords, requestedFields, aliasIndex) === 0
  ) {
    return regularRecords;
  }
  const summary = extractViewSummaryRecord(workingMemory);
  if (summary === undefined) return regularRecords;
  if (regularRecords.length === 0) return [summary];
  if (requestedFields === undefined || requestedFields.length === 0) return regularRecords;
  const regularMissing = countMissingRequestedFields(regularRecords, requestedFields, aliasIndex);
  const summaryMissing = countMissingRequestedFields([summary], requestedFields, aliasIndex);
  return summaryMissing < regularMissing ? [summary] : regularRecords;
}

/** Builds a `for_each` result entry preferring explicit item payloads and falling back to shaped detail rows. */
export function buildForEachDetailResultEntry(
  activeItemId: string,
  itemPayloads: readonly JsonValue[],
  extractedRows: readonly JsonObject[]
): JsonObject {
  const resultData: readonly JsonValue[] = itemPayloads.length > 0 ? itemPayloads : extractedRows;
  return {
    itemId: activeItemId,
    ...(resultData.length > 0 ? { data: [...resultData] } : {})
  };
}
