// @fluxiq-test-group real-sql
import { afterEach, describe, expect, it } from "vitest";
import { computeFleetWorld, roomFor, waitFor } from "../../driver/tests/fleet-world.ts";
import type { ComputeFleetWorld } from "../../driver/tests/fleet-world.ts";
import type { ComputeCloudAccount, ComputePool } from "../../model/index.ts";
import { FakeMachineProvider } from "./fake-machine-provider.ts";

const GIB = 1024 ** 3;

let world: ComputeFleetWorld | null = null;

afterEach(async () => {
  await world?.close();
  world = null;
});

function provisionedPool(change: Partial<ComputePool> = {}): ComputePool {
  return {
    poolId: "cloud",
    name: "Cloud",
    owner: { kind: "install" },
    kind: "provisioned",
    source: "panel",
    machines: { provider: "fake", cloudAccountId: "cloud-1", region: "local", machineType: "small", diskBytes: 2 * GIB, whenUnneeded: "stop" },
    min: 0,
    max: 3,
    headroom: 0,
    quietPeriodMinutes: 1,
    tenancy: "shared",
    hostReserve: { memoryBytes: 0, cpus: 0, diskBytes: 0 },
    allowPrivateRanges: [],
    ...change
  };
}

const ACCOUNT: ComputeCloudAccount = {
  cloudAccountId: "cloud-1",
  owner: { kind: "install" },
  provider: "fake",
  name: "Test account",
  method: "role",
  roleReference: "role/test",
  externalId: "external",
  sealedAccessKey: null,
  status: "verified",
  verifiedAtMs: 1,
  lastError: null
};

async function cloudWorld(pool: ComputePool): Promise<{ world: ComputeFleetWorld; provider: FakeMachineProvider }> {
  let late: ComputeFleetWorld | null = null;
  const provider = new FakeMachineProvider({
    types: [{ id: "small", cpus: 2, memoryBytes: 2 * GIB }],
    boot: async (machine) => late?.bootMachine(machine, roomFor(2)),
    halt: async (machineId) => late?.haltMachine(machineId)
  });
  late = await computeFleetWorld({ pools: [pool], providers: (kind) => (kind === "fake" ? provider : null) });
  await late.store.putCloudAccount(ACCOUNT);
  return { world: late, provider };
}

