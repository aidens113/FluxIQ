// @fluxiq-test-group real-sql
import { afterEach, describe, expect, it } from "vitest";
import { computeFleetWorld, enrolledPool, roomFor, waitFor } from "../../driver/tests/fleet-world.ts";
import type { ComputeFleetWorld } from "../../driver/tests/fleet-world.ts";

let world: ComputeFleetWorld | null = null;

afterEach(async () => {
  await world?.close();
  world = null;
});

describe("a workspace's own pool (H2)", () => {
  it("is used only for that workspace's environments, and only with the owner's compute:UsePool grant", async () => {
    const grants = new Set<string>();
    world = await computeFleetWorld({
      profile: "service",
      pools: [enrolledPool("byo", { owner: { kind: "workspace", workspaceId: "ws-a" } })],
      grants: { mayUsePool: async (input) => grants.has(`${input.accountId}:${input.pool.poolId}`) }
    });
    await world.addHost("byo", roomFor(4), "their-server");
    const denied = world.environment("ws-a");
    const abort = new AbortController();
    const waiting = world.start(denied, abort.signal).catch((error: unknown) => error);
    await waitFor(async () => (await world!.store.getPlacement(denied.environmentId))?.phase === "waiting", "waiting without the grant");
    expect(await world.manager.fits(denied)).toBe("never");
    abort.abort();
    expect(await waiting).toBeInstanceOf(Error);

    grants.add(`account-ws-a:byo`);
    const allowed = world.environment("ws-a");
    await world.start(allowed);
    expect(await world.manager.environmentPlacement(allowed.environmentId)).toEqual({ poolId: "byo", poolOwner: "workspace", hostId: expect.any(String) });

    // Another workspace is never placed there, even with a grant naming it.
    grants.add(`account-ws-b:byo`);
    const other = world.environment("ws-b");
    const otherAbort = new AbortController();
    const otherWaiting = world.start(other, otherAbort.signal).catch((error: unknown) => error);
    await waitFor(async () => (await world!.store.getPlacement(other.environmentId))?.phase === "waiting", "the other workspace waiting");
    otherAbort.abort();
    expect(await otherWaiting).toBeInstanceOf(Error);
    expect(await world.store.getPlacement(other.environmentId)).toBeNull();
  });
});

describe("hosts that go away", () => {
  it("count as reconnecting, then offline after compute.offlineAfterSeconds, and their environments are never started twice", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(1), "small-a");
    const spec = world.environment("ws-one");
    await world.start(spec);
    await a.stop();
    await waitFor(() => !world!.channel().isOnline(a.hostId), "disconnected");
    expect((await world.store.getHost(a.hostId))?.connection).toBe("reconnecting");
    await world.manager.checkOffline();
    expect((await world.store.getHost(a.hostId))?.connection).toBe("reconnecting");
    world.clock.advance(31_000);
    await world.manager.checkOffline();
    expect((await world.store.getHost(a.hostId))?.connection).toBe("offline");
    expect(await world.manager.hostState(spec.environmentId)).toBe("host-offline");
    // A second host with room does not get a second copy: the environment still counts as running where it was.
    const b = await world.addHost("small", roomFor(1), "small-b");
    expect(await world.driver.inspect(spec)).toBe("running");
    await world.driver.start(spec, { takeEnrolmentTicket: () => "ticket" }).catch(() => undefined);
    expect(b.executor.running()).toEqual([]);
    // When it is back, it reconnects as itself and its environment is still placed there.
    a.run();
    await waitFor(() => world!.channel().isOnline(a.hostId), "back online");
    await world.settle();
    expect(await world.store.getPlacement(spec.environmentId)).toMatchObject({ hostId: a.hostId, phase: "running", epoch: 1 });
    expect(a.executor.running()).toEqual([spec.environmentId]);
  });

  it("drained, takes nothing new but keeps what it runs; undrained, takes waiting starts again", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(2), "small-a");
    const first = world.environment("ws-one");
    await world.start(first);
    await world.service.drainHost({ kind: "install" }, a.hostId, true, "op-drain");
    const second = world.environment("ws-one");
    const starting = world.start(second);
    await waitFor(async () => (await world!.store.getPlacement(second.environmentId))?.phase === "waiting", "waiting while drained");
    expect(a.executor.running()).toEqual([first.environmentId]);
    await world.service.drainHost({ kind: "install" }, a.hostId, false, "op-undrain");
    await starting;
    expect(a.executor.running()).toEqual([first.environmentId, second.environmentId].sort());
  });
});
