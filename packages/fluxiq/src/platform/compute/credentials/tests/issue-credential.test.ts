import { describe, expect, it } from "vitest";
import { authenticateComputeHost, ComputeHostKey, computeSecretDigest, enrolComputeHost, issueComputeHostCredential } from "../index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import { storeTestToken, TEST_FACTS, testCredentialDeps } from "../../tests/test-credential-deps.ts";

type Deps = ReturnType<typeof testCredentialDeps>;

async function joined(deps: Deps): Promise<{ hostId: string; key: ComputeHostKey }> {
  const { token } = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
  const key = ComputeHostKey.generate();
  const nonce = deps.challenges.issue().nonce;
  const signature = key.sign("fluxiq.compute.enrol.v1", [deps.installId, deps.origin, computeSecretDigest(token), key.publicKey, nonce]);
  const { hostId } = await enrolComputeHost(deps, { token, publicKey: key.publicKey, facts: TEST_FACTS, nonce, signature }, "a");
  return { hostId, key };
}

function credentialRequest(deps: Pick<Deps, "challenges" | "installId" | "origin">, hostId: string, key: ComputeHostKey, counter: number) {
  const nonce = deps.challenges.issue().nonce;
  return { hostId, nonce, counter, signature: key.sign("fluxiq.compute.credential.v1", [deps.installId, deps.origin, hostId, nonce, counter]) };
}

function channelProof(deps: Pick<Deps, "challenges" | "installId" | "origin">, hostId: string, key: ComputeHostKey, credential: string) {
  const nonce = deps.challenges.issue().nonce;
  return { purpose: "fluxiq.compute.channel.v1" as const, nonce, signature: key.sign("fluxiq.compute.channel.v1", [deps.installId, deps.origin, hostId, computeSecretDigest(credential), nonce]) };
}

async function code(work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => null, (caught: unknown) => caught);
  expect(error).toBeInstanceOf(ComputeRefusal);
  return (error as ComputeRefusal).code;
}

describe("B3 host credentials bound to the key, per install", () => {
  it("issues a 15-minute credential with a counter that only goes up, storing only its digest", async () => {
    const deps = testCredentialDeps();
    const { hostId, key } = await joined(deps);
    const first = await issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 0));
    expect(first.counter).toBe(1);
    expect(first.expiresAtMs - deps.now()).toBe(15 * 60_000);
    expect(deps.registry.credentials.has(computeSecretDigest(first.credential))).toBe(true);
    expect(JSON.stringify([...deps.registry.credentials.values()])).not.toContain(first.credential);
    const second = await issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 1));
    expect(second.counter).toBe(2);
    await expect(authenticateComputeHost(deps, { hostId, credential: second.credential, proof: channelProof(deps, hostId, key, second.credential) })).resolves.toMatchObject({ host: { hostId } });
    // Only the newest credential is current.
    expect(await code(authenticateComputeHost(deps, { hostId, credential: first.credential, proof: channelProof(deps, hostId, key, first.credential) }))).toBe("credential-invalid");
  });

  it("refuses a credential without the key's signature, a stolen credential with an attacker's key, and an expired one", async () => {
    const deps = testCredentialDeps();
    const { hostId, key } = await joined(deps);
    const { credential } = await issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 0));
    expect(await code(authenticateComputeHost(deps, { hostId, credential, proof: { purpose: "fluxiq.compute.channel.v1", nonce: deps.challenges.issue().nonce, signature: "AAAA" } }))).toBe("proof-invalid");
    const attacker = ComputeHostKey.generate();
    expect(await code(authenticateComputeHost(deps, { hostId, credential, proof: channelProof(deps, hostId, attacker, credential) }))).toBe("proof-invalid");
    expect(await code(issueComputeHostCredential(deps, credentialRequest(deps, hostId, attacker, 1)))).toBe("proof-invalid");
    deps.clock.advance(15 * 60_000);
    expect(await code(authenticateComputeHost(deps, { hostId, credential, proof: channelProof(deps, hostId, key, credential) }))).toBe("credential-invalid");
  });

  it("refuses at install B a credential and a proof made for install A, whatever host name they are sent to", async () => {
    const shared = testCredentialDeps();
    const a = shared;
    const b = testCredentialDeps({ installId: "install-b", registry: shared.registry, clock: shared.clock });
    const { hostId, key } = await joined(a);
    const { credential } = await issueComputeHostCredential(a, credentialRequest(a, hostId, key, 0));
    // The host signs install A's text over B's own challenge: B refuses it.
    const nonce = b.challenges.issue().nonce;
    const signedForA = key.sign("fluxiq.compute.channel.v1", [a.installId, a.origin, hostId, computeSecretDigest(credential), nonce]);
    expect(await code(authenticateComputeHost(b, { hostId, credential, proof: { purpose: "fluxiq.compute.channel.v1", nonce, signature: signedForA } }))).toBe("proof-invalid");
    expect(await code(issueComputeHostCredential(b, credentialRequest({ ...b, installId: a.installId }, hostId, key, 1)))).toBe("proof-invalid");
  });

  it("M6: a stale counter marks the host suspect, and a suspect or removed host gets nothing more", async () => {
    const deps = testCredentialDeps();
    const { hostId, key } = await joined(deps);
    await issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 0));
    await issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 1));
    // A copy of the key that last saw counter 1 renews after the original moved on to 2.
    expect(await code(issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 1)))).toBe("host-suspect");
    expect((await deps.registry.getHost(hostId))?.suspectReason).toMatch(/copied/u);
    expect(await code(issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 2)))).toBe("host-suspect");
    const other = await joined(deps);
    await deps.registry.revokeHost(other.hostId, deps.now());
    expect(await code(issueComputeHostCredential(deps, credentialRequest(deps, other.hostId, other.key, 0)))).toBe("host-revoked");
  });

  it("M6: two copies of one key renewing from the same counter at the same moment cannot both get a credential", async () => {
    const deps = testCredentialDeps();
    const { hostId, key } = await joined(deps);
    await issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 0));
    const results = await Promise.allSettled([
      issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 1)),
      issueComputeHostCredential(deps, credentialRequest(deps, hostId, key, 1))
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((result) => result.status === "rejected");
    expect((refused as PromiseRejectedResult).reason).toMatchObject({ code: "host-suspect" });
    expect((await deps.registry.getHost(hostId))?.suspectReason).toMatch(/copied/u);
  });
});
