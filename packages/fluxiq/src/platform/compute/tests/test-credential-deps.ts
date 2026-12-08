import { randomBytes } from "node:crypto";
import { ComputeChallenges, computeEnrolmentTokens } from "../credentials/index.ts";
import type { ComputeHostRouteDeps } from "../credentials/index.ts";
import type { ComputeEnrolmentToken, ComputeHostFacts } from "../model/index.ts";
import { FakeHostRegistry } from "./fake-host-registry.ts";

/** A clock tests move by hand. */
export type TestClock = { now(): number; advance(ms: number): void };

export function testClock(startMs = 1_800_000_000_000): TestClock {
  let current = startMs;
  return { now: () => current, advance: (ms) => { current += ms; } };
}

/** An install's credential and route dependencies over a fake store. */
export function testCredentialDeps(options: { installId?: string; origin?: string; clock?: TestClock; registry?: FakeHostRegistry; challengeSecret?: Buffer } = {}): ComputeHostRouteDeps & { registry: FakeHostRegistry; clock: TestClock } {
  const clock = options.clock ?? testClock();
  const registry = options.registry ?? new FakeHostRegistry();
  let hosts = 0;
  return {
    registry,
    clock,
    challenges: new ComputeChallenges({ now: clock.now, ...(options.challengeSecret === undefined ? {} : { secret: options.challengeSecret }) }),
    installId: options.installId ?? "install-a",
    origin: options.origin ?? "https://app.example.org",
    imageRepository: "registry.example.org/fluxiq",
    agentImage: null,
    credentialMinutes: 15,
    now: clock.now,
    newHostId: () => {
      hosts += 1;
      return `host-${hosts}-${randomBytes(3).toString("hex")}`;
    }
  };
}

/** Stores a token and answers its text (shown once, as the panel shows it). */
export async function storeTestToken(registry: FakeHostRegistry, input: { uses?: number; expiresAtMs: number; revoked?: boolean; poolId?: string }): Promise<{ token: string; record: ComputeEnrolmentToken }> {
  const { token, digest } = computeEnrolmentTokens.mint();
  const record: ComputeEnrolmentToken = {
    tokenId: `token-${randomBytes(4).toString("hex")}`,
    digest,
    poolId: input.poolId ?? "pool-default",
    workspaceId: null,
    usesLeft: input.uses ?? 1,
    expiresAtMs: input.expiresAtMs,
    createdBy: "admin",
    createdAtMs: input.expiresAtMs - 3_600_000,
    revokedAtMs: input.revoked === true ? input.expiresAtMs - 1 : null,
    machineOperationId: null
  };
  await registry.createToken(record);
  return { token, record };
}

export const TEST_FACTS: ComputeHostFacts = Object.freeze({
  name: "worker-1",
  os: "Linux",
  arch: "x86_64",
  dockerVersion: "27.3.1",
  agentVersion: "0.1.0",
  reported: { memoryBytes: 16 * 1024 ** 3, cpus: 8, diskBytes: 200 * 1024 ** 3 }
}) as ComputeHostFacts;
