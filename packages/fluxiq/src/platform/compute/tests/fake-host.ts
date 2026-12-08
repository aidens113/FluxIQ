import { ComputeHostKey, computeSecretDigest, enrolComputeHost, issueComputeHostCredential } from "../credentials/index.ts";
import type { ComputeChannel } from "../channel/index.ts";
import { COMPUTE_PROTOCOL_VERSION, computeFrameCodec } from "../protocol/index.ts";
import type { ComputeFrame } from "../protocol/index.ts";
import { memorySocketPair, type MemorySocket } from "./memory-socket-pair.ts";
import { storeTestToken, TEST_FACTS, type testCredentialDeps } from "./test-credential-deps.ts";

type Deps = ReturnType<typeof testCredentialDeps>;

/** A joined host's secrets, as a real agent would hold them. */
export type TestHost = { hostId: string; key: ComputeHostKey; credential: string; counter: number };

/** Joins a host and gives it its first credential, through the real enrolment and credential code. */
export async function joinTestHost(deps: Deps): Promise<TestHost> {
  const { token } = await storeTestToken(deps.registry, { expiresAtMs: deps.now() + 3_600_000 });
  const key = ComputeHostKey.generate();
  const enrolNonce = deps.challenges.issue().nonce;
  const { hostId } = await enrolComputeHost(deps, { token, publicKey: key.publicKey, facts: TEST_FACTS, nonce: enrolNonce, signature: key.sign("fluxiq.compute.enrol.v1", [deps.installId, deps.origin, computeSecretDigest(token), key.publicKey, enrolNonce]) }, "test");
  const nonce = deps.challenges.issue().nonce;
  const issued = await issueComputeHostCredential(deps, { hostId, nonce, counter: 0, signature: key.sign("fluxiq.compute.credential.v1", [deps.installId, deps.origin, hostId, nonce, 0]) });
  return { hostId, key, credential: issued.credential, counter: issued.counter };
}

/** The next frame the host side hears, or the close. */
export function nextFrame(socket: MemorySocket): Promise<ComputeFrame | { closed: { code: number; reason: string } }> {
  return new Promise((resolve) => {
    socket.listen({
      text: (message) => resolve(computeFrameCodec.decode(message)),
      close: (code, reason) => resolve({ closed: { code, reason } })
    });
  });
}

/**
 * A hand-driven host on a control connection: it answers the challenge with a proper `hello` (or a
 * tampered one) and hands back its end of the connection, for tests that play a malicious agent.
 */
export async function connectTestHost(channel: ComputeChannel, deps: Deps, host: TestHost, options: { protocol?: number; signWith?: ComputeHostKey; installId?: string } = {}): Promise<{ socket: MemorySocket; first: ComputeFrame | { closed: { code: number; reason: string } } }> {
  const [hostEnd, coreEnd] = memorySocketPair();
  void channel.acceptControl(coreEnd, host.credential);
  const challenge = await nextFrame(hostEnd);
  if (!("kind" in challenge) || challenge.kind !== "challenge") return { socket: hostEnd, first: challenge };
  const signature = (options.signWith ?? host.key).sign("fluxiq.compute.channel.v1", [options.installId ?? challenge.installId, challenge.origin, host.hostId, computeSecretDigest(host.credential), challenge.nonce]);
  const answer = nextFrame(hostEnd);
  hostEnd.sendText(computeFrameCodec.encode({ v: 1, kind: "hello", protocol: options.protocol ?? COMPUTE_PROTOCOL_VERSION, hostId: host.hostId, facts: TEST_FACTS, counter: host.counter, signature }));
  return { socket: hostEnd, first: await answer };
}

/** Dials a data connection for `streamId` as `host` and proves it. */
export async function dialTestStream(channel: ComputeChannel, host: TestHost, streamId: string, options: { claimed?: string } = {}): Promise<{ socket: MemorySocket; closed: Promise<{ code: number; reason: string }> }> {
  const [hostEnd, coreEnd] = memorySocketPair();
  void channel.acceptStream(coreEnd, streamId, host.credential);
  const challenge = await nextFrame(hostEnd);
  if (!("kind" in challenge) || challenge.kind !== "challenge") throw new Error("no challenge");
  const closed = new Promise<{ code: number; reason: string }>((resolve) => hostEnd.listen({ close: (code, reason) => resolve({ code, reason }) }));
  const claimed = options.claimed ?? streamId;
  hostEnd.sendText(computeFrameCodec.encode({ v: 1, kind: "stream", hostId: host.hostId, streamId: claimed, signature: host.key.sign("fluxiq.compute.stream.v1", [challenge.installId, challenge.origin, host.hostId, computeSecretDigest(host.credential), claimed, challenge.nonce]) }));
  return { socket: hostEnd, closed };
}
