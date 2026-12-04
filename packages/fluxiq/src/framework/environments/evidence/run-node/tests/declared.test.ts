// A call that must say what it would lastingly do: refused on every way in when it
// does not, gated by what it says when it does, and let by when it says nothing lasts.

import { describe, expect, it } from "vitest";
import type { JsonObject } from "../../../../../core/index.ts";
import { AUTOMATION_STUDIO_NODE_WRITTEN_CODE } from "../../../../../runtime/llm/index.ts";
import { environmentSystemInstructions } from "../../index.ts";
import { lockerEnvironment, lockers, lockerScreen } from "./parcel-lockers.ts";

const UNDECLARED = "environment.consequences_undeclared";

async function setup() {
  const made = lockers();
  made.client.sendView(lockerScreen());
  const view = await made.look();
  return { ...made, id: (words: string) => made.idOf(view, words) };
}

describe("a live call", () => {
  it("of a press that declares nothing at all is refused before anyone is asked and before anything is sent", async () => {
    const { client, asked, run, id } = await setup();
    for (const extra of [{}, { consequences: null }]) {
      const refused = await run("press", { target: id('"Release"') }, extra);
      expect(refused).toMatchObject({ resultCode: UNDECLARED, effectApplied: false });
      expect(refused.draft).toBeUndefined();
    }
    expect(asked).toEqual([]);
    expect(client.commands).toEqual([]);
  });

  it("of a press that says it leaves nothing behind runs, and is asked of nobody", async () => {
    const { client, asked, run, id } = await setup();
    const result = await run("press", { target: id('"Release"') }, { consequences: [] });
    expect(result.resultCode).toBe("lockers.press.done");
    expect(asked).toEqual([]);
    expect(client.commands).toHaveLength(1);
  });

  it("of a press that declares a class is asked for it, and its step carries it", async () => {
    const { asked, run, id } = await setup();
    const result = await run("press", { target: id('"Release"') }, { consequences: ["send_or_publish"] });
    expect(asked).toEqual([["send_or_publish"]]);
    expect((result.draft!.ranWith as JsonObject).consequences).toEqual(["send_or_publish"]);
  });

  it("of an action that must declare only when a flag is true is refused only then", async () => {
    const { client, run, id } = await setup();
    expect((await run("enter", { target: id('"Code"'), text: "42" })).resultCode).toBe("lockers.enter.done");
    expect((await run("enter", { target: id('"Code"'), text: "42", submit: false })).resultCode).toBe("lockers.enter.done");
    expect((await run("enter", { target: id('"Code"'), text: "42", submit: true })).resultCode).toBe(UNDECLARED);
    expect(client.commands).toHaveLength(2);
    expect((await run("enter", { target: id('"Code"'), text: "42", submit: true }, { consequences: [] })).resultCode).toBe("lockers.enter.done");
  });
});

describe("a step", () => {
  it("written without saying is refused, and written with an answer is kept with it", async () => {
    const { run, id } = await setup();
    expect((await run("press", { target: id('"Release"') }, { write: true })).resultCode).toBe(UNDECLARED);
    const written = await run("press", { target: id('"Release"') }, { write: true, consequences: [] });
    expect(written.resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect((written.draft!.input as JsonObject).consequences).toEqual([]);
  });

  it("written with a flag only a run fills in must say, since it may be true", async () => {
    const { run, id } = await setup();
    const parameters = { target: id('"Code"'), text: "42", submit: { $input: "send", test: true } };
    expect((await run("enter", parameters, { write: true })).resultCode).toBe(UNDECLARED);
    expect((await run("enter", parameters, { write: true, consequences: [] })).resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
  });

  it("planned without saying is refused at its consequences, and planned with an answer is asked for what it says", async () => {
    const { asked, plan, id } = await setup();
    expect(await plan("press", { target: id('"Release"') })).toEqual({ status: "refused", issueCodes: [UNDECLARED], issues: [{ code: UNDECLARED, field: "consequences" }] });
    expect(asked).toEqual([]);
    expect(await plan("press", { target: id('"Release"') }, [])).toMatchObject({ status: "resolved" });
    expect(asked).toEqual([]);
    expect(await plan("press", { target: id('"Release"') }, ["move_money"])).toMatchObject({ status: "resolved" });
    expect(asked).toEqual([["move_money"]]);
  });

  it("run again without saying fails and sends nothing, and run again with an answer goes on", async () => {
    const { client, run, record } = await setup();
    const target = record(lockerScreen(), "r-release");
    const refused = await run("press", { target }, { replay: "step" });
    expect(refused).toMatchObject({ resultCode: "core.replay.failed", evidence: { ok: false, code: UNDECLARED } });
    expect(client.commands).toEqual([]);
    expect((await run("press", { target }, { replay: "step", consequences: [] })).resultCode).toBe("core.replay.replayed");
    expect(client.commands).toHaveLength(1);
  });
});

describe("the model's instructions", () => {
  it("say which actions must declare", () => {
    expect(environmentSystemInstructions(lockerEnvironment).text).toContain("Always give consequences, [] when it would leave nothing behind: lockers.press, lockers.enter.");
  });
});
