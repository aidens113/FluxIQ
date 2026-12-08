import { describe, expect, it } from "vitest";
import { IAM_DECLARED_ACTIONS } from "../../catalog/index.ts";
import { compileIamPolicySet, evaluateIamRequest } from "../../evaluate/index.ts";
import { iamPrincipalFrn, iamWorkspaceFrn } from "../../frn/index.ts";
import type { IamPolicy, IamPrincipal } from "../../types.ts";
import { IAM_ADMINISTRATOR_ACCESS, IAM_BILLING_ADMIN, IAM_READ_ONLY_ACCESS, IAM_USER_ACCESS } from "../index.ts";

const WS = "ws1";
const ALICE: IamPrincipal = { type: "user", id: "alice", workspaceId: WS, frn: iamPrincipalFrn("user", WS, "alice") };
const workspace = iamWorkspaceFrn(WS);
const environment = `frn:fluxiq:environments:${WS}:environment/e1`;

function decide(policy: IamPolicy, action: string, frn: string, ownerId?: string): string {
  const compiled = compileIamPolicySet({ identity: [policy], guardrails: [], sessions: [], boundary: null }, ALICE, WS);
  return evaluateIamRequest(compiled, ALICE, action, [{ frn, ...(ownerId === undefined ? {} : { ownerId }) }], { workspaceId: WS, origin: "panel", currentTimeMs: 0 }).decision;
}

describe("declared actions", () => {
  it("name the I-IAM actions, none destructive (compute: compute-names.test.ts)", () => {
    const named = IAM_DECLARED_ACTIONS.filter((item) => !item.action.startsWith("compute:"));
    expect(named.map((item) => item.action)).toEqual([
      "environments:View",
      "environments:TakeControl",
      "commerce:ManageBilling",
      "commerce:ViewInvoices",
      "commerce:SetSpendingLimit",
      "data:Read",
      "data:Export",
      "data:ManageConnections"
    ]);
    expect(named.some((item) => item.destructive)).toBe(false);
  });
});

describe("BillingAdmin", () => {
  it.each(["commerce:ManageBilling", "commerce:ViewInvoices", "commerce:SetSpendingLimit", "iam:GetBillingStatus", "iam:StartCheckout"])("allows %s on the workspace", (action) => {
    expect(decide(IAM_BILLING_ADMIN, action, workspace)).toBe("allow");
  });

  it.each(["studio:GetFlow", "secrets:UseKey", "gateway:ListBrowsers", "environments:View", "environments:TakeControl", "data:Read", "data:Export", "data:ManageConnections"])("reaches no %s", (action) => {
    expect(decide(IAM_BILLING_ADMIN, action, workspace)).toBe("deny");
    expect(decide(IAM_BILLING_ADMIN, action, environment)).toBe("deny");
  });
});

describe("FluxIQUserAccess on the new services", () => {
  it("watches and takes control of a cloud browser, and reaches no commerce", () => {
    for (const action of ["environments:View", "environments:TakeControl"]) {
      expect(decide(IAM_USER_ACCESS, action, workspace), action).toBe("allow");
      expect(decide(IAM_USER_ACCESS, action, environment), action).toBe("allow");
    }
    for (const action of ["commerce:ManageBilling", "commerce:ViewInvoices", "commerce:SetSpendingLimit"]) expect(decide(IAM_USER_ACCESS, action, workspace), action).toBe("deny");
  });

  it("reads and exports data only where it owns the resource, and never manages connections", () => {
    const data = `frn:fluxiq:data:${WS}:connection/c1`;
    for (const action of ["data:Read", "data:Export"]) {
      expect(decide(IAM_USER_ACCESS, action, data, "alice"), action).toBe("allow");
      expect(decide(IAM_USER_ACCESS, action, data, "bob"), action).toBe("deny");
      expect(decide(IAM_USER_ACCESS, action, data), action).toBe("deny");
      expect(decide(IAM_USER_ACCESS, action, workspace), action).toBe("deny");
    }
    expect(decide(IAM_USER_ACCESS, "data:ManageConnections", data, "alice")).toBe("deny");
    expect(decide(IAM_USER_ACCESS, "data:ManageConnections", workspace)).toBe("deny");
  });
});

describe("FluxIQAdministratorAccess and FluxIQReadOnlyAccess on the new services", () => {
  it("lets the administrator reach every new service on the workspace and its resources", () => {
    for (const action of ["environments:TakeControl", "commerce:ManageBilling", "data:ManageConnections"]) {
      expect(decide(IAM_ADMINISTRATOR_ACCESS, action, workspace), action).toBe("allow");
    }
    expect(decide(IAM_ADMINISTRATOR_ACCESS, "environments:View", environment)).toBe("allow");
  });

  it("lets the read-only policy watch a cloud browser and read data, and nothing that writes", () => {
    expect(decide(IAM_READ_ONLY_ACCESS, "environments:View", environment)).toBe("allow");
    expect(decide(IAM_READ_ONLY_ACCESS, "data:Read", workspace)).toBe("allow");
    for (const action of ["environments:TakeControl", "commerce:ManageBilling", "data:Export", "data:ManageConnections"]) expect(decide(IAM_READ_ONLY_ACCESS, action, workspace), action).toBe("deny");
  });
});
