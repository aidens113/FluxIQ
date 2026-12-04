// Where an action may be run: on the nodes that list it, and, for one that only
// observes and says so, on any node shown, though its line does not list it.

import { describe, expect, it } from "vitest";
import { defineEnvironment } from "@fluxiq/contracts/environment-nodes";
import { environmentCallRefusal } from "../../../permission/index.ts";
import { AUTOMATION_STUDIO_NODE_WRITTEN_CODE } from "../../../../../runtime/llm/index.ts";
import { resolveEnvironmentSavedTargets } from "../../../targets/index.ts";
import { environmentSystemInstructions } from "../../index.ts";
import { lockerEnvironment, lockerNode, lockers, lockerScreen } from "./parcel-lockers.ts";

async function setup() {
  const made = lockers();
  made.client.sendView(lockerScreen());
  const view = await made.look();
  return { ...made, view, id: (words: string) => made.idOf(view, words) };
}

describe("an action offered on every shown node", () => {
  it("runs on a node that lists no action, and is on no line", async () => {
    const { client, view, run, id } = await setup();
    expect(view).not.toContain("inspect");
    expect((await run("inspect", { target: id('"Waiting: 3 parcels"') })).resultCode).toBe("lockers.inspect.done");
    expect(client.commands.map((command) => command.target)).toEqual([{ ref: "r-status" }]);
  });

  it("is written, planned and run again there too", async () => {
    const { client, run, plan, id, record } = await setup();
    const target = id('"Waiting: 3 parcels"');
    expect((await run("inspect", { target }, { write: true })).resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect(await plan("inspect", { target })).toMatchObject({ status: "resolved" });
    expect((await run("inspect", { target: record(lockerScreen(), "r-status") }, { replay: "step" })).resultCode).toBe("core.replay.replayed");
    expect(client.commands).toHaveLength(1);
  });

  it("is not run on a node the client says is hidden now", async () => {
    const { client, context, run, id, record } = await setup();
    const shown = id('"Waiting: 3 parcels"');
    const hidden = lockerScreen();
    hidden.nodes[0] = { ...hidden.nodes[0]!, hidden: true };
    client.sendView(hidden);
    // Written, so that nothing waits for the node to be offered again.
    expect((await run("inspect", { target: shown }, { write: true })).resultCode).toBe("environment.action_not_offered");
    const again = resolveEnvironmentSavedTargets(context.rules, "inspect", context.environment.actions.inspect!, hidden, { target: record(lockerScreen(), "r-status") });
    expect(again).toMatchObject({ ok: false, code: "environment.action_not_offered" });
    expect(client.commands).toEqual([]);
  });
});

describe("every other action", () => {
  it("is refused on a node that does not list it, whether it acts or only reads", async () => {
    const { client, run, id } = await setup();
    const target = id('"Waiting: 3 parcels"');
    expect((await run("press", { target }, { consequences: [], write: true })).resultCode).toBe("environment.action_not_offered");
    expect((await run("totals", { target }, { write: true })).resultCode).toBe("environment.action_not_offered");
    expect((await run("press", { target }, { consequences: [] })).resultCode).toBe("environment.action_not_offered");
    expect(client.commands).toEqual([]);
  });
});

describe("an action that only observes and would lastingly act after all", () => {
  it("is refused", () => {
    const environment = defineEnvironment({ ...lockerEnvironment, lastingAct: (call) => (call.nodes.target?.label === "Seal" ? "delete" : undefined) });
    const call = (label: string) => ({ action: "inspect", params: { target: "n1" }, nodes: { target: { kind: "panel", label } } });
    const view = lockerScreen({ extra: [lockerNode("r-seal", { kind: "panel", label: "Seal" })] });
    expect(environmentCallRefusal({ environment }, call("Seal"), view)).toMatchObject({ code: "environment.action_not_offered" });
    expect(environmentCallRefusal({ environment }, call("Status"), view)).toBeUndefined();
  });
});

describe("the model's instructions", () => {
  it("say which actions run anywhere", () => {
    expect(environmentSystemInstructions(lockerEnvironment).text).toContain("Run on any control the screen shows, though its line does not list them: lockers.inspect.");
  });
});
