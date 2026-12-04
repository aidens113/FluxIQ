// Which calls are the same lasting act on an environment's control, and which are close to it: on the kiosk, in the
// attempt that made the first and in the one that carries the task on.

import { describe, expect, it } from "vitest";
import { environmentNodeId, type Environment, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { z } from "@fluxiq/sdk";
import type { JsonObject } from "../../../../../core/index.ts";
import { automationStudioAttemptActSeed, AutomationStudioAttemptActRecord, parseAutomationStudioAttemptActRecordData, type AutomationStudioAttemptActCall } from "../../../../../runtime/answer-first/act-record/index.ts";
import { environmentNodeIdentityRecord } from "../../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment, kioskNode, paymentScreen } from "../../../tests/made-up-environment.ts";
import { environmentUncountedText } from "../uncounted-text.ts";
import { kioskTask, ticketRows } from "./kiosk-acts.ts";

const MONEY = ["move_money"];
const SEND = ["send_or_publish"];
/** The kiosk, where a person can also leave a message at a control, or announce one to the whole hall. */
const messageKiosk: Environment = {
  ...kioskEnvironment,
  actions: {
    ...kioskEnvironment.actions,
    message: { description: "Leave a message.", params: z.object({ target: environmentNodeId(), text: z.string(), note: z.string().optional(), userHandle: z.string().optional(), link: z.string().optional() }), lasting: "send" },
    announce: { description: "Announce a text.", params: z.object({ text: z.string(), label: z.string().optional() }), lasting: "send" }
  }
};
const LANDED = { effectApplied: true, words: { what: "", where: "" } };
const UNCERTAIN = { effectApplied: false, uncertain: true, words: { what: "", where: "" } };

/** A Pay that reads as any other, at a place. */
const payNode = (ref: string, path: string, y: number, text = "Pay", over: JsonObject = {}): EnvironmentNode => kioskNode(ref, { role: "button", text, path, area: { x: 10, y, width: 80, height: 30 }, ...over }, ["tap", "pay"]);
/** A checkout with Pay at its top and again at its foot. */
const twins = (): EnvironmentView => ({ settled: true, nodes: [
  kioskNode("r-heading", { role: "heading", text: "Checkout", path: "screen/heading" }),
  payNode("r-top", "screen/top/pay", 10),
  kioskNode("r-total", { role: "label", text: "Total 12.50", path: "screen/total" }),
  payNode("r-foot", "screen/foot/pay", 700)
] });

type Task = ReturnType<typeof kioskTask>;
async function opened(view: EnvironmentView, earlier?: AutomationStudioAttemptActRecord): Promise<Task> {
  const task = kioskTask(view, earlier && automationStudioAttemptActSeed({ data: earlier.data() }), messageKiosk);
  await task.open();
  return task;
}

/** A call as the gate reads it: the id it names, and the form it would be sent in. */
function call(task: Task, node: EnvironmentNode, id: string, inputs: JsonObject = { amount: 12.5 }, action = "pay", classes: readonly string[] = MONEY): AutomationStudioAttemptActCall {
  const saved = environmentNodeIdentityRecord(task.context.rules, node) as unknown as JsonObject;
  return { actionId: `kiosk.${action}`, parameters: { target: id, ...inputs }, foreseen: { parameters: { target: saved, ...inputs } }, consequences: classes, stage: "exploration" };
}

describe("a control shown twice in one view", () => {
  const [, top, , foot] = twins().nodes as [EnvironmentNode, EnvironmentNode, EnvironmentNode, EnvironmentNode];

  it("is one act: already done once the first landed", async () => {
    const task = await opened(twins());
    const [topId, footId] = [task.id('"Pay"', 0), task.id('"Pay"', 1)];
    expect(topId).not.toBe(footId);
    task.record.settled(call(task, top, topId), LANDED);
    expect(task.record.admit(call(task, foot, footId)).kind).toBe("already_done");
    const next = await opened(twins(), task.record);
    expect(next.record.admit(call(next, foot, next.id('"Pay"', 1))).kind).toBe("already_done");
  });

  it("is one act: held while the first's effect is unknown, before a look and after, in this attempt and the next", async () => {
    const task = await opened(twins());
    const [topId, footId] = [task.id('"Pay"', 0), task.id('"Pay"', 1)];
    task.record.settled(call(task, top, topId), UNCERTAIN);
    expect(task.record.admit(call(task, foot, footId))).toMatchObject({ kind: "look_first", unknown: true });
    const next = await opened(twins(), task.record);
    expect(next.record.admit(call(next, foot, next.id('"Pay"', 1)))).toMatchObject({ kind: "look_first", unknown: true });
    task.record.looked();
    expect(task.record.admit(call(task, foot, footId))).toMatchObject({ kind: "look_first", unknown: true });
  });

  it("is not sent again through the gate, which says what the model can do next", async () => {
    const task = await opened(twins());
    const [topId, footId] = [task.id('"Pay"', 0), task.id('"Pay"', 1)];
    await task.act("pay", { target: topId, amount: 12.5 }, MONEY);
    const answer = await task.act("pay", { target: footId, amount: 12.5 }, MONEY);
    expect(answer.resultCode).toBe("attempt.act_already_done");
    expect(String((answer.evidence as JsonObject).instruction)).toMatch(/nothing shows the two are for different things.*count it as done.*read what tells the two apart/su);
    expect(task.sent()).toBe(1);
  });

  it("is settled as the act it repeats after the look, when the engine doubted the first, whatever the view shows by then", async () => {
    const task = await opened(twins());
    const [topId, footId] = [task.id('"Pay"', 0), task.id('"Pay"', 1)];
    task.record.settled(call(task, top, topId), { ...LANDED, step: "node:n1" });
    task.record.doubted("node:n1");
    const again = call(task, foot, footId);
    task.record.admit(again);
    task.record.looked();
    expect(task.record.admit(again).kind).toBe("run");
    await task.record.begun(again);
    task.record.settled(again, LANDED);
    expect(task.record.acts().map(({ state }) => state)).toEqual(["landed"]);
  });
});

describe("a control in the rows of a list", () => {
  it("is another act in a row that reads otherwise, whichever of them is in doubt, and one act twice in one row", async () => {
    const titles = ["Harbour tour", "Night ferry"];
    for (const outcome of [LANDED, UNCERTAIN]) {
      const task = await opened(ticketRows(titles));
      const add = (at: number) => kioskNode("r", { role: "button", text: "Add", path: `screen/tickets/${at}/add` }, ["tap", "pay"]);
      const first = call(task, add(0), task.id('"Add"', 0));
      task.record.admit(first);
      task.record.settled(first, outcome);
      expect(task.record.admit(call(task, add(1), task.id('"Add"', 1))).kind).toBe("run");
      expect(task.record.admit(call(task, add(0), task.id('"Add"', 0))).kind).not.toBe("run");
    }
  });

  it("is one act in rows that read the same, where nothing says they are two", async () => {
    const task = await opened(ticketRows(["Harbour tour", "Harbour tour "]));
    const add = (at: number) => kioskNode("r", { role: "button", text: "Add", path: `screen/tickets/${at}/add` }, ["tap", "pay"]);
    const first = call(task, add(0), task.id('"Add"', 0));
    task.record.admit(first);
    task.record.settled(first, LANDED);
    expect(task.record.admit(call(task, add(1), task.id('"Add"', 1))).kind).toBe("already_done");
  });
});

describe("a control with other inputs", () => {
  const pay = payNode("r-pay", "screen/pay", 400);
  const view = (node = pay): EnvironmentView => ({ settled: true, nodes: [kioskNode("r-heading", { role: "heading", text: "Checkout", path: "screen/heading" }), node] });
  const HELLO = { text: "Hello" };
  /** A control's action, the class it is gated on, what it was first sent with, and what it is sent with now. */
  const OTHERS: [string, string, readonly string[], JsonObject, JsonObject][] = [
    ["another amount", "pay", MONEY, { amount: 12.5 }, { amount: 20 }],
    ["other words", "message", SEND, HELLO, { text: "Hello there" }],
    ["an option given", "message", SEND, HELLO, { ...HELLO, note: "quick" }],
    ["an option left out", "message", SEND, { ...HELLO, note: "quick" }, HELLO],
    ["another option", "message", SEND, { ...HELLO, note: "quick" }, { ...HELLO, note: "slow" }],
    ["another person", "message", SEND, { ...HELLO, userHandle: "ada" }, { ...HELLO, userHandle: "bo" }],
    ["another address", "message", SEND, { ...HELLO, link: "https://a.example/one" }, { ...HELLO, link: "https://b.example/one" }]
  ];

  it.each(OTHERS)("waits for a look while the first may have happened: %s", async (_name, action, classes, first, inputs) => {
    const task = await opened(view());
    task.record.settled(call(task, pay, task.id('"Pay"'), first, action, classes), UNCERTAIN);
    const next = await opened(view(), task.record);
    for (const { record, id, context } of [task, next]) {
      const other = call({ context } as Task, pay, id('"Pay"'), inputs, action, classes);
      expect(record.admit(other).kind).toBe("look_first");
      expect(record.admit(other).kind).toBe("look_first");
      record.looked();
      expect(record.admit(other).kind).toBe("run");
    }
  });

  it.each(OTHERS)("is made after the model is told what landed and looked since: %s", async (_name, action, classes, first, inputs) => {
    const task = await opened(view());
    task.record.settled(call(task, pay, task.id('"Pay"'), first, action, classes), LANDED);
    const next = await opened(view(), task.record);
    for (const { record, id, context } of [task, next]) {
      const other = call({ context } as Task, pay, id('"Pay"'), inputs, action, classes);
      record.looked();
      expect(record.admit(other)).toMatchObject({ kind: "look_first", act: { state: "landed" } });
      expect(record.admit(other).kind).toBe("look_first");
      record.looked();
      expect(record.admit(other).kind).toBe("run");
      record.settled(other, LANDED);
      // Each landing is told once: the one just made is told of before the next.
      const third = call({ context } as Task, pay, id('"Pay"'), action === "pay" ? { amount: 99 } : { text: "Goodbye" }, action, classes);
      expect(record.admit(third).kind).toBe("look_first");
      record.looked();
      expect(record.admit(third).kind).toBe("run");
      expect(record.admit(call({ context } as Task, pay, id('"Pay"'), first, action, classes)).kind).toBe("already_done");
    }
  });

  it("is told of again when the act was doubted after it landed, and landed again", async () => {
    const { record, id, context } = await opened(view());
    const first = call({ context } as Task, pay, id('"Pay"'));
    const other = call({ context } as Task, pay, id('"Pay"'), { amount: 20 });
    record.settled(first, { ...LANDED, step: "step.pay" });
    record.admit(other);
    record.looked();
    expect(record.admit(other).kind).toBe("run");
    record.doubted("step.pay");
    expect(record.admit(other)).toMatchObject({ kind: "look_first", act: { state: "may_have_landed" } });
    record.looked();
    record.settled(first, LANDED);
    expect(record.admit(other)).toMatchObject({ kind: "look_first", act: { state: "landed" } });
  });

  it("is told of through the gate, and sent once a call that reads has followed", async () => {
    const task = await opened(paymentScreen());
    const id = task.id('"Pay"');
    await task.act("pay", { target: id, amount: 12.5 }, MONEY);
    const told = await task.act("pay", { target: id, amount: 20 }, MONEY);
    expect(told.resultCode).toBe("attempt.act_look_first");
    expect((told.evidence as JsonObject).act).toMatchObject({ state: "landed" });
    expect(String((told.evidence as JsonObject).instruction)).toMatch(/other inputs.*count it as done.*make it again/su);
    await task.open();
    expect((await task.act("pay", { target: id, amount: 20 }, MONEY)).resultCode).toBe("kiosk.pay.done");
    expect(task.sent()).toBe(2);
  });

  it("is the same control where its label carries a count or a price, and where its id still names it", async () => {
    const priced = payNode("r-pay", "screen/pay", 400, "Pay $12.50 (2 items)");
    const repriced = payNode("r-pay", "screen/pay", 400, "Pay $30 (1 item)");
    const first = await opened(view(priced));
    first.record.settled(call(first, priced, first.id('"Pay')), UNCERTAIN);
    const next = await opened(view(repriced), first.record);
    expect(next.record.admit(call(next, repriced, next.id('"Pay'))).kind).toBe("look_first");
    const relabelled = payNode("r-pay", "screen/pay", 400, "Once more");
    expect(first.record.admit(call(first, relabelled, first.id('"Pay'), { amount: 20 })).kind).toBe("look_first");
  });

  it("is the same control where the environment's matching finds it by the rest of what it says, and another where it does not", async () => {
    const named = payNode("r-pay", "screen/pay", 400, "Pay", { handle: "pay" });
    const task = await opened(view(named));
    task.record.settled(call(task, named, task.id('"Pay"')), UNCERTAIN);
    const admit = (node: EnvironmentNode, action = "pay", classes: readonly string[] = MONEY) => task.record.admit(call(task, node, "nzzzz", { amount: 1 }, action, classes)).kind;
    expect(admit(payNode("r", "a/pay", 1, "Settle up", { handle: "pay" }))).toBe("look_first");
    expect(admit(payNode("r", "a/pay", 1, "Pay", { handle: "pay-later" }))).toBe("run");
    expect(admit(payNode("r", "a/pay", 1, "Give back"))).toBe("run");
    expect(admit(named, "pay", ["send_or_publish"])).toBe("run");
    expect(admit(named, "pay", [])).toBe("run");
    expect(admit(named, "tap")).toBe("run");
  });

  it("is another act on a row that reads otherwise, and for a call that carries its row", async () => {
    const task = await opened(ticketRows(["Harbour tour", "Night ferry"]));
    const add = (at: number) => kioskNode("r", { role: "button", text: "Add", path: `screen/tickets/${at}/add` }, ["tap", "pay"]);
    const first = call(task, add(0), task.id('"Add"', 0));
    task.record.admit(first);
    task.record.settled(first, UNCERTAIN);
    expect(task.record.admit(call(task, add(1), task.id('"Add"', 1), { amount: 20 })).kind).toBe("run");
    expect(task.record.admit(call(task, add(0), task.id('"Add"', 0), { amount: 20 })).kind).toBe("look_first");
    expect(task.record.admit({ ...call(task, add(0), "nzzzz", { amount: 20 }), row: { title: "Island pass" } }).kind).toBe("run");
  });

  it("is no other input where its action does not declare it, since that is never sent", async () => {
    const task = await opened(view());
    task.record.settled(call(task, pay, task.id('"Pay"')), LANDED);
    expect(task.record.admit(call(task, pay, task.id('"Pay"'), { amount: "12.5", consequences: MONEY, why: "asked" })).kind).toBe("already_done");
  });

  it("is held for an action that takes no control too, and leaves free what asks for it several times", async () => {
    const task = await opened(view());
    const announce = (parameters: JsonObject): AutomationStudioAttemptActCall => ({ actionId: "kiosk.announce", parameters, consequences: SEND, stage: "exploration" });
    task.record.settled(announce({ text: "Hello" }), UNCERTAIN);
    expect(task.record.admit(announce({ text: "Hello there" })).kind).toBe("look_first");
    expect(task.record.admit(announce({ text: "Hello", label: "urgent" })).kind).toBe("look_first");

    const asked = new AutomationStudioAttemptActRecord({ targets: task.targets, asked: () => 2 });
    asked.settled(call(task, pay, "nzzzz"), LANDED);
    expect(asked.admit(call(task, pay, "nzzzz", { amount: 20 })).kind).toBe("run");
  });
});

describe("what is kept of a label with figures in it", () => {
  it("is read back whole, with no word of it, and tells nothing where the figure is all it says", async () => {
    const priced = payNode("r-pay", "screen/pay", 400, "Pay $12.50");
    const task = await opened({ settled: true, nodes: [priced] });
    task.record.settled(call(task, priced, task.id('"Pay')), LANDED);
    const data = JSON.parse(JSON.stringify(task.record.data())) as JsonObject;
    const [form] = (data.acts as JsonObject[])[0]!.targets as JsonObject[];
    expect(JSON.stringify(form!.nodes)).not.toMatch(/Pay|12\.50/iu);
    expect((form!.nodes as Record<string, Record<string, JsonObject>>).target!.text).toMatchObject({ uncounted: expect.any(String) });
    expect(parseAutomationStudioAttemptActRecordData(data)).toMatchObject({ ok: true });
    expect(new AutomationStudioAttemptActRecord({ seed: JSON.parse(JSON.stringify(data)) as ReturnType<AutomationStudioAttemptActRecord["data"]> }).data()).toEqual(data);
  });

  it.each([
    ["pay $12.50 (2 items)", "pay"], ["pay 30 usd", "pay"], ["checkout (1 item) now", "checkout now"], ["cart (2) checkout", "cart checkout"],
    ["pay · €4", "pay"], ["pay:", "pay"], ["save draft", "save draft"], ["$10", ""], ["delete 12 messages", "delete"], ["3x night ferry", "night ferry"]
  ])("%s", (text, bare) => {
    expect(environmentUncountedText(text)).toBe(bare);
  });
});
