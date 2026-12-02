// A lasting press or plan step and the notes Core gives it about its witness (t791 fixes 2 and 3),
// split from action-permissions.test.ts when that file passed its line budget.

import { describe, expect, it, vi } from "vitest";
import type { AutomationStudioActionDeclaration } from "../../../action-permission-requests/index.ts";
import { automationStudioFlowBootstrapActionPermissions } from "../action-permissions.ts";
import { type AutomationStudioSiteResetCalls } from "../site-reset/index.ts";

describe("a trusted client floor at the bootstrap reset boundary", () => {
  const ACTION: AutomationStudioActionDeclaration = {
    effect: "observe", consequences: [], actionEffect: { effectClass: "commit", permissionConsequences: ["modify_existing"] },
    control: { name: "Keep", kind: "button", place: "c:keep", state: "s:off", scope: "p:shelf" }, verb: "press"
  };

  it("puts the effective union to the witness admission and returns its actual stamp", async () => {
    const admitStep = vi.fn<NonNullable<AutomationStudioSiteResetCalls["admitStep"]>>(() => ({ via: "control" }));
    const siteReset: AutomationStudioSiteResetCalls = {
      claim: () => ({ kind: "none" }), target: () => ({ kind: "admit", on: "own", allowed: [] }), explored: () => undefined, admitStep
    };
    const permissions = automationStudioFlowBootstrapActionPermissions({ permittedConsequences: [], instructionIds: [], siteReset, executeTool: async () => ({}) });
    const stamped: unknown[] = [];
    expect(await permissions.planStep({ definitionId: "demo.keep", ref: "main.keep", witnessed: (stamp) => stamped.push(stamp) })(ACTION)).toEqual({ permitted: true });
    expect(admitStep).toHaveBeenCalledWith({ effect: "mutate", consequences: ["modify_existing"], control: { name: null, kind: null, place: "c:keep", state: "s:off", scope: "p:shelf" } }, "demo.keep", { ref: "main.keep" });
    expect(stamped).toEqual([{ via: "control" }]);
    expect(permissions.declarations()[0]).toMatchObject({ action: { effect: "mutate" }, consequences: ["modify_existing"], permitted: true });
  });

  it("keeps a refused inverse target unacted and shows its client classes to the ledger", async () => {
    const target = vi.fn<AutomationStudioSiteResetCalls["target"]>(() => ({ kind: "refused", evidence: { code: "candidate.undo_unrelated" } }));
    const siteReset: AutomationStudioSiteResetCalls = {
      claim: () => ({ kind: "undo", undo: { act: "own-act", allowed: ["modify_existing"] } }), target, explored: () => undefined
    };
    let effects = 0;
    const permissions = automationStudioFlowBootstrapActionPermissions({
      permittedConsequences: [], instructionIds: [], siteReset,
      executeTool: async (call) => {
        const answer = await call.permission!(ACTION);
        if (answer.permitted) effects += 1;
        return { kind: "llm_evidence_tool_execution", evidence: { ok: answer.permitted }, effectApplied: answer.permitted };
      }
    });
    expect(await permissions.executeTool({ callId: "undo", toolId: "custom.keep", value: { undoes: "own-act" } })).toMatchObject({ resultCode: "candidate.undo_unrelated", effectApplied: false });
    expect(target).toHaveBeenCalledWith("own-act", { effect: "mutate", consequences: ["modify_existing"], control: { place: "c:keep", state: "s:off", scope: "p:shelf" } });
    expect(effects).toBe(0);
    expect(permissions.declarations()).toEqual([]);
  });
});
