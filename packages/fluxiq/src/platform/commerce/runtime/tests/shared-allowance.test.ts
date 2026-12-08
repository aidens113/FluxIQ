// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { SQLiteCommerceHoldings } from "../../holdings/index.ts";
import { SQLiteCommerceLedger } from "../../storage/index.ts";
import { authority, event, grant, policy } from "../../tests/fixtures.ts";
import { CloudAdmissionService } from "../index.ts";

// Two keys share one allowance: every principal of a workspace admits
// against the one account that pays for it, so two keys (or two people) of
// one workspace together hold no more than the account's counted grant.

const roots: string[] = [];
const closers: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((closer) => closer.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 })));
});

async function setup(quantity: number) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-shared-allowance-"));
  roots.push(rootDir);
  const ledger = new SQLiteCommerceLedger({ rootDir, now: () => 2_000 });
  const recorded = new Set<string>();
  const holdings = new SQLiteCommerceHoldings({ rootDir, listHeld: async () => [...recorded], now: () => 2_000 });
  closers.push(ledger, holdings);
  await ledger.applyVerifiedEvent(event("paid", 1, {
    entitlements: [grant({ key: "cloud.dedicated", allocation: "dedicated", capabilities: ["environment.dedicated"], quantity })]
  }));
  const admission = new CloudAdmissionService<string>({
    deploymentMode: "service",
    // Each key is its own principal; both act in workspace-a, which account-a pays for.
    authorize: async (request) => authority({
      principalId: request.actor,
      target: { kind: "managed-cloud", allocation: "dedicated", region: "region-a", targetId: request.targetId, ownerAccountId: "account-a", ownerWorkspaceId: "workspace-a", capabilities: ["environment.dedicated"] }
    }),
    ledger,
    policy: policy(),
    holdings,
    now: () => 2_000
  });
  const admit = (key: string, targetId: string) => admission.admit({ actor: key, workspaceId: "workspace-a", targetId, capability: "environment.dedicated" });
  return { admit, holdings, recorded };
}

it("counts two keys of one workspace against one account's grant", async () => {
  const { admit, holdings } = await setup(2);
  expect(await admit("key-1", "env-1")).toMatchObject({ allowed: true, principalId: "key-1", accountId: "account-a" });
  expect(await admit("key-2", "env-2")).toMatchObject({ allowed: true, principalId: "key-2", accountId: "account-a" });
  expect(await admit("key-1", "env-3")).toEqual({ allowed: false, reason: "entitlement-exhausted" });
  expect(await admit("key-2", "env-4")).toEqual({ allowed: false, reason: "entitlement-exhausted" });
  expect((await holdings.listClaims("account-a")).map((claim) => claim.targetId)).toEqual(["env-1", "env-2"]);
});

it("lets only one of two keys racing for the last unit take it", async () => {
  const { admit } = await setup(1);
  const decisions = await Promise.all([admit("key-1", "env-1"), admit("key-2", "env-2")]);
  expect(decisions.filter((decision) => decision.allowed)).toHaveLength(1);
});

it("keeps the unit held once the allocation is recorded and the claim settled", async () => {
  const { admit, holdings, recorded } = await setup(1);
  expect(await admit("key-1", "env-1")).toMatchObject({ allowed: true });
  recorded.add("env-1");
  await holdings.settle("account-a", "env-1");
  expect(await admit("key-2", "env-2")).toEqual({ allowed: false, reason: "entitlement-exhausted" });
  expect(await admit("key-2", "env-1")).toMatchObject({ allowed: true, principalId: "key-2" });
});
