import { describe, expect, it } from "vitest";
import type { ComputeHost, ComputePlacement, ComputePool, ComputeResources } from "../../model/index.ts";
import { chooseComputeHost, computeRoomMath, hostTakesWorkspace } from "../index.ts";

const GIB = 1024 ** 3;
const LIMITS: ComputeResources = { memoryBytes: GIB, cpus: 1, diskBytes: GIB };
const WORKSPACES = ["ws-a", "ws-b", "ws-c"];

/** A small seeded generator (mulberry32), so a failing sequence can be replayed from its seed. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pool(poolId: string, change: Partial<ComputePool>): ComputePool {
  return { poolId, name: poolId, owner: { kind: "install" }, kind: "enrolled", source: "panel", machines: null, min: 0, max: 0, headroom: 0, quietPeriodMinutes: 15, tenancy: "shared", hostReserve: { memoryBytes: GIB / 2, cpus: 0.5, diskBytes: 0 }, allowPrivateRanges: [], ...change };
}

function host(hostId: string, poolId: string, slots: number, confirmed: number | null): ComputeHost {
  const room = (count: number): ComputeResources => ({ memoryBytes: count * GIB + GIB / 2, cpus: count + 0.5, diskBytes: count * GIB });
  return {
    hostId, poolId, installId: "install", origin: "https://app.example.org", publicKey: "key",
    facts: { name: hostId, os: "Linux", arch: "x86_64", dockerVersion: "27", agentVersion: "0.1.0", reported: room(slots) },
    confirmed: confirmed === null ? null : room(confirmed),
    connection: "online", draining: false, suspectReason: null, revokedAtMs: null, servingWorkspaceId: null, machineId: null,
    joinedFrom: "test", joinedAtMs: 0, lastSeenAtMs: 0, credentialCounter: 0, tokenId: "token"
  };
}

const POOLS = [
  pool("dedicated", { tenancy: "one-workspace-per-host" }),
  pool("shared", { tenancy: "shared" }),
  pool("byo-a", { owner: { kind: "workspace", workspaceId: "ws-a" }, tenancy: "shared" })
];

function poolsFor(workspaceId: string, granted: boolean): ComputePool[] {
  return POOLS.filter((candidate) => candidate.owner.kind === "install" || (granted && candidate.owner.kind === "workspace" && candidate.owner.workspaceId === workspaceId));
}

describe("tenancy and room hold for any sequence of starts and stops (B7)", () => {
  it("never overfills a host, never mixes workspaces on a dedicated host, never puts another workspace on a workspace's own pool, and never refuses a start that fits", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed);
      const hosts = [
        host("d1", "dedicated", 2, null), host("d2", "dedicated", 3, 2), host("d3", "dedicated", 1, null),
        host("s1", "shared", 2, null), host("s2", "shared", 4, 3),
        host("b1", "byo-a", 2, null)
      ];
      // A host that went offline or drains takes nothing new, whatever it holds.
      const placeable = (candidate: ComputeHost): boolean => !(seed % 7 === 0 && candidate.hostId === "s2");
      const placements: ComputePlacement[] = [];
      let environments = 0;
      for (let step = 0; step < 60; step += 1) {
        const holding = placements.filter((placement) => placement.hostId !== null);
        if (holding.length > 0 && next() < 0.35) {
          const gone = holding[Math.floor(next() * holding.length)]!;
          placements.splice(placements.indexOf(gone), 1);
        } else {
          const workspaceId = WORKSPACES[Math.floor(next() * WORKSPACES.length)]!;
          const granted = next() < 0.5;
          const usable = poolsFor(workspaceId, granted);
          const choice = chooseComputeHost({ pools: usable, hosts, placements, limits: LIMITS, workspaceId, placeable });
          if (choice === null) {
            const fitting = hosts.filter((candidate) => {
              const own = usable.find((entry) => entry.poolId === candidate.poolId);
              if (own === undefined || !placeable(candidate) || !hostTakesWorkspace(candidate, own, placements, workspaceId)) return false;
              return computeRoomMath.fits(LIMITS, computeRoomMath.less(computeRoomMath.hostTotal(candidate, own), computeRoomMath.held(candidate.hostId, placements)));
            });
            expect(fitting, `seed ${seed} step ${step}: refused while ${fitting.map((entry) => entry.hostId).join(", ")} had room`).toEqual([]);
          } else {
            expect(usable.map((entry) => entry.poolId), `seed ${seed}: a pool outside the order`).toContain(choice.pool.poolId);
            environments += 1;
            placements.push({ environmentId: `env-${environments}`, workspaceId, accountId: "account", hostId: choice.host.hostId, poolId: choice.pool.poolId, epoch: 1, limits: LIMITS, phase: next() < 0.2 ? "reserved" : "running", sinceMs: 0 });
          }
        }
        for (const candidate of hosts) {
          const own = POOLS.find((entry) => entry.poolId === candidate.poolId)!;
          const held = computeRoomMath.held(candidate.hostId, placements);
          const total = computeRoomMath.hostTotal(candidate, own);
          expect(held.memoryBytes <= total.memoryBytes && held.cpus <= total.cpus + 1e-9 && held.diskBytes <= total.diskBytes, `seed ${seed} step ${step}: ${candidate.hostId} overfilled`).toBe(true);
          const workspaces = new Set(placements.filter((placement) => placement.hostId === candidate.hostId).map((placement) => placement.workspaceId));
          if (own.tenancy === "one-workspace-per-host") expect(workspaces.size, `seed ${seed} step ${step}: ${candidate.hostId} mixes workspaces`).toBeLessThanOrEqual(1);
          if (own.owner.kind === "workspace") expect([...workspaces].every((id) => own.owner.kind === "workspace" && id === own.owner.workspaceId), `seed ${seed}: another workspace on ${candidate.hostId}`).toBe(true);
        }
      }
    }
  });

  it("chooses best fit: the fullest host that still fits, so others can empty", () => {
    const hosts = [host("s1", "shared", 4, null), host("s2", "shared", 2, null)];
    const placements: ComputePlacement[] = [{ environmentId: "e", workspaceId: "ws-a", accountId: "a", hostId: "s1", poolId: "shared", epoch: 1, limits: LIMITS, phase: "running", sinceMs: 0 }];
    // s1 has 3 free and s2 has 2 free: s2 is the tighter fit.
    expect(chooseComputeHost({ pools: [POOLS[1]!], hosts, placements, limits: LIMITS, workspaceId: "ws-b", placeable: () => true })?.host.hostId).toBe("s2");
    // A confirmed size below what the host reports is the size used.
    expect(computeRoomMath.slots(LIMITS, computeRoomMath.hostTotal(host("x", "shared", 4, 1), POOLS[1]!))).toBe(1);
  });
});
