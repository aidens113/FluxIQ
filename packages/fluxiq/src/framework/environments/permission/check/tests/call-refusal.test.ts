// The environment's own check of a call before it is sent: what refuses, and in
// whose words.

import { describe, expect, it } from "vitest";
import { defineEnvironment, type Environment, type EnvironmentActionCall, type EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { AUTOMATION_STUDIO_NODE_WRITTEN_CODE } from "../../../../../runtime/llm/index.ts";
import { lockerEnvironment, lockers, lockerScreen } from "../../../evidence/run-node/tests/parcel-lockers.ts";
import { environmentCallRefusal } from "../index.ts";

type Check = (call: EnvironmentActionCall, view: EnvironmentView) => true | string;

const withCheck = (check: Check): Environment => defineEnvironment({ ...lockerEnvironment, check });
const call: EnvironmentActionCall = { action: "go", params: { screen: "vault" }, nodes: {} };
const refusal = (check: Check) => environmentCallRefusal({ environment: withCheck(check) }, call, lockerScreen());

describe("environmentCallRefusal", () => {
  it("asks the environment with the call and the view, and says why", () => {
    const asked: unknown[] = [];
    const refused = refusal((given, view) => {
      asked.push(given, view.context);
      return "The screen named is not one shown.";
    });
    expect(asked).toEqual([call, { screen: "main" }]);
    expect(refused).toEqual({ code: "environment.call_refused", message: "The screen named is not one shown." });
  });

  it("lets a call by only on true", () => {
    expect(refusal(() => true)).toBeUndefined();
    expect(environmentCallRefusal({ environment: lockerEnvironment }, call, lockerScreen())).toBeUndefined();
    for (const answer of [undefined, false, "", 1]) expect(refusal(() => answer as unknown as true)).toMatchObject({ code: "environment.call_refused" });
    expect(refusal(() => { throw new Error("staff-77"); })).toMatchObject({ code: "environment.call_refused" });
  });

  it("says the environment's own words as it wrote them, but for a credential, and not what it threw", () => {
    for (const words of ["staff-77", "r-release", "screen/release"]) expect(refusal(() => `Ask at ${words} first.`)?.message).toBe(`Ask at ${words} first.`);
    expect(JSON.stringify(refusal(() => "Use sk-abcdef0123456789abcdef0123 first."))).not.toContain("sk-abc");
    expect(JSON.stringify(refusal(() => { throw new Error("staff-77"); }))).not.toContain("staff-77");
  });
});

describe("a written step", () => {
  const environment = withCheck((made) => (made.action !== "enter" || made.params.text === "42" ? true : "That code is too short."));

  it("meets the check a live call meets, and is not asked of a value that exists only when the Flow runs", async () => {
    const { client, look, idOf, run } = lockers(environment);
    client.sendView(lockerScreen());
    const target = idOf(await look(), '"Code"');
    expect(await run("enter", { target, text: "4" }, { write: true })).toMatchObject({ resultCode: "environment.call_refused", evidence: { message: "That code is too short." } });
    expect((await run("enter", { target, text: "42" }, { write: true })).resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
    expect((await run("enter", { target, text: { $input: "code", test: "4" } }, { write: true })).resultCode).toBe(AUTOMATION_STUDIO_NODE_WRITTEN_CODE);
  });
});
