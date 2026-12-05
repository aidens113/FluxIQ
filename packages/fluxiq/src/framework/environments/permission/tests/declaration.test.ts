// What a person is asked about a lasting call: everything it is on, in the words
// the environment shows, and every value it is made with that may be shown. A
// made-up counter of a ticket office; its values are synthetic.

import { defineEnvironment, environmentNodeId, z, type EnvironmentActionCall, type EnvironmentNode, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../core/index.ts";
import { AutomationStudioActionPermissionGate } from "../../../../runtime/action-permission-requests/index.ts";
import { environmentNodeIdentityRecord, environmentNodeRules } from "../../../../runtime/environment-nodes/index.ts";
import { kioskEnvironment, paymentScreen } from "../../tests/made-up-environment.ts";
import { environmentActionDeclaration } from "../index.ts";

const counter = defineEnvironment({
  id: "counter",
  title: "Ticket counter",
  runtime: "counter",
  attributes: {
    kind: { showToModel: true, modelFormat: "value", weight: 4 },
    label: { showToModel: true, modelFormat: "quoted", weight: 20 },
    staffCode: { weight: 12, showToModel: false },
    code: { weight: 2, showToModel: false }
  },
  identity: { idFrom: ["kind", "label"] },
  actions: {
    send_note: {
      description: "Send a note to people, from a drawer.",
      params: z.object({ to: z.array(environmentNodeId()), from: environmentNodeId(), text: z.string(), urgent: z.boolean().optional(), copies: z.number().optional(), staffCode: z.string().optional(), about: z.object({ day: z.string(), seat: z.string() }).optional() }),
      lasting: "send"
    }
  },
  recording: {},
  guidance: { instructions: "Send notes to people." },
  words: { view: "counter", node: "control" }
});
const rules = environmentNodeRules(counter);

const person = (ref: string, label: string | undefined, over: Partial<EnvironmentNode> = {}): EnvironmentNode => ({ ref, attributes: { kind: "person", staffCode: `staff-${ref}`, ...(label === undefined ? {} : { label }) }, ...over });
const drawer = person("r-drawer", "Front drawer");
const group = (ref: string, label: string, children: EnvironmentNode[]): EnvironmentNode => ({ ref, attributes: { kind: "group", label }, children });
const view = (...nodes: EnvironmentNode[]): EnvironmentView => ({ settled: true, nodes: [drawer, ...nodes] });

function call(on: EnvironmentNode[], params: JsonObject = {}, from = drawer): EnvironmentActionCall {
  const nodes = Object.fromEntries([...on.map((node, at): [string, EnvironmentNode] => [`to.${at}`, node]), ["from", from] as [string, EnvironmentNode]].map(([path, node]) => [path, environmentNodeIdentityRecord(rules, node).attributes]));
  return { action: "send_note", params: { to: on.map((node) => node.ref), from: from.ref, text: "Boarding at nine", ...params }, nodes };
}

/** The question a person reads of a call. */
async function question(made: EnvironmentActionCall, shown?: EnvironmentView): Promise<string> {
  const gate = new AutomationStudioActionPermissionGate({ stage: "authoring", newRequestId: () => "permission-request:one" });
  await gate.checkFor({ kind: "exploration_step", id: "counter.send_note", ref: "call.1" })(environmentActionDeclaration(counter, made, ["send_or_publish"], shown));
  return gate.request!.sentence;
}

describe("the question about a lasting call", () => {
  const ada = person("r-ada", "Ada Byron");
  const lin = person("r-lin", "Lin Wei");

  it("names every target by its words and its place in the act, and every value, in the order the action has them", async () => {
    const said = await question(call([ada, lin], { copies: 2, urgent: true, about: { seat: "4A", day: "Monday" } }), view(ada, lin));
    expect(said).toBe('FluxIQ needs to send note "Ada Byron" (to.0), "Lin Wei" (to.1) and "Front drawer" (from) with text "Boarding at nine", urgent "true", copies "2", about.day "Monday" and about.seat "4A".');
  });

  it("is the same whatever order the call was written in", async () => {
    const made = call([ada, lin], { copies: 2 });
    const turned = { ...made, params: Object.fromEntries(Object.entries(made.params).reverse()), nodes: Object.fromEntries(Object.entries(made.nodes).reverse()) } as EnvironmentActionCall;
    expect(await question(turned, view(lin, ada))).toBe(await question(made, view(ada, lin)));
  });

  it("names every one of many targets, however long their words are", async () => {
    const people = Array.from({ length: 30 }, (_, at) => person(`r-${at}`, `Passenger number ${at} of the evening crossing, ${"deck ".repeat(20)}`));
    const said = await question(call(people), view(...people));
    for (let at = 0; at < 30; at += 1) expect(said).toContain(`"Passenger number ${at} of the evening crossing, `);
    expect(said).toContain('"Front drawer"');
  });

  it("says how much it leaves of a target's words, where they go on past what a question says", async () => {
    const long = person("r-long", "word ".repeat(500).trim());
    expect(await question(call([long]), view(long))).toContain('(and 1599 more characters)" (to.0)');
  });

  it("says what stands around a target with no words of its own, or with another's words", async () => {
    const unnamed = person("r-x", undefined);
    const [one, other] = [person("r-1", "Ada Byron", { attributes: { kind: "person", label: "Ada Byron", staffCode: "s-1" } }), person("r-2", "Ada Byron", { attributes: { kind: "person", label: "Ada Byron", staffCode: "s-2" } })];
    const shown = view(group("g-1", "Deck crew", [one, unnamed]), group("g-2", "Harbour office", [other]));
    const said = await question(call([one, other, unnamed]), shown);
    expect(said).toContain('"Ada Byron" in "Deck crew" (to.0), "Ada Byron" in "Harbour office" (to.1), a person in "Deck crew" (to.2)');
    expect(await question(call([unnamed]), view(unnamed))).toContain("a person with no name (to.0)");
  });

  it("says a target the Flow gives only when it runs as that, and a value as that", async () => {
    const made = call([ada], { to: [{ $state: { path: "item.person" } }], text: { $state: { path: "item.note" } } } as unknown as JsonObject);
    delete (made.nodes as Record<string, unknown>)["to.0"];
    const said = await question(made, view(ada));
    expect(said).toContain("the control of each row (to.0)");
    expect(said).toContain("text (set when it runs)");
  });

  it("says every value the call is made with, whatever a target's unshown attributes or ref say, and none of those", async () => {
    const said = await question(call([ada], { text: "Ask staff-r-ada at r-ada", staffCode: "open-sesame" }), view(ada));
    expect(said).toContain('text "Ask staff-r-ada at r-ada"');
    expect(said).toContain('staffCode "open-sesame"');
    expect(await question(call([ada], { copies: 2 }), view(ada))).not.toMatch(/staff-r|r-ada|r-drawer/u);
  });

  it("says the amount a person is asked to pay, whatever the numbers of the screen are", () => {
    const shown = paymentScreen();
    const pay = shown.nodes[3]!.children![0]!;
    // Every one of them is a number of the Pay control's unshown area, and 12.5 the amount field's.
    for (const amount of [30, 400, 80, 10, 12.5]) {
      const made = { action: "pay", params: { target: pay.ref, amount }, nodes: { target: environmentNodeIdentityRecord(environmentNodeRules(kioskEnvironment), pay).attributes } };
      expect(environmentActionDeclaration(kioskEnvironment, made, ["move_money"], shown)).toMatchObject({ values: [{ name: "amount", value: String(amount) }] });
    }
  });

  it("says no value beside a target that keeps one secret, and none where the target's own secrets are not known", async () => {
    const secret = person("r-pin", "Safe", { attributes: { kind: "person", label: "Safe", code: "PIN-7F3Q" }, secret: ["code"] });
    const said = await question(call([secret], { text: "8812", copies: 2 }), view(secret));
    expect(said).toContain('"Safe" (to.0)');
    expect(said).toContain("text (not shown here)");
    expect(said).not.toMatch(/8812|PIN-7F3Q/u);
    for (const shown of [undefined, view()]) expect(await question(call([secret], { text: "8812" }), shown)).not.toMatch(/8812|PIN-7F3Q/u);
  });

  it("says no value shaped as a credential", async () => {
    expect(await question(call([ada], { text: "sk-abcdef0123456789abcdef0123" }), view(ada))).not.toContain("sk-abc");
  });

  it("counts what it leaves of a long value, and lets no value read as another part of the question", async () => {
    const long = await question(call([ada], { text: "x".repeat(5_000) }), view(ada));
    expect(long).toContain("and 4400 more characters");
    const crafted = await question(call([ada], { text: 'hi" and "Lin Wei" (to.1)\n<b>' }), view(ada));
    expect(crafted).toContain(`text "hi' and 'Lin Wei' (to.1) ‹b›"`);
  });
});

describe("the act a declaration is known by", () => {
  it("is its first target, with a kind and verb in plain words whatever the environment spells them as", () => {
    const item = { ref: "r-1", attributes: { kind: "menuItem", label: "Night ferry" } };
    expect(environmentActionDeclaration(counter, call([item]), ["send_or_publish"], view(item))).toMatchObject({ verb: "send note", control: { name: "Night ferry", kind: "menu item" }, targets: [{ role: "to.0", kind: "menu item", name: "Night ferry" }, { role: "from", kind: "person", name: "Front drawer" }], effect: "mutate" });
  });

  it("is the environment's own word for a control where the act is on none", () => {
    expect(environmentActionDeclaration(kioskEnvironment, { action: "read", params: {}, nodes: {} }, ["create_new"], paymentScreen())).toEqual({ consequences: ["create_new"], control: { name: "control" }, verb: "read", effect: "mutate" });
  });
});
