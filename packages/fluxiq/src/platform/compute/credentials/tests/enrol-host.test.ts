import { describe, expect, it } from "vitest";
import { ComputeHostKey, COMPUTE_REFUSAL_TEXT, computeHostRoutes, computeSecretDigest, enrolComputeHost } from "../index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import { storeTestToken, TEST_FACTS, testCredentialDeps } from "../../tests/test-credential-deps.ts";

type Deps = ReturnType<typeof testCredentialDeps>;

function enrolBody(deps: Pick<Deps, "challenges" | "installId" | "origin">, token: string, key = ComputeHostKey.generate(), overrides: { installId?: string; origin?: string; publicKey?: string; nonce?: string } = {}) {
  const nonce = overrides.nonce ?? deps.challenges.issue().nonce;
  const signature = key.sign("fluxiq.compute.enrol.v1", [overrides.installId ?? deps.installId, overrides.origin ?? deps.origin, computeSecretDigest(token), key.publicKey, nonce]);
  return { token, publicKey: overrides.publicKey ?? key.publicKey, facts: TEST_FACTS, nonce, signature };
}

async function refusal(work: Promise<unknown>): Promise<ComputeRefusal> {
  const error = await work.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(ComputeRefusal);
  return error as ComputeRefusal;
}

describe("B1 enrolment tokens", () => {
  it("admits a valid token once, records the host and keeps only the token's digest", async () => {
    const deps = testCredentialDeps();
    const { token, record } = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
    const answer = await enrolComputeHost(deps, enrolBody(deps, token), "203.0.113.7");
    expect(answer).toMatchObject({ installId: "install-a", imageRepository: "registry.example.org/fluxiq" });
    const host = await deps.registry.getHost(answer.hostId);
    expect(host).toMatchObject({ poolId: "pool-default", tokenId: record.tokenId, joinedFrom: "203.0.113.7", connection: "joining", credentialCounter: 0 });
    expect(JSON.stringify([...deps.registry.tokens.values(), ...deps.registry.hosts.values(), deps.registry.activity])).not.toContain(token);
  });

  it("refuses reused, expired, revoked and unknown tokens with one and the same message", async () => {
    const deps = testCredentialDeps();
    const later = deps.now() + 3_600_000;
    const used = await storeTestToken(deps.registry, { expiresAtMs: later });
    await enrolComputeHost(deps, enrolBody(deps, used.token), "a");
    const expired = await storeTestToken(deps.registry, { expiresAtMs: deps.now() - 1 });
    const revoked = await storeTestToken(deps.registry, { expiresAtMs: later, revoked: true });
    const unknown = "fxct1_" + "A".repeat(43);
    const messages = [];
    for (const token of [used.token, expired.token, revoked.token, unknown, "not-a-token"]) {
      const refused = await refusal(enrolComputeHost(deps, enrolBody(deps, token), "a"));
      expect(refused.code).toBe("token-invalid");
      messages.push(refused.message);
    }
    expect(new Set(messages)).toEqual(new Set([COMPUTE_REFUSAL_TEXT.token]));
  });

  it("admits exactly one of two concurrent enrolments with a one-use token, and counts a counted token down", async () => {
    const deps = testCredentialDeps();
    const once = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
    const results = await Promise.allSettled([enrolComputeHost(deps, enrolBody(deps, once.token), "a"), enrolComputeHost(deps, enrolBody(deps, once.token), "b")]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const counted = await storeTestToken(deps.registry, { uses: 3, expiresAtMs: deps.now() + 3_600_000 });
    const three = await Promise.allSettled([1, 2, 3, 4].map(() => enrolComputeHost(deps, enrolBody(deps, counted.token), "c")));
    expect(three.filter((result) => result.status === "fulfilled")).toHaveLength(3);
  });

  it("GET agent-image checks a token without spending it", async () => {
    const deps = { ...testCredentialDeps(), agentImage: { reference: `registry.example.org/fluxiq/compute-host@sha256:${"b".repeat(64)}`, keyId: "k", signature: "s" } };
    const { token } = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
    for (let index = 0; index < 3; index += 1) expect((await computeHostRoutes.agentImage(deps, `Bearer ${token}`)).status).toBe(200);
    expect([...deps.registry.tokens.values()][0]!.usesLeft).toBe(1);
    expect(await computeHostRoutes.agentImage(deps, "Bearer fxct1_" + "Z".repeat(43))).toMatchObject({ status: 403, body: { code: "token-invalid" } });
  });
});

describe("B2 proof of possession at enrolment", () => {
  it("refuses a bad signature, a replayed challenge, another install's or origin's text and a key swapped after signing", async () => {
    const deps = testCredentialDeps();
    const later = deps.now() + 3_600_000;
    const tokens = await Promise.all([1, 2, 3, 4, 5].map(() => storeTestToken(deps.registry, { expiresAtMs: later })));
    const bad = { ...enrolBody(deps, tokens[0]!.token), signature: ComputeHostKey.generate().sign("fluxiq.compute.enrol.v1", ["x"]) };
    expect((await refusal(enrolComputeHost(deps, bad, "a"))).code).toBe("proof-invalid");

    const body = enrolBody(deps, tokens[1]!.token);
    await enrolComputeHost(deps, body, "a");
    const replay = enrolBody(deps, tokens[2]!.token, ComputeHostKey.generate(), { nonce: body.nonce });
    expect((await refusal(enrolComputeHost(deps, replay, "a"))).code).toBe("proof-invalid");

    const otherInstall = testCredentialDeps({ installId: "install-b" });
    const fromB = enrolBody(otherInstall, tokens[3]!.token);
    expect((await refusal(enrolComputeHost(deps, fromB, "a"))).code).toBe("proof-invalid");
    const otherOrigin = enrolBody(deps, tokens[3]!.token, ComputeHostKey.generate(), { origin: "https://evil.example.net" });
    expect((await refusal(enrolComputeHost(deps, otherOrigin, "a"))).code).toBe("proof-invalid");

    const swapped = enrolBody(deps, tokens[4]!.token, ComputeHostKey.generate(), { publicKey: ComputeHostKey.generate().publicKey });
    expect((await refusal(enrolComputeHost(deps, swapped, "a"))).code).toBe("proof-invalid");
    // None of the refused attempts spent a use.
    expect(tokens.slice(2).map((stored) => deps.registry.tokens.get(stored.record.tokenId)!.usesLeft)).toEqual([1, 1, 1]);
  });

  it("refuses a challenge from another server process (L4: stateless, MAC'd by this install's secret) and an expired one", async () => {
    const deps = testCredentialDeps();
    const { token } = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
    const foreign = testCredentialDeps();
    expect((await refusal(enrolComputeHost(deps, enrolBody({ ...deps, challenges: foreign.challenges }, token), "a"))).code).toBe("proof-invalid");
    const stale = enrolBody(deps, token);
    deps.clock.advance(2 * 60_000 + 1);
    expect((await refusal(enrolComputeHost(deps, stale, "a"))).code).toBe("proof-invalid");
    expect(deps.registry.nonces.size).toBe(0);
  });

  it("refuses a body with an extra field before anything is checked", async () => {
    const deps = testCredentialDeps();
    const { token } = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
    expect((await refusal(enrolComputeHost(deps, { ...enrolBody(deps, token), privileged: true }, "a"))).code).toBe("invalid-request");
  });
});
