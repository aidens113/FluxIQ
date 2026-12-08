// @fluxiq-test-group real-sql
import { afterEach, describe, expect, it } from "vitest";
import { computeFleetWorld, enrolledPool, roomFor, waitFor } from "../../driver/tests/fleet-world.ts";
import type { ComputeFleetWorld } from "../../driver/tests/fleet-world.ts";
import { ComputePoolDirectory } from "../../pools/index.ts";

let world: ComputeFleetWorld | null = null;

afterEach(async () => {
  await world?.close();
  world = null;
});

const INSTALL = { kind: "install" } as const;

describe("demand on a self-hosted install with only enrolled hosts", () => {
  it("asks for a host when there is none, then for as many more as the waiting starts need", async () => {
    world = await computeFleetWorld({ profile: "self-hosted" });
    const implicit = ComputePoolDirectory.implicitPoolId;
    const controllers = [new AbortController(), new AbortController(), new AbortController()];
    const specs = controllers.map(() => world!.environment("ws-one"));
    const starting = specs.map((spec, index) => world!.start(spec, controllers[index]!.signal).catch(() => undefined));
    await waitFor(async () => (await world!.store.listPlacements()).filter((placement) => placement.phase === "waiting").length === 3, "three waiting");
    expect((await world.service.demand(INSTALL)).pools).toEqual([
      { poolId: implicit, running: 0, starting: 0, waiting: 3, hosts: 0, hostsOnline: 0, hostsWanted: 1, message: "Add a compute host to run environments." }
    ]);

    // One small host joins and takes one; the other two wait, and the demand names two more like it.
    await world.addHost(implicit, roomFor(1), "office-server");
    await waitFor(async () => (await world!.store.listPlacements()).filter((placement) => placement.phase === "running").length === 1, "one running");
    expect((await world.service.demand(INSTALL)).pools[0]).toMatchObject({ running: 1, waiting: 2, hosts: 1, hostsOnline: 1, hostsWanted: 2, message: "Add 2 more compute hosts to run everything without waiting." });
    for (const controller of controllers) controller.abort();
    await Promise.all(starting);
  });

  it("shows no implicit pool on FluxIQ Cloud", async () => {
    world = await computeFleetWorld({ profile: "service" });
    expect(await world.service.listPools(INSTALL)).toEqual([]);
    expect((await world.service.demand(INSTALL)).pools).toEqual([]);
  });
});

describe("hosts and join tokens", () => {
  it("makes a token once, shows its commands with the token never in them, and refuses a repeat of its operation", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const made = await world.service.createToken(INSTALL, { poolId: "small", createdBy: "admin", operationId: "op-token-1" });
    expect(made.command).toBe("fluxiq compute join https://app.example.org");
    expect(made.dockerCommand.startsWith("docker run --rm --interactive")).toBe(true);
    expect(made.dockerCommand.endsWith("join https://app.example.org")).toBe(true);
    expect(made.command.includes(made.token) || made.dockerCommand.includes(made.token)).toBe(false);
    await expect(world.service.createToken(INSTALL, { poolId: "small", createdBy: "admin", operationId: "op-token-1" })).rejects.toMatchObject({ code: "operation-reused" });
    const listed = await world.service.listTokens(INSTALL);
    expect(listed.map((token) => token.tokenId)).toEqual([made.tokenId]);
    expect(JSON.stringify(listed)).not.toContain(made.token);
    await world.service.revokeToken(INSTALL, made.tokenId, "op-revoke-1");
    expect((await world.service.listTokens(INSTALL))[0]?.revokedAtMs).not.toBeNull();
  });

  it("answers a repeated drain with the first answer and refuses an operation id reused for something else", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")] });
    const host = await world.addHost("small", roomFor(2));
    const first = await world.service.drainHost(INSTALL, host.hostId, true, "op-drain");
    expect(first.draining).toBe(true);
    const again = await world.service.drainHost(INSTALL, host.hostId, true, "op-drain");
    expect(again).toEqual(first);
    await expect(world.service.confirmHost(INSTALL, host.hostId, roomFor(1), "op-drain")).rejects.toMatchObject({ code: "operation-reused" });
    const views = await world.service.listHosts(INSTALL);
    expect(views[0]).toMatchObject({ hostId: host.hostId, draining: true, connection: "online", needsUpdate: false, environmentIds: [] });
    expect(JSON.stringify(views)).not.toMatch(/publicKey|credentialCounter|tokenId/u);
  });

  it("keeps one workspace's hosts and pools out of another's view", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("theirs", { owner: { kind: "workspace", workspaceId: "ws-other" } })] });
    const host = await world.addHost("theirs", roomFor(1));
    const mine = { kind: "workspace", workspaceId: "ws-mine" } as const;
    expect(await world.service.listHosts(mine)).toEqual([]);
    expect(await world.service.listPools(mine)).toEqual([]);
    await expect(world.service.drainHost(mine, host.hostId, true, "op-x")).rejects.toMatchObject({ code: "not-found" });
    await expect(world.service.removeHost(mine, host.hostId, "op-y")).rejects.toMatchObject({ code: "not-found" });
    await expect(world.service.createToken(mine, { poolId: "theirs", createdBy: "someone", operationId: "op-z" })).rejects.toMatchObject({ code: "not-found" });
  });

  it("refuses to change a pool the settings file set, or to delete one still in use", async () => {
    world = await computeFleetWorld({ pools: [enrolledPool("small")], profile: "self-hosted" });
    await world.addHost("small", roomFor(1));
    const implicit = ComputePoolDirectory.implicitPoolId;
    await expect(world.service.savePool(INSTALL, { ...enrolledPool(implicit) }, "op-pool-1")).rejects.toMatchObject({ code: "pool-from-file" });
    await expect(world.service.deletePool(INSTALL, "small", "op-pool-2")).rejects.toMatchObject({ code: "pool-in-use" });
    const saved = await world.service.savePool(INSTALL, { ...enrolledPool("second"), name: " Second " }, "op-pool-3");
    expect(saved).toMatchObject({ poolId: "second", name: "Second", source: "panel", owner: INSTALL });
    await world.service.deletePool(INSTALL, "second", "op-pool-4");
    expect((await world.service.listPools(INSTALL)).map((pool) => pool.poolId).sort()).toEqual([implicit, "small"].sort());
  });
});
