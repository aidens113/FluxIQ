import { ComputeRefusal } from "../model/index.ts";
import type { ComputeHost, ComputeHostFacts } from "../model/index.ts";
import { computeFrameFields as f } from "../protocol/index.ts";
import { computeEnrolmentTokens } from "./enrolment-tokens.ts";
import { COMPUTE_REFUSAL_TEXT } from "./refusal-text.ts";
import { computeSecretDigest } from "./secret-digest.ts";
import type { ComputeCredentialDeps } from "./types.ts";
import { computeSignatures } from "./verify-signature.ts";

export type ComputeEnrolRequest = { token: string; publicKey: string; facts: ComputeHostFacts; nonce: string; signature: string };
export type ComputeEnrolAnswer = { hostId: string; installId: string; imageRepository: string };

function readRequest(body: unknown): ComputeEnrolRequest {
  const bag = f.record(body, ["token", "publicKey", "facts", "nonce", "signature"], "enrol");
  return { token: f.text(bag, "token", "enrol"), publicKey: f.token(bag, "publicKey", "enrol"), facts: f.facts(bag["facts"], "enrol.facts"), nonce: f.token(bag, "nonce", "enrol"), signature: f.token(bag, "signature", "enrol") };
}

/**
 * `POST /api/platform/v1/compute/enrol`: proves the caller holds the key it registers, over a fresh
 * challenge of this install and the origin it dialled, then spends one use of the token and records
 * the host, in one store transaction. Every token failure (unknown, used up, expired, revoked) gives
 * the same answer, and the token itself is never stored, logged or echoed.
 */
export async function enrolComputeHost(deps: ComputeCredentialDeps, body: unknown, joinedFrom: string): Promise<ComputeEnrolAnswer> {
  const request = readRequest(body);
  if (!computeEnrolmentTokens.looksLike(request.token)) throw new ComputeRefusal("token-invalid", COMPUTE_REFUSAL_TEXT.token);
  const tokenDigest = computeSecretDigest(request.token);
  const expiresAtMs = deps.challenges.verify(request.nonce);
  const signed = [deps.installId, deps.origin, tokenDigest, request.publicKey, request.nonce];
  if (expiresAtMs === null || !computeSignatures.verify(request.publicKey, "fluxiq.compute.enrol.v1", signed, request.signature)) {
    throw new ComputeRefusal("proof-invalid", COMPUTE_REFUSAL_TEXT.proof);
  }
  const nowMs = deps.now();
  if (!await deps.registry.consumeNonce(request.nonce, expiresAtMs, nowMs)) throw new ComputeRefusal("proof-invalid", COMPUTE_REFUSAL_TEXT.proof);
  const host: Omit<ComputeHost, "poolId" | "tokenId"> = {
    hostId: deps.newHostId(),
    installId: deps.installId,
    origin: deps.origin,
    publicKey: request.publicKey,
    facts: request.facts,
    confirmed: null,
    connection: "joining",
    draining: false,
    suspectReason: null,
    revokedAtMs: null,
    servingWorkspaceId: null,
    machineId: null,
    joinedFrom,
    joinedAtMs: nowMs,
    lastSeenAtMs: null,
    credentialCounter: 0
  };
  const enrolled = await deps.registry.enrolHost({ tokenDigest, nowMs, host });
  if (!enrolled.ok) throw new ComputeRefusal("token-invalid", COMPUTE_REFUSAL_TEXT.token);
  await deps.registry.recordActivity({ hostId: enrolled.host.hostId, atMs: nowMs, kind: "joined", detail: `Joined from ${joinedFrom} as ${request.facts.name}.`, ok: true });
  return { hostId: enrolled.host.hostId, installId: deps.installId, imageRepository: deps.imageRepository };
}
