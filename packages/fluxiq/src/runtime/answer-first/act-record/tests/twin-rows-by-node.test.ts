// Two rows a person sees as two, whose every column reads alike and only their own nodes tell apart (WE-3): a ledger
// where one record is entered on two lines. The call's target is the row's own node, the identity record Core wrote, and
// that node names which row the call is on, ahead of the words the domain says of it, which fit both rows alike.

import { describe, expect, it } from "vitest";
import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import { AutomationStudioAttemptActRecord, type AutomationStudioAttemptActCall, type AutomationStudioAttemptActNodeEvidence, type AutomationStudioAttemptActTargets } from "../index.ts";

const WORDS = { what: "Held the line", where: "In the ledger" };
const landed = { effectApplied: true, words: WORDS };

/** A line of the ledger as its node says it: the record's name and account, and the line it is entered on. */
const lineNode = (line: number, label: string, account: number): JsonObject => ({ attributes: { kind: "line", label, account, line } });
const TWIN = (line: number) => lineNode(line, "Harbour Rope Makers 4", 4401);
const OTHER = lineNode(52, "Mill Lane Bakers 9", 5520);

/** A row of a read: its columns, alike on the two twin lines, and the line's own node. */
const rowOf = (node: JsonObject): JsonObject => {
  const { label, account } = node.attributes as JsonObject;
  return { name: label!, account: account!, owed: 310, node: { rowNode: node } };
};

/** What says which node a line is, as an environment whose line and account are exact would say it. */
function evidenceOf(node: JsonObject): AutomationStudioAttemptActNodeEvidence {
  const attributes = node.attributes as Record<string, JsonValue>;
  return Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, { text: String(value), ...(name === "line" || name === "account" ? { exact: true as const } : {}) }]));
}

/** The node a value holds: a saved one, or a row's own. */
function nodeIn(value: JsonValue | undefined): JsonObject | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  if (typeof value.rowNode === "object" && value.rowNode !== null && !Array.isArray(value.rowNode)) return value.rowNode;
  return typeof value.attributes === "object" ? value : undefined;
}

/** A ledger environment's word on the nodes its acts are on: a node is another wherever an exact attribute differs. */
const targets: AutomationStudioAttemptActTargets = {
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

/** One pass of a run's repeat over the read, sent with the row's own node and no row: the node takes no item. */
const pass = (node: JsonObject): AutomationStudioAttemptActCall => {
  const parameters = { target: { rowNode: node }, held: true };
  return { actionId: "ledger.hold", parameters, consequences: ["modify_existing"], stage: "forward", foreseen: { words: String((node.attributes as JsonObject).label), parameters } };
};
/** A press by hand, by the id the view gave the line, foreseen as the saved node it names. */
const byHand = (node: JsonObject, id: string): AutomationStudioAttemptActCall => ({ actionId: "ledger.hold", parameters: { target: id, held: true }, consequences: ["modify_existing"], stage: "exploration", foreseen: { words: String((node.attributes as JsonObject).label), parameters: { target: node, held: true } } });

function ledger(): AutomationStudioAttemptActRecord {
  const record = new AutomationStudioAttemptActRecord({ targets });
  record.noteReadRows([TWIN(14), OTHER, TWIN(114)].map(rowOf));
  return record;
}

describe("two lines of one record, told apart only by their own nodes", () => {
  it("are two acts on a run's passes, and each is never done twice", () => {
    const record = ledger();
    for (const node of [TWIN(14), OTHER]) {
      expect(record.admit(pass(node)).kind).toBe("run");
      record.settled(pass(node), landed);
    }
    expect(record.admit(pass(TWIN(114))).kind).toBe("run");
    expect(record.admit(pass(TWIN(14))).kind).toBe("already_done");
    record.settled(pass(TWIN(114)), landed);
    expect(record.admit(pass(TWIN(114))).kind).toBe("already_done");
    expect([TWIN(14), OTHER, TWIN(114)].map((node) => record.rowDone(rowOf(node)))).toEqual([true, true, true]);
  });

  it("are two acts by hand, each named by the node its id stands for", () => {
    const record = ledger();
    record.settled(byHand(TWIN(14), "n1"), landed);
    expect(record.admit(byHand(TWIN(114), "n2")).kind).toBe("run");
    expect(record.admit(byHand(TWIN(14), "n3")).kind).toBe("already_done");
    expect(record.admit(pass(TWIN(14))).kind).toBe("already_done");
    expect(record.admit(pass(TWIN(114))).kind).toBe("run");
  });

  it("are two rows by the call's own node where nothing is foreseen, though the environment's matching would take one node for the other", () => {
    const record = new AutomationStudioAttemptActRecord({ targets: { ...targets, matches: () => true } });
    record.noteReadRows([TWIN(14), OTHER, TWIN(114)].map(rowOf));
    const bare = (node: JsonObject): AutomationStudioAttemptActCall => {
      const { foreseen: _foreseen, ...call } = pass(node);
      return call;
    };
    record.settled(bare(TWIN(14)), landed);
    expect(record.admit(bare(TWIN(114))).kind).toBe("run");
    expect(record.admit(bare(TWIN(14))).kind).toBe("already_done");
  });

  it("are one act while no read says which row the node is the node of, since the words fit both", () => {
    const record = new AutomationStudioAttemptActRecord({ targets });
    record.settled(pass(TWIN(14)), landed);
    record.noteReadRows([rowOf(TWIN(14))]);
    expect(record.admit({ ...pass(TWIN(114)), foreseen: { words: "Harbour Rope Makers 4" } }).kind).not.toBe("run");
  });
});
