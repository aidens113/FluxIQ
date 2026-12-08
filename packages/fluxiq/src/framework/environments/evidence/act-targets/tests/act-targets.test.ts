// A lasting act on an environment's node is known again whatever moved, and two nodes are two acts: on the kiosk,
// through the gate an attempt sends its calls through, and through a saved Flow's own steps.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioAttemptActSeed, AutomationStudioAttemptActRecord } from "../../../../../runtime/answer-first/act-record/index.ts";
import { environmentNodeIdentityRecord } from "../../../../../runtime/environment-nodes/index.ts";
import { environmentRowNode } from "../../../targets/index.ts";
import { ticketKioskContext, ticketNode } from "../../../targets/tests/ticket-kiosk.ts";
import { kioskNode, paymentScreen, receiptScreen } from "../../../tests/made-up-environment.ts";
import { environmentActTargets } from "../index.ts";
import { kioskTask, SCOPE, ticketRows } from "./kiosk-acts.ts";

const MOVED = { payAt: { x: 10, y: 520 }, payPath: "screen/footer/second/pay", payRef: "r-other", payFirst: false };
const DONE = "attempt.act_already_done";
const MONEY = ["move_money"];

/** Pay's identity record as a saved step holds it, at a place. */
function payRecord(y: number, path: string, over: JsonObject = {}): JsonObject {
  return { target: { attributes: { role: "button", text: "Pay", handle: "pay", path, area: { x: 10, y, width: 80, height: 30 }, ...over } }, amount: 12.5 };
}

describe("a landed act whose node moved", () => {
  it("is not made again by the next attempt, which meets the node at another place", async () => {
    const first = kioskTask(paymentScreen());
    await first.open();
    await first.act("pay", { target: first.id('"Pay"'), amount: 12.5 }, MONEY);
    expect(first.record.acts()).toMatchObject([{ state: "landed", classes: ["move_money"] }]);

    const second = kioskTask(paymentScreen(MOVED), automationStudioAttemptActSeed({ data: first.record.data() }));
    await second.open();
    const again = await second.act("pay", { target: second.id('"Pay"'), amount: 12.5 }, MONEY);
    expect(again.resultCode).toBe(DONE);
    expect(second.sent()).toBe(0);
  });

  it("is not made again in its own attempt, after the node went and came back elsewhere, under the id it had", async () => {
    const task = kioskTask(paymentScreen());
    await task.open();
    const before = task.id('"Pay"');
    await task.act("pay", { target: before, amount: 12.5 }, MONEY);
    task.context.client.sendView(receiptScreen());
    await task.open();
    task.context.client.sendView(paymentScreen(MOVED));
    await task.open();
    // The node that came back is the same node, so Core names it by the id it had (t1180).
    expect(task.id('"Pay"')).toBe(before);
    expect((await task.act("pay", { target: { handle: task.id('"Pay"') } as JsonObject, amount: 12.5 }, MONEY)).resultCode).toBe(DONE);
    expect(task.sent()).toBe(1);
  });

  it("is not made again by a saved step that holds it at another place, nor sent by a step whose act was only begun", async () => {
    const task = kioskTask(paymentScreen());
    await task.open();
    await task.act("pay", { target: task.id('"Pay"'), amount: 12.5 }, MONEY);
    const { record } = task;
    expect(record.carried({ actionId: "kiosk.pay", parameters: payRecord(400, "screen/actions/pay") })).toBeDefined();
    expect(record.carried({ actionId: "kiosk.pay", parameters: { ...payRecord(90, "screen/top/pay"), consequences: MONEY } })).toBeDefined();
    expect(record.stepDone({ actionId: "kiosk.pay", parameters: payRecord(90, "screen/top/pay") })).toBe(true);

    const begun = kioskTask(paymentScreen()).record;
    await begun.begun({ actionId: "kiosk.pay", parameters: payRecord(400, "screen/actions/pay"), consequences: MONEY, stage: "run" });
    expect(begun.admit({ actionId: "kiosk.pay", parameters: payRecord(520, "screen/footer/pay"), consequences: MONEY, stage: "run" }).kind).toBe("look_first");
  });

  it("stays known by what it was seen as, whatever it says of itself now and whatever one look left out", () => {
    const { record } = kioskTask(paymentScreen());
    record.settled({ actionId: "kiosk.pay", parameters: payRecord(400, "a/pay"), consequences: MONEY, stage: "run" }, { effectApplied: true, words: { what: "", where: "" } });
    expect(record.carried({ actionId: "kiosk.pay", parameters: payRecord(520, "b/pay", { value: "pressed", pin: "x" }) })).toBeDefined();
    const { handle: _handle, ...bare } = (payRecord(520, "b/pay").target as JsonObject).attributes as JsonObject;
    expect(record.carried({ actionId: "kiosk.pay", parameters: { target: { attributes: bare }, amount: 12.5 } })).toBeDefined();
  });

  it("is known by its node also where it was tied to a row that nothing names now", () => {
    const { record } = kioskTask(paymentScreen());
    record.noteReadRows([{ title: "Ferry" }, { title: "Night boat" }]);
    const call = (id: string, y: number) => ({ actionId: "kiosk.pay", parameters: { target: id, amount: 12.5 }, foreseen: { parameters: payRecord(y, `at/${y}`) }, consequences: MONEY, stage: "exploration" as const });
    record.settled(call("naaaa", 400), { effectApplied: true, words: { what: "", where: "" }, actedOn: "item 1/2 (Ferry)" });
    expect(record.acts()[0]!.rowIdentity).toBeDefined();
    expect(record.admit(call("nbbbb", 520)).kind).toBe("already_done");
  });

  it("keeps every form it was seen in across attempts", () => {
    const act = (record: AutomationStudioAttemptActRecord, over: JsonObject) => record.settled({ actionId: "kiosk.pay", parameters: payRecord(400, "a/pay", over), consequences: MONEY, stage: "run" }, { effectApplied: true, words: { what: "", where: "" } });
    const earlier = kioskTask(paymentScreen()).record;
    act(earlier, {});
    act(earlier, { role: "BUTTON", pin: 3 });
    const later = kioskTask(paymentScreen()).record;
    act(later, {});
    const seed = automationStudioAttemptActSeed({ data: later.data(), earlier: earlier.data() })!;
    expect(seed.acts.map(({ targets }) => targets!.length)).toEqual([2]);
  });

  it("is kept beside a Flow with no word of the view in it, and read back whole", async () => {
    const task = kioskTask(paymentScreen());
    await task.open();
    await task.act("pay", { target: task.id('"Pay"'), amount: 12.5 }, MONEY);
    const data = task.record.data();
    expect(JSON.stringify(data.acts[0]!.targets)).not.toMatch(/Pay|button|screen\/|"pay"|400/u);
    expect(new AutomationStudioAttemptActRecord({ seed: JSON.parse(JSON.stringify(data)) }).data()).toEqual(data);
  });
});

