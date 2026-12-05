// Direct unit tests for `../lookup.ts`: call identity, foreseen reading (including twin-row resolution by
// target node), pressed-row selection, and act matching.

import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import {
  AutomationStudioAttemptActKnownTargets,
  AutomationStudioAttemptActLookup,
  AutomationStudioAttemptActRowTies,
  automationStudioAttemptActRowIdentity,
  type AutomationStudioAttemptActCall,
  type AutomationStudioAttemptActEntry,
  type AutomationStudioAttemptActNodeEvidence,
  type AutomationStudioAttemptActRecordData,
  type AutomationStudioAttemptActTargets
} from "../index.ts";

const lineNode = (line: number, label: string, account: number): JsonObject => ({ attributes: { kind: "line", label, account, line } });
const TWIN_A = lineNode(14, "Harbour Rope Makers 4", 4401);
const TWIN_B = lineNode(114, "Harbour Rope Makers 4", 4401);
const OTHER = lineNode(52, "Mill Lane Bakers 9", 5520);

const rowOf = (node: JsonObject): JsonObject => {
  const { label, account } = node.attributes as JsonObject;
  return { name: label!, account: account!, owed: 310, node: { rowNode: node } };
};

function evidenceOf(node: JsonObject): AutomationStudioAttemptActNodeEvidence {
  const attributes = node.attributes as Record<string, JsonValue>;
  return Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, { text: String(value), ...(name === "line" || name === "account" ? { exact: true as const } : {}) }]));
}

function nodeIn(value: JsonValue | undefined): JsonObject | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  if (typeof value.rowNode === "object" && value.rowNode !== null && !Array.isArray(value.rowNode)) return value.rowNode;
  return typeof value.attributes === "object" ? value : undefined;
}

const targetsPort: AutomationStudioAttemptActTargets = {
  read(_actionId, parameters) {
    const { target, ...inputs } = parameters;
    const node = nodeIn(target);
    if (typeof target === "string") return { ids: { target }, nodes: {}, inputs, names: [] };
    return node ? { ids: {}, nodes: { target: evidenceOf(node) }, inputs, names: [String((node.attributes as JsonObject).label)] } : undefined;
  },
  same: (_actionId, { differ }) => differ.length === 0,
  matches: (_actionId, { exactDiffers }) => !exactDiffers,
  rowNodes: (row) => {
    const node = nodeIn(row.node);
    return node ? [evidenceOf(node)] : [];
  },
  row: (row) => row,
  consequences: () => [],
  item: () => undefined,
  stands: () => false
};

function setup(place?: AutomationStudioAttemptActRecordData["place"]) {
  const entries: AutomationStudioAttemptActEntry[] = [];
  const ties = new AutomationStudioAttemptActRowTies();
  const targets = new AutomationStudioAttemptActKnownTargets(targetsPort, () => entries);
  const rows = [TWIN_A, OTHER, TWIN_B].map(rowOf);
  targets.noteRows(rows);
  ties.note(rows);
  let currentPlace = place;
  const lookup = new AutomationStudioAttemptActLookup({ entries: () => entries, targets, ties, place: () => currentPlace });
  return {
    entries,
    ties,
    targets,
    lookup,
    setPlace: (next: AutomationStudioAttemptActRecordData["place"]) => { currentPlace = next; }
  };
}

