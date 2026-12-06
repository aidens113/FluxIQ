// Project declared views once, with their latest whole payload in one tail.
//
// **Every read stays in view until the same list's same page is read again (t1048).** A held group is one kind of view
// (`./view-groups.ts`), and the web domain's read rows are one: `read.extracted`. Held whole under one group,
// `holder:read`, each read replaced the last, so a read of a list's second page took the first page's rows out of the
// model's view. Run-mwvgjb8c-5a1f2ae3 read page 1 (15 rows, the right one among them), then page 2 (11 rows); from the
// next decision on, page 1's rows were in no request, and the model chose the cheapest row it could still see, on page 2.
// So a held view whose answer says which list it read is held per read of that list: by the list's `listKey`, the
// `place` its pager said and the address it read (`engine/automation/records/read/`: the domain makes the key from the
// site's structure, never from a handle, a call or its rows). Page 1 and page 2 of one list are two reads, and both stay;
// the same page of the same list read again replaces only its own earlier rows. A held view whose answer names no list
// keeps one group per holder, as before: nothing tells two of its reads apart, and nothing is invented to.
import { createHash } from "node:crypto";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import { automationStudioRecordReadHolders, automationStudioRecordReadListKey, automationStudioRecordReadPlace } from "../../../engine/automation/records/read/index.ts";
import type { AutomationStudioLlmEvidenceEntry } from "../context-window.ts";
import { AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID } from "../evidence-recall/tool-id.ts";
import { automationStudioLlmEvidenceViewGroups, type AutomationStudioLlmEvidenceViewGroup } from "./view-groups.ts";

type ViewGroup = AutomationStudioLlmEvidenceViewGroup & { group: string; toolId?: string };

/**
 * Each present declared member stays in its original property position, with
 * value {"core.view_reference":{callId,group}}. The reference identifies its
 * original result, never a successor. All other properties remain untouched.
 *
 * The dynamic core.current_view value is {groups:[{group,callId,holder?,value}]},
 * where value contains every present member of that group's latest result,
 * whole and in its original order. Top-level group is "top"; held groups are
 * "holder:<holder>", or "holder:<holder>:<read>" where the answer names the list
 * it read (header): one group per list, place and address read. Recall's restored
 * payload has its own tool-qualified group, independent of the client groups. An
 * absent member is not invented; an empty array/null is present and replaces that
 * group's previous view. Where a top member holds a declared group, its nested
 * members are references too: the independent holder group alone carries the
 * latest whole payload.
 */
export function automationStudioLlmEvidenceCurrentView(
  records: readonly AutomationStudioLlmEvidenceEntry[],
  observedStateKeys: readonly string[]
): { history: AutomationStudioLlmEvidenceEntry[]; currentView?: AutomationStudioLlmEvidenceEntry } {
  const declared = automationStudioLlmEvidenceViewGroups(observedStateKeys);
  const groups: ViewGroup[] = declared.map((group) => ({ ...group, group: group.holder === undefined ? "top" : `holder:${group.holder}` }));
  if (groups.length) groups.push({ members: ["restored"], toolId: AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID, group: `tool:${AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID}:restored` });
  /** Each shown group's latest view by its name, in the order the group first appeared, with the declared group it is one of. */
  const latest = new Map<string, { declared: ViewGroup; entry: JsonObject; recalledCallId?: string }>();
  /** Backward-only digest of large tabular row payloads already emitted in history, so prior entries stay byte-stable. */
  const seenRowPayloads = new Map<string, string>();
  const history = records.map(({ callId, toolId, value }) => {
    const replacements = new Map<string, Map<string, JsonValue>>();
    const present: Array<{ group: ViewGroup; name: string; payload: JsonObject }> = [];
    for (const group of groups) {
      if (group.toolId !== undefined && toolId !== group.toolId) continue;
      const holder = objectAt(value, group.holder);
      if (!holder) continue;
      const members = new Set(group.members);
      const payload: JsonObject = {};
      for (const [key, member] of Object.entries(holder)) {
        if (members.has(key)) payload[key] = member;
      }
      if (!Object.keys(payload).length) continue;
      const name = nameOf(group, value);
      present.push({ group, name, payload });
      const replacement = replacements.get(group.holder ?? "") ?? new Map<string, JsonValue>();
      for (const key of Object.keys(payload)) replacement.set(key, { "core.view_reference": { callId, group: name } });
      replacements.set(group.holder ?? "", replacement);
    }
    // A declared top-level member may itself hold another declared group.
    // Keep its metadata in the top payload, but show its nested members through
    // the independent held group, so a later top-only view cannot erase rows.
    const nested = new Map([...replacements].filter(([holder]) => holder !== ""));
    if (toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID && isObject(value) && Object.hasOwn(value, "restored")) {
      nested.set("", new Map([["restored", { "core.view_reference": { callId, group: `tool:${toolId}:restored` } }]]));
    }
    const recalledCallId = toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID && isObject(value) && typeof value.recalled === "string" ? value.recalled : undefined;
    for (const { group, name, payload } of present) {
      const shown = group.group === "top" ? project(payload, nested) : payload;
      const previous = group.group === "top" && recalledCallId === undefined ? latest.get(name) : undefined;
      const stableCallId = previous && previous.declared === group && typeof previous.entry.callId === "string" && JSON.stringify(previous.entry.value) === JSON.stringify(shown)
        ? previous.entry.callId
        : callId;
      latest.set(name, {
        declared: group,
        entry: { group: name, callId: stableCallId, ...(group.holder === undefined ? {} : { holder: group.holder }), value: shown },
        ...(recalledCallId !== undefined && group.toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID ? { recalledCallId } : {})
      });
    }
    return { callId, toolId, value: deduplicatedRowPayloads(project(value, replacements), callId, toolId, seenRowPayloads) };
  });
  if (!latest.size) return { history };
  const toolId = "core.current_view";
  const shown = groups.flatMap((group) => [...latest.values()]
    .filter((held) => held.declared === group)
    .map((held) => deduplicatedRecallEntry(held, latest)));
  return { history, currentView: { callId: toolId, toolId, value: { groups: shown } } };
}