describe("another node", () => {
  it("is another act: another control, another exact name; and another input waits for a look", async () => {
    const { record } = kioskTask(paymentScreen());
    record.settled({ actionId: "kiosk.pay", parameters: payRecord(400, "a/pay"), consequences: MONEY, stage: "run" }, { effectApplied: true, words: { what: "", where: "" } });
    const free = (parameters: JsonObject, actionId = "kiosk.pay") => record.admit({ actionId, parameters, consequences: MONEY, stage: "run" }).kind;
    expect(free(payRecord(400, "a/pay"))).toBe("already_done");
    expect(free(payRecord(400, "a/pay", { text: "Pay later", handle: "pay-later" }))).toBe("run");
    expect(free(payRecord(400, "a/pay", { handle: "pay-other" }))).toBe("run");
    expect(free({ ...payRecord(400, "a/pay"), amount: 20 })).toBe("look_first");
    // However little it weighs, a value compared exactly that differs is another node.
    record.settled({ actionId: "kiosk.pay", parameters: payRecord(1, "c/pay", { handle: "pay-desk", pin: 1 }), consequences: MONEY, stage: "run" }, { effectApplied: true, words: { what: "", where: "" } });
    expect(free(payRecord(9, "d/pay", { handle: "pay-desk", pin: 1 }))).toBe("already_done");
    expect(free(payRecord(1, "c/pay", { handle: "pay-desk", pin: 2 }))).toBe("run");
    expect(free({ target: payRecord(400, "a/pay").target! }, "kiosk.tap")).toBe("run");
    // Two fields given the same words are two acts: what was typed is no target.
    record.settled({ actionId: "kiosk.type", parameters: { target: { attributes: { role: "field", text: "Name" } }, text: "Ada" }, consequences: ["change_existing"], stage: "run" }, { effectApplied: true, words: { what: "", where: "" } });
    expect(free({ target: { attributes: { role: "field", text: "Nickname" } }, text: "Ada" }, "kiosk.type")).toBe("run");
  });

  it("is told from its twin in the next row by the run's own ids, and each is done once", async () => {
    const task = kioskTask(ticketRows(["Harbour tour", "Night ferry"]));
    // The second press takes the list away, and the act's own ids with it.
    task.context.client.answer = () => {
      if (task.sent() > 1) task.context.client.sendView(receiptScreen());
      return { status: "succeeded" };
    };
    await task.open();
    const [harbour, night] = [task.id('"Add"', 0), task.id('"Add"', 1)];
    expect((await task.act("pay", { target: harbour, amount: 1 }, MONEY)).resultCode).toBe("kiosk.pay.done");
    expect((await task.act("pay", { target: harbour, amount: 1 }, MONEY)).resultCode).toBe(DONE);
    expect((await task.act("pay", { target: night, amount: 1 }, MONEY)).resultCode).toBe("kiosk.pay.done");
    // Its control went with the list, so the press is refused before the record is asked.
    expect((await task.act("pay", { target: night, amount: 1 }, MONEY)).resultCode).toBe("environment.node.gone");
    expect(task.sent()).toBe(2);
    expect(new Set(task.record.acts().map(({ id }) => id)).size).toBe(2);
    expect(automationStudioAttemptActSeed({ data: task.record.data() })!.acts).toHaveLength(2);
  });

  it("is the act already made when it changed places with its twin, whatever ids the two then have", async () => {
    const task = kioskTask(ticketRows(["Harbour tour", "Night ferry"]));
    task.context.client.answer = () => {
      task.context.client.sendView(ticketRows(["Night ferry", "Harbour tour"], { status: { "Harbour tour": "Added" } }));
      return { status: "succeeded" };
    };
    await task.open();
    await task.act("pay", { target: task.id('"Add"', 0), amount: 1 }, MONEY);
    expect((await task.act("pay", { target: task.id('"Add"', 1), amount: 1 }, MONEY)).resultCode).toBe(DONE);
    expect(task.sent()).toBe(1);
  });

  it("is told from its twin by its row, once a read has named the rows, also in the next attempt and in another order", async () => {
    const titles = ["Harbour tour", "Night ferry", "Island pass"];
    const first = kioskTask(ticketRows(titles));
    await first.open();
    first.record.noteReadRows(titles.map((title) => ({ title })));
    await first.act("pay", { target: first.id('"Add"', 0), amount: 1 }, MONEY);

    const second = kioskTask(ticketRows(["Night ferry", "Island pass", "Harbour tour"], { status: { "Harbour tour": "Added" } }), automationStudioAttemptActSeed({ data: first.record.data() }));
    await second.open();
    expect((await second.act("pay", { target: second.id('"Add"', 2), amount: 1 }, MONEY)).resultCode).toBe(DONE);
    expect((await second.act("pay", { target: second.id('"Add"', 0), amount: 1 }, MONEY)).resultCode).toBe("kiosk.pay.done");
    expect(second.sent()).toBe(1);
  });

  it("is held with its twin where nothing tells them apart: neither its attributes, nor the run's ids, nor a row", async () => {
    const first = kioskTask(ticketRows(["Harbour tour", "Night ferry"]));
    await first.open();
    await first.act("pay", { target: first.id('"Add"', 0), amount: 1 }, MONEY);
    const second = kioskTask(ticketRows(["Night ferry", "Harbour tour"]), automationStudioAttemptActSeed({ data: first.record.data() }));
    await second.open();
    expect((await second.act("pay", { target: second.id('"Add"', 1), amount: 1 }, MONEY)).resultCode).toBe(DONE);
    expect(second.sent()).toBe(0);
  });
});

