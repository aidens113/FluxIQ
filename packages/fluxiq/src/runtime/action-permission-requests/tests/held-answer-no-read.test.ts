// A run whose answer is already held makes no model call to read the instruction (t1144, WF-3). The read only
// fills the authority a raised question carries and what is stored with a Flow, so a replay of a Flow whose
// permission answer is held, or whose class is granted, never pays for it.
import { describe, expect, it, vi } from "vitest";
import { AutomationStudioActionPermissionGate, type AutomationStudioActionDeclaration } from "../index.ts";

const REFUND: AutomationStudioActionDeclaration = { consequences: ["move_money"], control: { name: "Refund", kind: "button" }, verb: "press" };
const STEP = { kind: "flow_step" as const, id: "orders.refund", ref: "main.s2" };

describe("the instruction read", () => {
  it("is not made for a class a held answer granted", async () => {
    const derive = vi.fn(async () => []);
    const run = new AutomationStudioActionPermissionGate({ stage: "authoring", deriveInstructed: derive });
    run.holdAnswer({ granted: ["move_money"], declined: [], requestId: "permission-request:start" });

    expect(await run.checkFor(STEP)(REFUND)).toEqual({ permitted: true });
    expect(derive).not.toHaveBeenCalled();
  });

  it("is not made for a class a held answer refused", async () => {
    const derive = vi.fn(async () => []);
    const run = new AutomationStudioActionPermissionGate({ stage: "authoring", deriveInstructed: derive });
    run.holdAnswer({ granted: [], declined: ["move_money"], requestId: "permission-request:start" });

    expect(await run.checkFor(STEP)(REFUND)).toMatchObject({ permitted: false, declined: true });
    expect(derive).not.toHaveBeenCalled();
  });

  it("is still made once, to fill the authority of a question that is raised", async () => {
    const derive = vi.fn(async () => []);
    const run = new AutomationStudioActionPermissionGate({ stage: "authoring", deriveInstructed: derive });

    expect(await run.checkFor(STEP)(REFUND)).toMatchObject({ permitted: false });
    expect(derive).toHaveBeenCalledTimes(1);
  });
});
