// @fluxiq-test-group real-sql
import { afterEach, describe, expect, it } from "vitest";
import { ComputeRefusal } from "../../model/index.ts";
import { computeFleetWorld, enrolledPool, roomFor, waitFor } from "./fleet-world.ts";
import type { ComputeFleetWorld } from "./fleet-world.ts";

let world: ComputeFleetWorld | null = null;

afterEach(async () => {
  await world?.close();
  world = null;
});

describe("two small hosts and ten waiting starts", () => {
  it("places four at once by best fit, queues six, and serves them first in, first out, round-robin across workspaces", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(2), "small-a");
    const b = await world.addHost("small", roomFor(2), "small-b");
    // Workspace one asks six times, then workspace two four times: a queue that is fair across workspaces.
    const specs = [...Array.from({ length: 6 }, () => world!.environment("ws-one")), ...Array.from({ length: 4 }, () => world!.environment("ws-two"))];
    const started: string[] = [];
    const starting = specs.map((spec) => world!.start(spec).then(() => {
      started.push(spec.environmentId);
    }));
    await waitFor(() => started.length === 4, "four placed at once");
    expect(started.sort()).toEqual(["env-1", "env-2", "env-3", "env-4"]);
    expect([...a.executor.running(), ...b.executor.running()].sort()).toEqual(["env-1", "env-2", "env-3", "env-4"]);
    // Best fit: the first host fills before the second takes any.
    expect(a.executor.running().length).toBe(2);
    expect(b.executor.running().length).toBe(2);
    expect(world.manager.waiting().map((entry) => entry.environmentId)).toEqual(["env-5", "env-6", "env-7", "env-8", "env-9", "env-10"]);
    const waiting = await world.store.listPlacements();
    expect(waiting.filter((placement) => placement.phase === "waiting").map((placement) => placement.environmentId).sort()).toEqual(["env-10", "env-5", "env-6", "env-7", "env-8", "env-9"]);

    // Each stop frees one environment's room; the next start served alternates between workspaces.
    const order: string[] = [];
    for (const done of ["env-1", "env-2", "env-3", "env-4", "env-5", "env-7"]) {
      const before = started.length;
      await world.driver.stop(specs.find((spec) => spec.environmentId === done)!);
      await waitFor(() => started.length === before + 1, `a start after ${done} stopped`);
      order.push(started[started.length - 1]!);
    }
    expect(order).toEqual(["env-5", "env-7", "env-6", "env-8", "env-9", "env-10"]);
    await Promise.all(starting);
    expect(world.manager.waiting()).toEqual([]);
    // Never more than either host's room at any moment, and nothing left waiting.
    expect(a.executor.running().length).toBeLessThanOrEqual(2);
    expect(b.executor.running().length).toBeLessThanOrEqual(2);
  });
});

describe("moving between hosts", () => {
  it("restores the saved profile on the other host after a stop", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(1), "small-a");
    const spec = world.environment("ws-one");
    await world.start(spec);
    expect(a.executor.running()).toEqual([spec.environmentId]);
    a.executor.write(spec.environmentId, "signed-in session and saved settings");
    await world.driver.stop(spec);
    expect(a.executor.held.size).toBe(0);
    expect(await world.profiles.current(spec.environmentId)).toMatchObject({ generation: 1, epoch: 1 });

    // The first host drains; a second one joins; the start goes there and gets the same bytes back.
    await world.store.updateHost(a.hostId, { draining: true });
    const b = await world.addHost("small", roomFor(1), "small-b");
    await world.start(spec);
    expect(b.executor.running()).toEqual([spec.environmentId]);
    expect(b.executor.imports.map((entry) => ({ epoch: entry.epoch, text: entry.bytes.toString("utf8") }))).toEqual([{ epoch: 2, text: "signed-in session and saved settings" }]);
    expect(a.executor.held.size).toBe(0);
    const order = b.executor.calls.map((entry) => entry.call).filter((call) => call.startsWith("environment."));
    expect(order).toEqual(["environment.allocate", "environment.start"]);
  });

  it("releases what a failed start made on the host, at that start's epoch, and keeps the saved profile", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(1), "small-a");
    const spec = world.environment("ws-one");
    await world.start(spec);
    a.executor.write(spec.environmentId, "kept");
    await world.driver.stop(spec);
    a.executor.failing.set("environment.start", new Error("the runner image would not start"));
    await expect(world.start(spec)).rejects.toThrow(/would not start/u);
    const releases = a.executor.calls.filter((entry) => entry.call === "environment.release").map((entry) => entry.args);
    expect(releases.at(-1)).toEqual({ environmentId: spec.environmentId, epoch: 2 });
    expect(a.executor.held.size).toBe(0);
    expect(await world.store.getPlacement(spec.environmentId)).toBeNull();
    expect(await world.profiles.current(spec.environmentId)).toMatchObject({ generation: 1, epoch: 1 });
  });
});

