import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import { analyzeText } from "../grounding/index.ts";
import type { WorkingMemoryState } from "../working-memory/index.ts";

/** One flattened item record extracted by a `for_each` source goal. */
export type ForEachSourceItem = {
  readonly itemId: string;
  readonly record: JsonObject;
  readonly label?: string;
  readonly ref?: string;
  readonly address?: string;
  readonly tokens: ReadonlySet<string>;
};

/** Minimal structural shape required to score a candidate against a `for_each` item. */
export type ForEachCandidateLike = {
  readonly action: {
    readonly targetNodeId?: string;
  };
};

const EXPLICIT_ID_KEYS = [
  "id",
  "itemId",
  "identifier",
  "nodeId",
  "key",
  "code"
] as const;

const DIRECT_LABEL_KEYS = [
  "label",
  "title",
  "name",
  "term",
  "heading"
] as const;

const DIRECT_REF_KEYS = [
  "ref",
  "nodeId",
  "node_id",
  "targetRef",
  "target_ref",
  "term_ref",
  "termRef",
  "heading_ref",
  "headingRef",
  "link_ref",
  "linkRef",
  "item_ref",
  "itemRef"
] as const;

const DIRECT_ADDRESS_KEYS = [
  "address",
  "term_url",
  "termUrl",
  "term_href",
  "termHref",
  "term_address",
  "termAddress",
  "heading_url",
  "headingUrl",
  "heading_href",
  "headingHref",
  "url",
  "href",
  "link",
  "link_url",
  "linkUrl",
  "item_url",
  "itemUrl"
] as const;

const HEADING_KEY_RE = /^h[1-6](?:_|$)/i;
const LINK_OR_REF_SUFFIX_RE = /(?:_url|_href|_ref|_address|_link|Url|Href|Ref|Address)$/;
const HEADING_REF_KEY_RE = /^h[1-6](?:_.*)?_ref$/i;
const HEADING_ADDRESS_KEY_RE = /^h[1-6](?:_.*)?_(?:url|href|address|link)$/i;
const ANY_ADDRESS_SUFFIX_RE = /(?:_url|_href|_address)$/;

const NODE_ID_ATTRS = ["id", "itemId", "identifier", "key", "code", "ref"] as const;
const NODE_ADDRESS_ATTRS = ["address", "url", "href", "targetUrl", "link"] as const;
const NODE_LABEL_ATTRS = ["label", "title", "name", "heading", "text", "term"] as const;