describe("what the environment says an act does", () => {
  it("makes a call lasting that declared nothing: it is on the record before it is sent, and not made again", async () => {
    const task = kioskTask(paymentScreen());
    await task.open();
    let before: JsonObject | undefined;
    task.context.client.answer = () => {
      before = task.record.data().acts.map(({ state, classes }) => ({ state, classes }))[0] as JsonObject | undefined;
      return { status: "succeeded" };
    };
    await task.act("pay", { target: task.id('"Pay"'), amount: 12.5 });
    expect(before).toEqual({ state: "may_have_landed", classes: ["move_money"] });
    expect((await task.act("pay", { target: task.id('"Pay"'), amount: 12.5 })).resultCode).toBe(DONE);
    await task.act("tap", { target: task.id('"Send"') });
    expect((await task.act("tap", { target: task.id('"Send"') })).resultCode).toBe(DONE);
    expect(task.sent()).toBe(2);
    expect(task.record.acts().map(({ classes }) => classes)).toEqual([["move_money"], ["send_or_publish"]]);
  });
});

describe("a target below the top level, and a row's own node", () => {
  const context = ticketKioskContext();
  const targets = environmentActTargets(context, (ask) => ask(), SCOPE);
  const saved = (title: string, at: number) => environmentNodeIdentityRecord(context.rules, ticketNode(title, at)) as unknown as JsonObject;
  const rowNode = (title: string, at: number) => environmentRowNode(context.rules, ticketNode(title, at)) as unknown as JsonObject;
  const landed = { effectApplied: true, words: { what: "", where: "" } };

  it("is read wherever the action takes one", () => {
    const record = new AutomationStudioAttemptActRecord({ targets });
    const compare = (first: JsonObject, second: JsonObject): JsonObject => ({ columns: [{ name: "Price", node: first }], next: { control: second } });
    const call = (parameters: JsonObject) => ({ actionId: "kiosk.compare", parameters, consequences: ["send_or_publish"], stage: "run" as const });
    record.settled(call(compare(saved("Ferry", 0), saved("Send receipt", 4))), landed);
    expect(record.admit(call(compare(saved("Ferry", 7), saved("Send receipt", 1)))).kind).toBe("already_done");
    expect(record.admit(call(compare(saved("Night boat", 0), saved("Send receipt", 4)))).kind).toBe("run");
    expect(record.admit(call(compare(saved("Ferry", 0), saved("Send a copy", 4)))).kind).toBe("run");
  });

  it("is one node whether a step saved it or a row gave it", () => {
    const record = new AutomationStudioAttemptActRecord({ targets });
    record.settled({ actionId: "kiosk.pay", parameters: { target: saved("Ferry", 0) }, consequences: MONEY, stage: "exploration" }, landed);
    expect(record.carried({ actionId: "kiosk.pay", parameters: { target: rowNode("Ferry", 3) } })).toBeDefined();
    expect(record.carried({ actionId: "kiosk.pay", parameters: { target: rowNode("Night boat", 0) } })).toBeUndefined();
  });

  it("is one row wherever its node stands, and two rows where only their nodes differ", () => {
    const record = new AutomationStudioAttemptActRecord({ targets });
    const row = (title: string, at: number): JsonObject => ({ price: "12", node: rowNode(title, at) });
    const call = (title: string, at: number) => ({ actionId: "kiosk.pay", parameters: { target: rowNode(title, at) }, row: row(title, at), consequences: MONEY, stage: "run" as const });
    record.settled(call("Ferry", 0), landed);
    expect(record.rowDone(row("Ferry", 6))).toBe(true);
    expect(record.admit(call("Ferry", 6)).kind).toBe("already_done");
    expect(record.rowDone(row("Night boat", 0))).toBe(false);
    expect(record.admit(call("Night boat", 0)).kind).toBe("run");
  });

  it("ties an act by hand to no row where every row's node reads the same", () => {
    const twin = (at: number) => ({ attributes: { role: "button", text: "Add", path: `screen/tickets/${at}/add` } });
    const rows = ["Ferry", "Night boat"].map((title, at): JsonObject => ({ title, node: { rowNode: twin(at) } }));
    const record = new AutomationStudioAttemptActRecord({ targets });
    record.settled({ actionId: "kiosk.pay", parameters: { target: twin(0) }, consequences: MONEY, stage: "exploration" }, landed);
    record.noteReadRows(rows);
    expect(rows.map((row) => record.rowDone(row))).toEqual([false, false]);
  });

  it("ties an act by hand to the row whose node it was on, whether the rows are read after it or before", () => {
    const rows = ["Ferry", "Night boat", "Island pass"].map((title, at): JsonObject => ({ price: "12", node: rowNode(title, at + 4) }));
    const byHand = (title: string) => ({ actionId: "kiosk.pay", parameters: { target: "nabcd" }, foreseen: { parameters: { target: saved(title, 0) } }, consequences: MONEY, stage: "exploration" as const });
    const pass = (at: number) => ({ actionId: "kiosk.pay", parameters: { target: rows[at]!.node! }, row: rows[at]!, consequences: MONEY, stage: "forward" as const });
    for (const readFirst of [true, false]) {
      const record = new AutomationStudioAttemptActRecord({ targets });
      if (readFirst) record.noteReadRows(rows);
      record.settled(byHand("Ferry"), landed);
      if (!readFirst) record.noteReadRows(rows);
      expect(rows.map((_row, at) => record.admit(pass(at)).kind), String(readFirst)).toEqual(["already_done", "run", "run"]);
      expect(rows.map((row) => record.rowDone(row))).toEqual([true, false, false]);
      record.settled(pass(1), landed);
      expect(record.admit({ ...byHand("Night boat"), parameters: { target: "nwxyz" } }).kind).toBe("already_done");
      expect(record.admit({ ...byHand("Island pass"), parameters: { target: "nwxyz" } }).kind).toBe("run");
    }
  });
});

describe("a node told only by where it stands", () => {
  it("is one where it stands, and another elsewhere", () => {
    const { record } = kioskTask(paymentScreen());
    const at = (path: string) => ({ actionId: "kiosk.tap", parameters: { target: environmentNodeIdentityRecord({ environmentId: "kiosk", attributes: {}, identity: { idFrom: [] } }, kioskNode("r", { path })) as unknown as JsonObject }, consequences: MONEY, stage: "run" as const });
    record.settled(at("screen/corner"), { effectApplied: true, words: { what: "", where: "" } });
    expect(record.admit(at("screen/corner")).kind).toBe("already_done");
    expect(record.admit(at("screen/middle")).kind).toBe("run");
  });
});