describe("a revoked host", () => {
  it("is cut off at once: offline, refused, its environments lost and started elsewhere from their profiles", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(1), "small-a");
    const spec = world.environment("ws-one");
    await world.start(spec);
    const b = await world.addHost("small", roomFor(1), "small-b");

    await world.service.removeHost({ kind: "install" }, a.hostId, "op-remove-a");
    expect(world.channel().isOnline(a.hostId)).toBe(false);
    await expect(world.channel().call(a.hostId, "environment.inspect", { environmentId: spec.environmentId })).rejects.toMatchObject({ code: "host-offline" });
    expect((await world.store.getHost(a.hostId))?.revokedAtMs).not.toBeNull();
    expect(await world.store.getPlacement(spec.environmentId)).toMatchObject({ phase: "lost", hostId: a.hostId });
    // The controller's reconcile sees it stopped and starts it on the other host.
    expect(await world.driver.inspect(spec)).toBe("stopped");
    await world.driver.start(spec, { takeEnrolmentTicket: () => "ticket" });
    expect(b.executor.running()).toEqual([spec.environmentId]);
    // The revoked host can never connect again.
    await a.stop();
    a.run();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(world.channel().isOnline(a.hostId)).toBe(false);
    await a.stop();
  });
});

describe("fencing (B11)", () => {
  it("never lets a cut-off host's copy save or run after the environment moved on", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(1), "small-a");
    const spec = world.environment("ws-one");
    await world.start(spec);
    a.executor.write(spec.environmentId, "old host's bytes");

    // A partition: the host is cut off while it runs. Its environment waits, never starting twice...
    await a.stop();
    await waitFor(() => !world!.channel().isOnline(a.hostId), "the host disconnected");
    expect(await world.driver.inspect(spec)).toBe("running");
    await expect(world.driver.stop(spec)).rejects.toBeInstanceOf(ComputeRefusal);
    // ...until an admin removes the host; then it starts elsewhere at a new epoch, its profile fenced.
    const b = await world.addHost("small", roomFor(1), "small-b");
    await world.channel().revokeHost(a.hostId, "partitioned");
    await world.driver.start(spec, { takeEnrolmentTicket: () => "ticket" });
    const moved = await world.store.getPlacement(spec.environmentId);
    expect(moved).toMatchObject({ hostId: b.hostId, phase: "running", epoch: 2 });
    b.executor.write(spec.environmentId, "new host's bytes");

    // A save from the old epoch is refused by the profile store, whatever it carries.
    const { Readable } = await import("node:stream");
    await expect(world.profiles.save({ workspaceId: spec.workspaceId, environmentId: spec.environmentId, epoch: 1, baseGeneration: 0, source: Readable.from([Buffer.from("old host's bytes")]), maxBytes: 1024 })).rejects.toThrow();
    // The channel refuses the old epoch's ticket even for a placed host.
    expect(await (await import("../index.ts")).computeChannelPlacements(world.store).ownsEnvironment(b.hostId, spec.environmentId, 1)).toBe(false);
    await world.driver.stop(spec);
    expect(await world.profiles.current(spec.environmentId)).toMatchObject({ epoch: 2 });
    const restored = await world.profiles.restore({ workspaceId: spec.workspaceId, environmentId: spec.environmentId, signal: new AbortController().signal });
    const chunks: Buffer[] = [];
    for await (const chunk of restored!.source) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString("utf8")).toBe("new host's bytes");
  });

  it("releases a stale copy, unsaved, when a host that was only disconnected comes back after the move", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const a = await world.addHost("small", roomFor(1), "small-a");
    const spec = world.environment("ws-one");
    await world.start(spec);
    // Cut off: the record moves on as a revoke would, but this host's key still works.
    await a.stop();
    await waitFor(() => !world!.channel().isOnline(a.hostId), "the host disconnected");
    const placement = await world.store.getPlacement(spec.environmentId);
    await world.store.recordStaleCopy({ hostId: a.hostId, environmentId: spec.environmentId, epoch: placement!.epoch, sinceMs: world.clock.now() });
    await world.manager.finish(placement!);
    await world.store.updateHost(a.hostId, { draining: true });
    const b = await world.addHost("small", roomFor(1), "small-b");
    await world.start(spec);
    expect(b.executor.running()).toEqual([spec.environmentId]);
    // The old host reconnects and reports its copy: it is released without a save, and nothing else changes.
    a.run();
    await waitFor(() => a.executor.held.size === 0, "the stale copy released");
    await world.settle();
    expect(a.executor.exports).toEqual([]);
    expect(await world.store.listStaleCopies(a.hostId)).toEqual([]);
    expect(await world.store.getPlacement(spec.environmentId)).toMatchObject({ hostId: b.hostId, phase: "running", epoch: 2 });
  });
});
