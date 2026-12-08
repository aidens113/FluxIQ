import { ComputeRefusal } from "../model/index.ts";
import type { ComputeHost, ComputeHostCredential } from "../model/index.ts";
import { assertComputeHostUsable } from "./issue-credential.ts";
import { COMPUTE_REFUSAL_TEXT } from "./refusal-text.ts";
import { computeSecretDigest } from "./secret-digest.ts";
import type { ComputeCredentialDeps } from "./types.ts";
import { computeSignatures } from "./verify-signature.ts";

export type ComputeHostProof =
  | { purpose: "fluxiq.compute.channel.v1"; nonce: string; signature: string }
  | { purpose: "fluxiq.compute.stream.v1"; streamId: string; nonce: string; signature: string };

export type ComputeAuthenticatedHost = { host: ComputeHost; credential: ComputeHostCredential };

/**
 * Authenticates one connection: the credential from `Authorization: FluxIQ-Host`, which must be the
 * host's newest, unexpired and unrevoked, and a signature by the host's key over a challenge this
 * connection was just sent (L2: the host's state is read again on every connection). A credential
 * without the key, or the key without a current credential, admits nothing.
 */
export async function authenticateComputeHost(deps: ComputeCredentialDeps, input: { hostId: string; credential: string; proof: ComputeHostProof }): Promise<ComputeAuthenticatedHost> {
  const nowMs = deps.now();
  const credentialDigest = computeSecretDigest(input.credential);
  const stored = await deps.registry.findCredential(credentialDigest);
  const host = await deps.registry.getHost(input.hostId);
  assertComputeHostUsable(host);
  if (stored === null || stored.hostId !== host.hostId || stored.revokedAtMs !== null || stored.expiresAtMs <= nowMs || stored.counter !== host.credentialCounter) {
    throw new ComputeRefusal("credential-invalid", COMPUTE_REFUSAL_TEXT.credential);
  }
  const { proof } = input;
  const expiresAtMs = deps.challenges.verify(proof.nonce);
  const signed = proof.purpose === "fluxiq.compute.channel.v1"
    ? [deps.installId, deps.origin, host.hostId, credentialDigest, proof.nonce]
    : [deps.installId, deps.origin, host.hostId, credentialDigest, proof.streamId, proof.nonce];
  if (expiresAtMs === null || !computeSignatures.verify(host.publicKey, proof.purpose, signed, proof.signature)) throw new ComputeRefusal("proof-invalid", COMPUTE_REFUSAL_TEXT.proof);
  if (!await deps.registry.consumeNonce(proof.nonce, expiresAtMs, nowMs)) throw new ComputeRefusal("proof-invalid", COMPUTE_REFUSAL_TEXT.proof);
  return { host, credential: stored };
}