/**
 * Strips recalled views that are already live in `core.current_view` (by exact `callId` or
 * identical live payload after normalizing per-capture `source` tokens), so recalling a view
 * never duplicates a large view/read payload into the uncached tail.
 */
function deduplicatedRecallEntry(
  held: { declared: ViewGroup; entry: JsonObject; recalledCallId?: string },
  latest: ReadonlyMap<string, { declared: ViewGroup; entry: JsonObject; recalledCallId?: string }>
): JsonObject {
  if (held.recalledCallId === undefined || held.declared.toolId !== AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID) return held.entry;
  const recalledId = held.recalledCallId;
  const entryValue = isObject(held.entry.value) ? held.entry.value : undefined;
  const restored = entryValue && isObject(entryValue.restored) ? entryValue.restored : undefined;
  if (!restored) return held.entry;
  const liveTopKeys = new Set<string>();
  const liveHeldKeys = new Map<string, Set<string>>();
  const liveTopValues = new Map<string, JsonValue[]>();
  const liveHeldValues = new Map<string, Map<string, JsonValue[]>>();
  for (const other of latest.values()) {
    if (other.declared.toolId === AUTOMATION_STUDIO_LLM_EVIDENCE_RECALL_TOOL_ID) continue;
    if (!isObject(other.entry.value)) continue;
    const sameCall = other.entry.callId === recalledId;
    if (other.declared.holder === undefined) {
      for (const [key, val] of Object.entries(other.entry.value)) {
        if (sameCall) liveTopKeys.add(key);
        const list = liveTopValues.get(key) ?? [];
        list.push(val);
        liveTopValues.set(key, list);
      }
    } else {
      const heldSet = sameCall ? (liveHeldKeys.get(other.declared.holder) ?? new Set<string>()) : undefined;
      const heldMap = liveHeldValues.get(other.declared.holder) ?? new Map<string, JsonValue[]>();
      for (const [key, val] of Object.entries(other.entry.value)) {
        if (heldSet) heldSet.add(key);
        const list = heldMap.get(key) ?? [];
        list.push(val);
        heldMap.set(key, list);
      }
      if (heldSet) liveHeldKeys.set(other.declared.holder, heldSet);
      liveHeldValues.set(other.declared.holder, heldMap);
    }
  }
  if (!liveTopKeys.size && !liveHeldKeys.size && !liveTopValues.size && !liveHeldValues.size) return held.entry;
  const trimmed: JsonObject = {};
  for (const [key, member] of Object.entries(restored)) {
    if (liveTopKeys.has(key) || (liveTopValues.get(key)?.some((live) => sameLiveViewValue(member, live)) ?? false)) continue;
    const heldKeys = liveHeldKeys.get(key);
    const heldVals = liveHeldValues.get(key);
    if ((heldKeys || heldVals) && isObject(member)) {
      const remaining: JsonObject = {};
      for (const [subKey, subVal] of Object.entries(member)) {
        if (heldKeys?.has(subKey) || (heldVals?.get(subKey)?.some((live) => sameLiveViewValue(subVal, live)) ?? false)) continue;
        remaining[subKey] = subVal;
      }
      if (Object.keys(remaining).length) trimmed[key] = remaining;
      continue;
    }
    trimmed[key] = member;
  }
  return {
    ...held.entry,
    value: {
      ...entryValue,
      restored: Object.keys(trimmed).length ? trimmed : { alreadyInCurrentView: true, callId: recalledId }
    }
  };
}