describe("scaling a provisioned pool on the provider double", () => {
  it("creates the machines demand needs, places the waiting starts on them once attested, then drains and stops a quiet one without interrupting a run", async () => {
    const made = await cloudWorld(provisionedPool());
    world = made.world;
    const { provider } = made;
    const specs = [world.environment("ws-one"), world.environment("ws-one"), world.environment("ws-two")];
    const statuses: string[] = [];
    const started: string[] = [];
    const starting = specs.map((spec) => world!.manager.waitForRoom(spec, { signal: new AbortController().signal, onStatus: (status) => statuses.push(`${spec.environmentId}:${status}`) })
      .then(() => world!.driver.allocate(spec))
      .then(() => world!.driver.start(spec, { takeEnrolmentTicket: () => "ticket" }))
      .then(() => {
        started.push(spec.environmentId);
      }));
    await waitFor(async () => (await world!.store.listPlacements()).filter((placement) => placement.phase === "waiting").length === 3, "three waiting");

    await world.scaler.tick();
    // Three environments at two a machine: two machines, both at once, each recorded before the provider call.
    expect(provider.calls.filter((call) => call.call === "create")).toHaveLength(2);
    expect((await world.store.listMachineOperations({ poolId: "cloud" })).filter((operation) => operation.kind === "create").every((operation) => operation.state === "done" && operation.machineId !== null)).toBe(true);
    expect(statuses).toContain("env-1:starting-machine");
    await waitFor(() => started.length === 3, "all three started on the new machines");
    await Promise.all(starting);
    const hosts = (await world.store.listHosts({ poolId: "cloud" })).map((host) => host.machineId).sort();
    expect(hosts).toEqual(["machine-1", "machine-2"]);
    const demand = await world.service.demand({ kind: "install" });
    expect(demand.pools.find((pool) => pool.poolId === "cloud")).toMatchObject({ running: 3, waiting: 0, hosts: 2, hostsOnline: 2, message: null });

    // Quiet: one environment stops, so a whole machine of room is spare.
    const byHost = new Map<string, string[]>();
    for (const placement of await world.store.listPlacements()) byHost.set(placement.hostId!, [...(byHost.get(placement.hostId!) ?? []), placement.environmentId]);
    const [fuller, emptier] = [...byHost.entries()].sort((a, b) => b[1].length - a[1].length);
    await world.driver.stop(specs.find((spec) => spec.environmentId === fuller![1][0])!);
    await world.scaler.tick();
    expect(provider.calls.filter((call) => call.call === "stop")).toEqual([]);
    world.clock.advance(61_000);
    await world.scaler.tick();
    const drained = (await world.store.listHosts({ poolId: "cloud" })).filter((host) => host.draining);
    expect(drained).toHaveLength(1);
    // The drained host keeps running what it runs: nothing is stopped for scaling.
    const drainedHost = world.hosts.get(drained[0]!.hostId)!;
    const stillThere = drainedHost.executor.running();
    expect(stillThere).toHaveLength(1);
    expect(drainedHost.executor.calls.some((call) => call.call === "environment.stop")).toBe(false);
    expect(provider.calls.filter((call) => call.call === "stop")).toEqual([]);
    // Once its last environment stops by itself, the empty machine is stopped.
    await world.driver.stop(specs.find((spec) => spec.environmentId === stillThere[0])!);
    await world.scaler.tick();
    expect(provider.calls.filter((call) => call.call === "stop").map((call) => call.machineId)).toEqual([drained[0]!.machineId]);
    // The one environment nobody stopped ran through all of it, never stopped.
    const kept = specs.map((spec) => spec.environmentId).filter((id) => id !== fuller![1][0] && id !== stillThere[0]);
    expect(kept).toHaveLength(1);
    const keptHost = [...byHost.entries()].find(([, ids]) => ids.includes(kept[0]!))![0];
    expect(world.hosts.get(keptHost)!.executor.running()).toContain(kept[0]);
    expect(world.hosts.get(keptHost)!.executor.calls.some((call) => call.call === "environment.stop" && (call.args as { environmentId: string }).environmentId === kept[0])).toBe(false);
    expect(emptier).toBeDefined();
  });

  it("starts a stopped machine before it creates one", async () => {
    const made = await cloudWorld(provisionedPool());
    world = made.world;
    const { provider } = made;
    const first = world.environment("ws-one");
    const startingFirst = world.start(first);
    await waitFor(async () => (await world!.store.listPlacements()).some((placement) => placement.phase === "waiting"), "waiting");
    await world.scaler.tick();
    await startingFirst;
    await world.driver.stop(first);
    world.clock.advance(61_000);
    await world.scaler.tick();
    world.clock.advance(61_000);
    await world.scaler.tick();
    await world.scaler.tick();
    expect(provider.calls.filter((call) => call.call === "stop")).toHaveLength(1);

    const second = world.environment("ws-one");
    const startingSecond = world.start(second);
    await waitFor(async () => (await world!.store.listPlacements()).some((placement) => placement.phase === "waiting"), "waiting again");
    await world.scaler.tick();
    await startingSecond;
    expect(provider.calls.map((call) => call.call)).toEqual(["create", "stop", "start"]);
  });

  it("creates within the pool's largest size and the provider's quota, and says so when it is full", async () => {
    const made = await cloudWorld(provisionedPool({ max: 1 }));
    world = made.world;
    const { provider } = made;
    provider.machinesLeft = 5;
    const specs = Array.from({ length: 5 }, () => world!.environment("ws-one"));
    const controllers = specs.map(() => new AbortController());
    const starting = specs.map((spec, index) => world!.start(spec, controllers[index]!.signal).catch(() => undefined));
    await waitFor(async () => (await world!.store.listPlacements()).filter((placement) => placement.phase === "waiting").length === 5, "five waiting");
    await world.scaler.tick();
    expect(provider.calls.filter((call) => call.call === "create")).toHaveLength(1);
    await waitFor(async () => (await world!.store.listPlacements()).filter((placement) => placement.phase === "running").length === 2, "two running");
    await world.scaler.tick();
    expect(provider.calls.filter((call) => call.call === "create")).toHaveLength(1);
    const demand = await world.service.demand({ kind: "install" });
    expect(demand.pools[0]?.message).toBe("This pool is at its largest size (1 host), so new environments wait for room.");
    for (const controller of controllers) controller.abort();
    await Promise.all(starting);
  });

  it("never places on a provisioned host whose machine fails attestation (M2)", async () => {
    const made = await cloudWorld(provisionedPool());
    world = made.world;
    made.provider.attests = false;
    const spec = world.environment("ws-one");
    const abort = new AbortController();
    const starting = world.start(spec, abort.signal).catch((error: unknown) => error);
    await waitFor(async () => (await world!.store.listPlacements()).some((placement) => placement.phase === "waiting"), "waiting");
    await world.scaler.tick();
    await waitFor(async () => (await world!.store.listHosts({ poolId: "cloud" })).some((host) => host.suspectReason !== null), "the host marked suspect");
    expect(await world.store.getPlacement(spec.environmentId)).toMatchObject({ phase: "waiting" });
    abort.abort();
    expect(await starting).toBeInstanceOf(Error);
  });
});