function isJsonRecord(value: JsonValue): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTrimmedString(record: JsonObject, key: string): string | undefined {
  const value = record[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readIdScalar(record: JsonObject, key: string): string | undefined {
  const value = record[key];
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function hasPairedLinkKey(record: JsonObject, key: string): boolean {
  for (const suffix of ["_url", "_href", "_ref", "_address", "_link"]) {
    if (readTrimmedString(record, `${key}${suffix}`) !== undefined) return true;
  }
  return false;
}

function extractSourceItemLabel(record: JsonObject): string | undefined {
  for (const key of DIRECT_LABEL_KEYS) {
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }

  const headingKeys = Object.keys(record).filter(
    (key) => HEADING_KEY_RE.test(key) && !LINK_OR_REF_SUFFIX_RE.test(key)
  );
  for (const key of headingKeys) {
    if (!hasPairedLinkKey(record, key)) continue;
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  for (const key of headingKeys) {
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }

  return readTrimmedString(record, "text");
}

function extractSourceItemRef(record: JsonObject): string | undefined {
  for (const key of DIRECT_REF_KEYS) {
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  for (const key of Object.keys(record)) {
    if (!HEADING_REF_KEY_RE.test(key)) continue;
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  return undefined;
}

function extractSourceItemAddress(record: JsonObject): string | undefined {
  for (const key of DIRECT_ADDRESS_KEYS) {
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  for (const key of Object.keys(record)) {
    if (!HEADING_ADDRESS_KEY_RE.test(key)) continue;
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  for (const key of Object.keys(record)) {
    if (!ANY_ADDRESS_SUFFIX_RE.test(key)) continue;
    const value = readTrimmedString(record, key);
    if (value !== undefined) return value;
  }
  return undefined;
}

function deriveSourceItemId(
  record: JsonObject,
  ref: string | undefined,
  label: string | undefined,
  address: string | undefined
): string {
  for (const key of EXPLICIT_ID_KEYS) {
    const value = readIdScalar(record, key);
    if (value !== undefined) return value;
  }
  if (ref !== undefined) return ref;
  if (label !== undefined) return label;
  if (address !== undefined) return address;
  return JSON.stringify(record);
}

/** Extracts deduplicated source items from `for_each` source payloads preserving first-seen order. */
export function extractForEachSourceItems(
  payloads: readonly JsonValue[] | undefined
): readonly ForEachSourceItem[] {
  if (payloads === undefined || payloads.length === 0) return [];
  const items: ForEachSourceItem[] = [];
  const seenIds = new Set<string>();

  const pushRecord = (record: JsonObject): void => {
    const label = extractSourceItemLabel(record);
    const ref = extractSourceItemRef(record);
    const address = extractSourceItemAddress(record);
    const itemId = deriveSourceItemId(record, ref, label, address);
    if (seenIds.has(itemId)) return;
    seenIds.add(itemId);

    const tokens = new Set<string>();
    const tokenSources = [label, itemId !== address ? itemId : undefined];
    for (const raw of tokenSources) {
      if (raw === undefined || raw.length === 0) continue;
      const analyzed = analyzeText(raw);
      for (const tok of [...analyzed.tokens, ...analyzed.lemmas]) {
        if (tok.length > 0) tokens.add(tok);
      }
    }
    items.push({
      itemId,
      record,
      ...(label !== undefined ? { label } : {}),
      ...(ref !== undefined ? { ref } : {}),
      ...(address !== undefined ? { address } : {}),
      tokens
    });
  };

  for (const payload of payloads) {
    if (Array.isArray(payload)) {
      for (const entry of payload) {
        if (isJsonRecord(entry)) pushRecord(entry);
      }
      continue;
    }
    if (!isJsonRecord(payload)) continue;
    if (Array.isArray(payload.rows)) {
      for (const row of payload.rows) {
        if (isJsonRecord(row)) pushRecord(row);
      }
    } else {
      pushRecord(payload);
    }
  }

  return items;
}

/** Scores how strongly a candidate targets a specific `for_each` source item (0 = no match). */
export function scoreCandidateForForEachItem(
  candidate: ForEachCandidateLike,
  item: ForEachSourceItem,
  workingMemory: WorkingMemoryState
): number {
  const targetId = candidate.action.targetNodeId;
  if (targetId === undefined) return 0;
  if (targetId === item.itemId || (item.ref !== undefined && targetId === item.ref)) return 100;
  const resolvedRef = workingMemory.resolveRef(targetId);
  if (
    resolvedRef !== undefined &&
    (resolvedRef === item.itemId || (item.ref !== undefined && resolvedRef === item.ref))
  ) {
    return 100;
  }

  const node = workingMemory.nodes.get(targetId);
  if (node === undefined) return 0;

  const inspectIds = [node.nodeId];
  if (node.parentId !== undefined) inspectIds.push(node.parentId);

  let best = 0;
  for (const currentId of inspectIds) {
    const current = workingMemory.nodes.get(currentId);
    if (current === undefined) continue;
    if (item.address !== undefined) {
      for (const key of NODE_ADDRESS_ATTRS) {
        const value = current.attributes[key];
        if (typeof value === "string" && value.trim() === item.address) return 95;
      }
    }
    for (const key of NODE_ID_ATTRS) {
      const value = current.attributes[key];
      if (typeof value !== "string") continue;
      const trimmed = value.trim();
      if (trimmed === item.itemId || (item.ref !== undefined && trimmed === item.ref)) return 90;
    }
    for (const key of NODE_LABEL_ATTRS) {
      const value = current.attributes[key];
      if (typeof value !== "string" || value.trim().length === 0) continue;
      if (item.label !== undefined && value.trim().toLowerCase() === item.label.trim().toLowerCase()) {
        best = Math.max(best, 80);
        continue;
      }
      const analyzed = analyzeText(value);
      let overlap = 0;
      for (const tok of analyzed.tokens) {
        if (item.tokens.has(tok)) overlap += 1;
      }
      if (overlap > 0) best = Math.max(best, overlap * 10);
    }
  }
  return best;
}
