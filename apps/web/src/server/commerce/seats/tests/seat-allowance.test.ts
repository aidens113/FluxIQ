import { describe, expect, it } from "vitest";
import type { CommerceEntitlementGrant, PlatformMembershipRecord, PlatformWorkspaceRecord } from "fluxiq/platform";
import { seatAllowance } from "../seat-allowance";
import type { SeatAllowanceDeps } from "../types";

const seats = (quantity: number): CommerceEntitlementGrant => ({
  key: "seats", allocation: "control", capabilities: ["iam.organisation"], regions: [], resourceIds: [], quantity, validFromMs: 0, validUntilMs: 10_000
});
const workspace = (workspaceId: string, kind: PlatformWorkspaceRecord["kind"], ownerUserId: string | null): PlatformWorkspaceRecord => ({ workspaceId, kind, ownerUserId, createdAtMs: 0 });
const member = (workspaceId: string, userId: string, status: PlatformMembershipRecord["status"] = "active"): PlatformMembershipRecord => ({
  workspaceId, userId, policies: [], groups: [], status, createdAtMs: 0, updatedAtMs: 0
});

function deps(grants: Record<string, CommerceEntitlementGrant[] | null>, workspaces: PlatformWorkspaceRecord[], memberships: PlatformMembershipRecord[]): SeatAllowanceDeps {
  return {
    entitlement: async (accountId) => {
      const held = grants[accountId];
      return held === null ? null : { grants: held ?? [] };
    },
    workspaces: {
      listWorkspaces: async () => workspaces,
      listMembershipsOfWorkspace: async (workspaceId) => memberships.filter((entry) => entry.workspaceId === workspaceId)
    }
  };
}

describe("seatAllowance", () => {
  const workspaces = [
    workspace("org-1", "organisation", "account-a"),
    workspace("org-2", "organisation", "account-a"),
    workspace("org-b", "organisation", "account-b"),
    workspace("org-none", "organisation", null),
    workspace("personal-a", "personal", "account-a")
  ];
  const memberships = [
    member("org-1", "alice"), member("org-1", "bob"), member("org-1", "carol", "suspended"), member("org-1", "dave", "removed"),
    // A person in two of the account's organisations holds one seat.
    member("org-2", "alice"), member("org-2", "erin"),
    // Other accounts' and payer-less organisations, and the personal workspace, are not this account's seats.
    member("org-b", "frank"), member("org-none", "grace"), member("personal-a", "account-a")
  ];

  it("limits by the seat grants and counts the distinct people of the account's organisations", async () => {
    expect(await seatAllowance(deps({ "account-a": [seats(5), seats(1)] }, workspaces, memberships), "account-a")).toEqual({ limit: 6, used: 4 });
    expect(await seatAllowance(deps({ "account-b": [seats(1)] }, workspaces, memberships), "account-b")).toEqual({ limit: 1, used: 1 });
  });

  it("has no seats when the plan grants none, the account has no plan, or the server bills nothing", async () => {
    expect(await seatAllowance(deps({ "account-a": [] }, workspaces, memberships), "account-a")).toEqual({ limit: 0, used: 4 });
    expect(await seatAllowance(deps({ "account-a": null }, workspaces, memberships), "account-a")).toEqual({ limit: 0, used: 4 });
    expect(await seatAllowance(deps({}, [], []), "account-z")).toEqual({ limit: 0, used: 0 });
  });
});
