// @fluxiq-test-group real-sql
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { computeHostProtection } from "fluxiq/platform";
import { afterEach, describe, expect, it } from "vitest";
import { computeChannelServices } from "../channel";
import { composeCompute } from "../compose-compute";
import type { ComputeCompositionInput } from "../compose-compute";

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function input(change: Partial<ComputeCompositionInput> = {}): Promise<ComputeCompositionInput> {
  const fluxiqRoot = await mkdtemp(path.join(tmpdir(), "fluxiq-compute-compose-"));
  dirs.push(fluxiqRoot);
  const log: string[] = [];
  return {
    fluxiqRoot,
    profile: "self-hosted",
    origin: "https://panel.example.org/some/path",
    hostProtection: computeHostProtection({ profile: "local", fluxiqRoot }),
    release: null,
    reach: { publicOrigin: "https://panel.example.org", gatewayUrl: "wss://panel.example.org/gateway", resolveOriginTo: null, authority: null },
    stopTimeoutSeconds: 20,
    profileExclude: [],
    standardLimits: { memoryBytes: 1024 ** 3, cpus: 1, diskBytes: 2 * 1024 ** 3 },
    filePools: [],
    defaults: { hostReserve: { memoryBytes: 1024 ** 3, cpus: 0.5, diskBytes: 0 }, headroom: 1, quietPeriodMinutes: 15 },
    enrolmentTokenMinutes: 60,
    hostCredentialMinutes: 15,
    offlineAfterMs: 30_000,
    providers: () => null,
    grants: { mayUsePool: async () => false },
    reconcileEnvironment: async () => undefined,
    now: () => 1_800_000_000_000,
    log: (line) => log.push(line),
    ...change
  };
}

describe("the compute composition", () => {
  it("composes one data root: the implicit pool, the channel's services, and an install identity kept across restarts", async () => {
    const given = await input();
    const first = await composeCompute(given);
    expect(computeChannelServices()).toBe(first.channelServices);
    expect(first.channelServices.routes.origin).toBe("https://panel.example.org");
    expect(first.channelServices.routes.agentImage).toBeNull();
    expect((await first.service.listPools({ kind: "install" })).map((pool) => pool.poolId)).toEqual(["in-house"]);
    expect((await first.service.demand({ kind: "install" })).pools[0]?.message).toBe("Add a compute host to run environments.");
    await first.tick();
    await first.close();
    const again = await composeCompute(given);
    expect(again.installId).toBe(first.installId);
    await again.close();
  });

  it("makes join tokens whose commands name the public origin and never carry the token", async () => {
    const composed = await composeCompute(await input());
    const made = await composed.service.createToken({ kind: "install" }, { poolId: "in-house", createdBy: "admin", operationId: "op-1" });
    expect(made.command).toBe("fluxiq compute join https://panel.example.org");
    expect(made.dockerCommand).toBe(made.command);
    expect(made.command).not.toContain(made.token);
    await composed.close();
  });
});