describe("AutomationStudioAttemptActLookup", () => {
  it("names each twin row separately by its target node in identityOf", () => {
    const { lookup } = setup();
    const rowA = automationStudioAttemptActRowIdentity(rowOf(TWIN_A))!;
    const rowB = automationStudioAttemptActRowIdentity(rowOf(TWIN_B))!;
    expect(rowA).not.toBe(rowB);

    const idA = lookup.identityOf("ledger.hold", { target: { rowNode: TWIN_A }, held: true }, undefined);
    const idB = lookup.identityOf("ledger.hold", { target: { rowNode: TWIN_B }, held: true }, undefined);
    expect(idA.named).toEqual([rowA]);
    expect(idB.named).toEqual([rowB]);
    expect(idA.rows).toEqual([]);
  });

  it("prefers target node row over ambiguous foreseen words in foreseenOf and pressedRows", () => {
    const { lookup } = setup();
    const rowA = automationStudioAttemptActRowIdentity(rowOf(TWIN_A))!;
    const rowB = automationStudioAttemptActRowIdentity(rowOf(TWIN_B))!;

    const byHandA: AutomationStudioAttemptActCall = {
      actionId: "ledger.hold",
      parameters: { target: "n1", held: true },
      consequences: ["modify_existing"],
      stage: "exploration",
      foreseen: { words: "Harbour Rope Makers 4", parameters: { target: TWIN_A, held: true } }
    };
    const byHandB: AutomationStudioAttemptActCall = {
      actionId: "ledger.hold",
      parameters: { target: "n2", held: true },
      consequences: ["modify_existing"],
      stage: "exploration",
      foreseen: { words: "Harbour Rope Makers 4", parameters: { target: TWIN_B, held: true } }
    };

    const foreseenA = lookup.foreseenOf(byHandA);
    const foreseenB = lookup.foreseenOf(byHandB);
    expect(foreseenA?.named).toEqual([rowA]);
    expect(foreseenB?.named).toEqual([rowB]);

    const idA = lookup.identityOf(byHandA.actionId, byHandA.parameters, undefined);
    expect(idA.named).toEqual([]);
    expect(lookup.pressedRows(byHandA, idA)).toEqual([rowA]);
  });

  it("falls back to foreseen words and then current place when no target node names a row", () => {
    const rowOther = automationStudioAttemptActRowIdentity(rowOf(OTHER))!;
    const rowA = automationStudioAttemptActRowIdentity(rowOf(TWIN_A))!;
    const { lookup } = setup({ rows: [rowA], path: "p/ledger" });

    const byWords: AutomationStudioAttemptActCall = {
      actionId: "ledger.hold",
      parameters: { target: "n9", held: true },
      consequences: ["modify_existing"],
      stage: "exploration",
      foreseen: { words: "Mill Lane Bakers 9" }
    };
    const foreseenWords = lookup.foreseenOf(byWords);
    expect(foreseenWords?.named).toEqual([rowOther]);
    expect([...(foreseenWords?.onPage ?? [])]).toEqual([]);

    const byPlace: AutomationStudioAttemptActCall = {
      actionId: "ledger.hold",
      parameters: { target: "n10", held: true },
      consequences: ["modify_existing"],
      stage: "exploration",
      foreseen: { words: "unmatched control" }
    };
    const foreseenPlace = lookup.foreseenOf(byPlace);
    expect(foreseenPlace?.named).toEqual([]);
    expect([...(foreseenPlace?.onPage ?? [])]).toEqual([rowA]);
  });

  it("matches an entry by foreseen row and action without cross-matching its twin row", () => {
    const { lookup } = setup();
    const rowA = automationStudioAttemptActRowIdentity(rowOf(TWIN_A))!;
    const callA: AutomationStudioAttemptActCall = {
      actionId: "ledger.hold",
      parameters: { target: "n1", held: true },
      consequences: ["modify_existing"],
      stage: "exploration",
      foreseen: { words: "Harbour Rope Makers 4", parameters: { target: TWIN_A, held: true } }
    };
    const callB: AutomationStudioAttemptActCall = {
      actionId: "ledger.hold",
      parameters: { target: "n2", held: true },
      consequences: ["modify_existing"],
      stage: "exploration",
      foreseen: { words: "Harbour Rope Makers 4", parameters: { target: TWIN_B, held: true } }
    };
    const frozenA = lookup.foreseenForm(callA)!;
    const entryA: AutomationStudioAttemptActEntry = {
      id: "act-a",
      what: "Held the line",
      where: "In the ledger",
      classes: ["modify_existing"],
      state: "landed",
      stage: "exploration",
      actions: ["ledger.hold"],
      keys: frozenA.keys,
      handleKeys: [],
      rows: [rowA],
      ...(frozenA.controls ? { controls: frozenA.controls } : {}),
      lookedSince: false,
      at: 1
    };

    expect(lookup.matchesForeseen(entryA, lookup.foreseenOf(callA)!)).toBe(true);
    expect(lookup.matchesForeseen(entryA, lookup.foreseenOf(callB)!)).toBe(false);
    expect(lookup.matches(entryA, frozenA)).toBe(true);
    expect(lookup.matches(entryA, lookup.foreseenForm(callB)!)).toBe(false);
  });
});
