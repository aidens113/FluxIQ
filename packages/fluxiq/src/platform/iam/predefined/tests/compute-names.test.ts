import { describe, expect, it } from "vitest";
import { IAM_DECLARED_ACTIONS } from "../../catalog/index.ts";
import { compileIamPolicySet, evaluateIamRequest } from "../../evaluate/index.ts";
import { iamComputeFrn, iamPrincipalFrn, iamWorkspaceFrn } from "../../frn/index.ts";
import type { IamPolicy, IamPrincipal } from "../../types.ts";
import { IAM_ADMINISTRATOR_ACCESS, IAM_BILLING_ADMIN, IAM_OWNER_FULL_ACCESS, IAM_READ_ONLY_ACCESS, IAM_SERVICE_GUARDRAIL, IAM_USER_ACCESS } from "../index.ts";

// The compute names (fleet, D11 and D14): the install's own compute is its administrator's on local and
// self-hosted, never a hosted tenant's; a workspace's own pools are its administrator's everywhere.
const WS = "ws1";
const ALICE: IamPrincipal = { type: "user", id: "alice", workspaceId: WS, frn: iamPrincipalFrn("user", WS, "alice") };
const COMPUTE = ["compute:View", "compute:ManageHosts", "compute:ManageCloudAccounts", "compute:UsePool"];
const install = iamComputeFrn({ kind: "install" });
const installPool = iamComputeFrn({ kind: "install" }, { type: "pool", id: "default" });
const ownPool = iamComputeFrn({ kind: "workspace", workspaceId: WS }, { type: "pool", id: "own" });
const otherPool = iamComputeFrn({ kind: "workspace", workspaceId: "ws2" }, { type: "pool", id: "theirs" });

function decide(policy: IamPolicy, action: string, frn: string, profile: "service" | "local"): string {
  const guardrails = profile === "service" ? [IAM_SERVICE_GUARDRAIL] : [];
  const compiled = compileIamPolicySet({ identity: [policy], guardrails, sessions: [], boundary: null }, ALICE, WS);
  return evaluateIamRequest(compiled, ALICE, action, [{ frn }], { workspaceId: WS, origin: "panel", currentTimeMs: 0, profile }).decision;
}

describe("compute names", () => {
  it("are declared, managing hosts and cloud accounts destructive", () => {
    const declared = IAM_DECLARED_ACTIONS.filter((item) => item.action.startsWith("compute:"));
    expect(declared.map((item) => item.action)).toEqual(COMPUTE);
    expect(declared.filter((item) => item.destructive).map((item) => item.action)).toEqual(["compute:ManageHosts", "compute:ManageCloudAccounts"]);
  });

  it("give an owner and an administrator of a one-workspace install the install's compute", () => {
    for (const policy of [IAM_OWNER_FULL_ACCESS, IAM_ADMINISTRATOR_ACCESS]) {
      for (const action of COMPUTE) {
        expect(decide(policy, action, install, "local"), `${policy.name} ${action}`).toBe("allow");
        expect(decide(policy, action, installPool, "local"), `${policy.name} ${action}`).toBe("allow");
      }
    }
  });

  it("deny every hosted tenant the install's compute, administrators and owners included", () => {
    for (const policy of [IAM_OWNER_FULL_ACCESS, IAM_ADMINISTRATOR_ACCESS]) {
      for (const action of COMPUTE) {
        expect(decide(policy, action, install, "service"), `${policy.name} ${action}`).toBe("deny");
        expect(decide(policy, action, installPool, "service"), `${policy.name} ${action}`).toBe("deny");
      }
    }
  });

  it("give a workspace administrator its own pools on every profile, and never another workspace's", () => {
    for (const profile of ["service", "local"] as const) {
      for (const action of COMPUTE) {
        expect(decide(IAM_ADMINISTRATOR_ACCESS, action, ownPool, profile), `${profile} ${action}`).toBe("allow");
        expect(decide(IAM_ADMINISTRATOR_ACCESS, action, iamWorkspaceFrn(WS), profile), `${profile} ${action}`).toBe("allow");
        expect(decide(IAM_ADMINISTRATOR_ACCESS, action, otherPool, profile), `${profile} ${action}`).toBe("deny");
      }
    }
  });

  it("give users, read-only people and billing admins no compute action", () => {
    for (const policy of [IAM_USER_ACCESS, IAM_READ_ONLY_ACCESS, IAM_BILLING_ADMIN]) {
      for (const action of COMPUTE) {
        for (const frn of [install, installPool, ownPool, iamWorkspaceFrn(WS)]) expect(decide(policy, action, frn, "local"), `${policy.name} ${action} ${frn}`).toBe("deny");
      }
    }
  });
});