function sameLiveViewValue(left: JsonValue, right: JsonValue, leftSource?: string, rightSource?: string): boolean {
  if (left === right) return true;
  if (typeof left === "string" && typeof right === "string") {
    if (leftSource !== undefined && rightSource !== undefined) {
      return left.replaceAll(leftSource, "<source>") === right.replaceAll(rightSource, "<source>");
    }
    return false;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameLiveViewValue(item, right[index]!, leftSource, rightSource));
  }
  if (isObject(left) && isObject(right)) {
    const nextLeftSource = sourceToken(left) ?? leftSource;
    const nextRightSource = sourceToken(right) ?? rightSource;
    const leftKeys = Object.keys(left);
    if (leftKeys.length !== Object.keys(right).length) return false;
    return leftKeys.every((key) => Object.hasOwn(right, key) && sameLiveViewValue(left[key]!, right[key]!, nextLeftSource, nextRightSource));
  }
  return false;
}

function sourceToken(record: JsonObject): string | undefined {
  return typeof record.source === "string" && record.source.length >= 6 && !/\s/u.test(record.source) ? record.source : undefined;
}

/**
 * The group a result's view of `group` is held under (header): the declared group's own name, or, for a held group
 * whose answer names the list it read, that name and the read's identity. The identity is a digest of the list's key,
 * the place and the address, so a reference stays short and reads the same on every request.
 */
function nameOf(group: ViewGroup, value: JsonValue): string {
  if (group.holder === undefined || group.toolId !== undefined) return group.group;
  const path = [group.holder, group.members[0] ?? ""];
  const listKey = automationStudioRecordReadListKey(value, path);
  if (listKey === undefined) return group.group;
  const read = JSON.stringify([listKey, automationStudioRecordReadPlace(value, path) ?? null, addressOf(value, path) ?? null]);
  return `${group.group}:${createHash("sha256").update(read).digest("hex").slice(0, 12)}`;
}

/** The address the read was made on: its holder's `url` (the web domain's read says it there), else a `location` beside it or on the answer. */
function addressOf(value: JsonValue, path: readonly string[]): string | undefined {
  for (const holder of automationStudioRecordReadHolders(value, path)) {
    for (const said of [holder.url, holder.location]) if (typeof said === "string" && said !== "") return said;
  }
  return undefined;
}

function objectAt(value: JsonValue, holder?: string): JsonObject | undefined {
  if (!isObject(value)) return undefined;
  const selected = holder === undefined ? value : value[holder];
  return selected !== undefined && isObject(selected) ? selected : undefined;
}

function project(value: JsonValue, replacements: ReadonlyMap<string, ReadonlyMap<string, JsonValue>>): JsonValue {
  if (!replacements.size || !isObject(value)) return value;
  const projected: JsonObject = {};
  const top = replacements.get("");
  for (const [key, member] of Object.entries(value)) {
    if (top?.has(key)) {
      projected[key] = top.get(key)!;
      continue;
    }
    const held = replacements.get(key);
    if (!held || !isObject(member)) {
      projected[key] = member;
      continue;
    }
    const holder: JsonObject = {};
    for (const [name, item] of Object.entries(member)) holder[name] = held.has(name) ? held.get(name)! : item;
    projected[key] = holder;
  }
  return projected;
}

const DUPLICATE_ROW_BYTES = 512;

/** Deduplicates repeated large row matrices in `history` against strictly earlier entries so history remains append-only and prefix-stable. */
function deduplicatedRowPayloads(value: JsonValue, callId: string, toolId: string, seen: Map<string, string>): JsonValue {
  if (!isObject(value)) return value;
  if (isObject(value.data)) {
    const compacted = compactRowContainer(value.data, callId, seen);
    return compacted === value.data ? value : { ...value, data: compacted };
  }
  if (toolId === "core.show_more") return compactRowContainer(value, callId, seen);
  return value;
}

function compactRowContainer(container: JsonObject, callId: string, seen: Map<string, string>): JsonObject {
  if (!Array.isArray(container.rows) || !Array.isArray(container.columns) || container.rows.length === 0) return container;
  if (Buffer.byteLength(JSON.stringify(container.rows), "utf8") < DUPLICATE_ROW_BYTES) return container;
  const columns = container.columns.map((column) => (isObject(column) && typeof column.name === "string" ? column.name : column));
  const digest = createHash("sha256").update(JSON.stringify({ columns, rows: container.rows })).digest("hex");
  const earlier = seen.get(digest);
  if (earlier === undefined) {
    seen.set(digest, callId);
    return container;
  }
  const compacted: JsonObject = {};
  for (const [key, entry] of Object.entries(container)) {
    if (key === "rows" || key === "columns") continue;
    compacted[key] = entry;
  }
  compacted.rowsSameAs = earlier;
  compacted.sameRowCount = container.rows.length;
  return compacted;
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
