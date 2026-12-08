// @fluxiq-test-group real-sql
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { computeFleetWorld } from "../../driver/tests/fleet-world.ts";
import type { ComputeFleetWorld } from "../../driver/tests/fleet-world.ts";
import { FakeMachineProvider } from "../../manager/tests/fake-machine-provider.ts";
import type { ComputePool } from "../../model/index.ts";
import { computeMachineTags } from "../index.ts";

const GIB = 1024 ** 3;

let world: ComputeFleetWorld | null = null;

afterEach(async () => {
  await world?.close();
  world = null;
});

const POOL: ComputePool = {
  poolId: "cloud",
  name: "Cloud",
  owner: { kind: "install" },
  kind: "provisioned",
  source: "panel",
  machines: { provider: "fake", cloudAccountId: "cloud-1", region: "local", machineType: "small", diskBytes: GIB, whenUnneeded: "delete" },
  min: 0,
  max: 4,
  headroom: 0,
  quietPeriodMinutes: 1,
  tenancy: "shared",
  hostReserve: { memoryBytes: 0, cpus: 0, diskBytes: 0 },
  allowPrivateRanges: []
};

async function accountWorld(): Promise<{ world: ComputeFleetWorld; provider: FakeMachineProvider }> {
  // Machines here never boot: the reconciler is judged on records and tags alone.
  const provider = new FakeMachineProvider({ types: [{ id: "small", cpus: 1, memoryBytes: GIB }] });
  const made = await computeFleetWorld({ pools: [POOL], providers: (kind) => (kind === "fake" ? provider : null) });
  await made.store.putCloudAccount({ cloudAccountId: "cloud-1", owner: { kind: "install" }, provider: "fake", name: "Account", method: "role", roleReference: "role/x", externalId: "x", sealedAccessKey: null, status: "verified", verifiedAtMs: 1, lastError: null });
  return { world: made, provider };
}

describe("what the reconciler may delete (B15, L3)", () => {
  it("deletes only machines carrying this install's valid tag for an operation it has no record of", async () => {
    const made = await accountWorld();
    world = made.world;
    const { provider } = made;
    const installId = world.deps.installId;
    const mine = (operationId: string) => computeMachineTags.tags({ secret: world!.tagSecret, installId, operationId });
    // A person's own machine, untagged; another install's machine; a forged tag; a tag for another machine's operation.
    provider.addForeign("person-vm", { Name: "build-box" });
    provider.addForeign("other-install-vm", computeMachineTags.tags({ secret: randomBytes(32), installId: "install-other", operationId: "op-theirs" }));
    provider.addForeign("forged-vm", { ...mine("op-forged"), "fluxiq:mac": "0".repeat(64) });
    provider.addForeign("copied-tag-vm", mine("op-real"));
    await world.store.putMachineOperation({ operationId: "op-real", poolId: "cloud", kind: "create", machineId: "real-vm", state: "done", tokenId: null, createdAtMs: world.clock.now(), error: null });
    provider.addForeign("real-vm", mine("op-real"));
    // This install's tagged machine with no record (Core crashed before writing, or the record was lost).
    provider.addForeign("orphan-vm", mine("op-orphan"));

    await world.reconciler.machines();
    expect(provider.calls.filter((call) => call.call === "delete").map((call) => call.machineId)).toEqual(["orphan-vm"]);
    expect([...provider.machines.keys()].sort()).toEqual(["copied-tag-vm", "forged-vm", "other-install-vm", "person-vm", "real-vm"]);
    expect(world.log.some((line) => line.includes("forged-vm") && line.includes("left alone"))).toBe(true);
  });

  it("adopts a machine created before its record was finished, and makes a recorded create that never reached the provider", async () => {
    const made = await accountWorld();
    world = made.world;
    const { provider } = made;
    const installId = world.deps.installId;
    await world.store.putMachineOperation({ operationId: "op-adopt", poolId: "cloud", kind: "create", machineId: null, state: "intended", tokenId: null, createdAtMs: world.clock.now(), error: null });
    provider.addForeign("adopted-vm", computeMachineTags.tags({ secret: world.tagSecret, installId, operationId: "op-adopt" }));
    await world.store.putMachineOperation({ operationId: "op-replay", poolId: "cloud", kind: "create", machineId: null, state: "intended", tokenId: null, createdAtMs: world.clock.now(), error: null });

    await world.reconciler.machines();
    expect(await world.store.getMachineOperation("op-adopt")).toMatchObject({ machineId: "adopted-vm", state: "done" });
    const replayed = await world.store.getMachineOperation("op-replay");
    expect(replayed).toMatchObject({ state: "done" });
    expect(provider.calls.filter((call) => call.call === "create").map((call) => call.operationId)).toEqual(["op-replay"]);
    // A second pass changes nothing: the provider is idempotent by operation id and both are recorded.
    await world.reconciler.machines();
    expect(provider.calls.filter((call) => call.call !== "create" || call.operationId !== "op-replay")).toEqual([]);
    expect(provider.machines.size).toBe(2);
    expect(replayed?.machineId).toMatch(/^machine-/u);
  });

  it("deletes a machine it created that never joined once its join token has expired", async () => {
    const made = await accountWorld();
    world = made.world;
    const { provider } = made;
    const placing = world.environment("ws-one");
    const abort = new AbortController();
    const waiting = world.manager.waitForRoom(placing, { signal: abort.signal }).catch(() => undefined);
    await world.scaler.tick();
    const created = provider.calls.filter((call) => call.call === "create");
    expect(created).toHaveLength(1);
    await world.reconciler.machines();
    expect(provider.calls.filter((call) => call.call === "delete")).toEqual([]);
    world.clock.advance(61 * 60_000);
    await world.reconciler.machines();
    const operation = await world.store.getMachineOperation(created[0]!.operationId!);
    expect(operation).toMatchObject({ state: "failed", error: "The machine did not join: check its network." });
    expect(provider.calls.filter((call) => call.call === "delete")).toHaveLength(1);
    abort.abort();
    await waiting;
  });
});
