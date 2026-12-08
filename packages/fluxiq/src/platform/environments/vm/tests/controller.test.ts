// @fluxiq-test-group real-sql
// The vm driver under the environment controller, over the AWS adapter and an
// in-memory EC2: create, stop, start and delete replay by operation id; a
// create that failed part-way is released and the same create then
// succeeds; a deleted environment can be created again; the enrolment
// ticket never reaches the provider.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CommerceAdmissionDecision } from "../../../commerce/index.ts";
import { dedicatedEnvironmentTarget, DEDICATED_ENVIRONMENT_CAPABILITY, EnvironmentController } from "../../runtime/index.ts";
import { SQLiteEnvironmentStore } from "../../storage/index.ts";
import { awsVmProvider, FakeEc2Api, vmEnvironmentDriver } from "../index.ts";
import type { VmClock } from "../index.ts";

const roots: string[] = [];
const stores: SQLiteEnvironmentStore[] = [];
afterEach(async () => {
  // A store keeps its connection between operations: each is closed before its files are removed.
  await Promise.all(stores.splice(0).map((store) => store.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function world() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "fluxiq-vm-environments-"));
  roots.push(rootDir);
  const ec2 = new FakeEc2Api();
  let now = 0;
  const clock: VmClock = { now: () => now, sleep: async (milliseconds) => { now += milliseconds; } };
  const minted: string[] = [];
  const driver = vmEnvironmentDriver({
    provider: awsVmProvider(ec2, {
      imageId: "ami-0123456789abcdef0",
      subnetId: "subnet-0123456789abcdef0",
      securityGroupIds: ["sg-0123456789abcdef0"],
      instanceProfileArn: "arn:aws:iam::123456789012:instance-profile/fluxiq-runner"
    }),
    deployment: "fluxiq-prod",
    size: "t3.medium",
    relay: { enrol: async (_target, tickets) => { tickets.takeEnrolmentTicket(); } },
    viewerPort: 5900,
    settleMs: 120_000,
    stopGraceMs: 30_000,
    pollMs: 1_000,
    clock
  });
  const store = new SQLiteEnvironmentStore({ rootDir, now: () => 2_000 });
  stores.push(store);
  const owner = { accountId: "account-a", workspaceId: "workspace-a" };
  const controller = new EnvironmentController<string>({
    store,
    driver,
    admission: {
      admit: async (request): Promise<CommerceAdmissionDecision> => ({
        allowed: true, source: "commerce", allocation: "dedicated", principalId: "principal-a", accountId: owner.accountId, workspaceId: request.workspaceId, targetId: request.targetId,
        capability: DEDICATED_ENVIRONMENT_CAPABILITY, policyId: "test", entitlementKey: "cloud.dedicated", providerId: "fake", subscriptionId: "sub-a", subscriptionVersion: 1, validUntilMs: 10_000
      })
    },
    authorize: async (request) => ({
      principalId: "principal-a", accountId: owner.accountId, workspaceId: owner.workspaceId,
      target: dedicatedEnvironmentTarget({ environmentId: request.targetId, ...owner }, "local"),
      cloudAuthorization: owner
    }),
    enrolment: {
      open: async () => ({
        takeEnrolmentTicket: () => {
          const ticket = `fxet_secret_${minted.length + 1}_${"q".repeat(30)}`;
          minted.push(ticket);
          return ticket;
        },
        close: () => undefined
      }),
      revoke: async () => undefined
    }
  });
  const run = (kind: "create" | "start" | "stop" | "delete", operationId: string, environmentId = "env-1") =>
    controller[kind]({ operationId, environmentId, workspaceId: owner.workspaceId, actor: "principal-a" });
  const live = () => ec2.all().filter((machine) => machine.State.Name !== "terminated" && machine.State.Name !== "shutting-down");
  return { ec2, store, controller, run, minted, live };
}

describe("the vm driver under the controller", () => {
  it("creates, stops, starts and deletes idempotently by operation id", async () => {
    const w = await world();
    expect(await w.run("create", "op-1")).toMatchObject({ driver: "vm", desired: "running", observed: "running" });
    expect(await w.run("create", "op-1")).toMatchObject({ observed: "running" });
    expect(w.ec2.calls.filter((call) => call.operation === "runInstances")).toHaveLength(1);
    expect(await w.run("stop", "op-2")).toMatchObject({ desired: "stopped", observed: "stopped" });
    expect(await w.run("start", "op-3")).toMatchObject({ desired: "running", observed: "running" });
    expect(await w.run("delete", "op-4")).toMatchObject({ desired: "deleted", observed: "deleted" });
    expect(w.live()).toEqual([]);
    expect(await w.run("delete", "op-4")).toMatchObject({ observed: "deleted" });
    expect(w.minted).toHaveLength(2);
    const recorded = w.ec2.recordedText();
    for (const ticket of w.minted) expect(recorded).not.toContain(ticket);
  });

  it("releases a create refused after launching an untagged machine, and the same create then succeeds", async () => {
    const w = await world();
    w.ec2.failNextCreateBeforeTagging("Blocked");
    await expect(w.run("create", "op-1")).rejects.toThrow(/Blocked/u);
    expect(w.live()).toEqual([]);
    expect(await w.store.get("env-1")).toMatchObject({ desired: "running", observed: "absent" });
    expect(await w.run("create", "op-1")).toMatchObject({ observed: "running" });
    expect(w.live()).toHaveLength(1);
  });

  it("creates a deleted environment again on a new machine", async () => {
    const w = await world();
    await w.run("create", "op-1");
    await w.run("delete", "op-2");
    expect(await w.run("create", "op-3")).toMatchObject({ desired: "running", observed: "running" });
    expect(w.live()).toHaveLength(1);
    expect(w.ec2.all()).toHaveLength(2);
  });

  it("finishes a stop left stopping on reconcile", async () => {
    const w = await world();
    await w.run("create", "op-1");
    w.ec2.stopBehaviour = "never";
    await expect(w.run("stop", "op-2")).rejects.toThrow(/did not happen/u);
    expect(await w.store.get("env-1")).toMatchObject({ desired: "stopped", observed: "crashed" });
    w.ec2.stopBehaviour = "until-forced";
    expect(await w.controller.reconcile("env-1")).toMatchObject({ desired: "stopped", observed: "stopped" });
  });
});
