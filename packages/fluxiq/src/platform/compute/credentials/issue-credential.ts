import { randomBytes } from "node:crypto";
import { ComputeRefusal } from "../model/index.ts";
import type { ComputeHost } from "../model/index.ts";
import { COMPUTE_REFUSAL_TEXT } from "./refusal-text.ts";
import { computeSecretDigest } from "./secret-digest.ts";
import type { ComputeCredentialDeps } from "./types.ts";
import { computeSignatures } from "./verify-signature.ts";

export type ComputeCredentialRequest = { hostId: string; nonce: string; counter: number; signature: string };
export type ComputeIssuedCredential = { credential: string; expiresAtMs: number; counter: number };

/** Refuses a host that may no longer act: removed, or marked suspect until it joins again. */
export function assertComputeHostUsable(host: ComputeHost | null): asserts host is ComputeHost {
  if (host === null) throw new ComputeRefusal("credential-invalid", COMPUTE_REFUSAL_TEXT.credential);
  if (host.revokedAtMs !== null) throw new ComputeRefusal("host-revoked", COMPUTE_REFUSAL_TEXT.revoked);
  if (host.suspectReason !== null) throw new ComputeRefusal("host-suspect", COMPUTE_REFUSAL_TEXT.suspect);
}

/**
 * A short-lived credential bound to the host's key: the first one from
 * `POST /hosts/<hostId>/credential`, and each renewal in-band (`credential.renew`). The host signs
 * the install, the origin it dialled, its id, a fresh challenge and the counter it last received. A
 * counter that is not the host's current one means a second copy of the key renewed in between (M6):
 * the host is marked suspect and must join again. Only the credential's digest is stored.
 */
export async function issueComputeHostCredential(deps: ComputeCredentialDeps, request: ComputeCredentialRequest): Promise<ComputeIssuedCredential> {
  const host = await deps.registry.getHost(request.hostId);
  assertComputeHostUsable(host);
  const expiresAtMs = deps.challenges.verify(request.nonce);
  const signed = [deps.installId, deps.origin, host.hostId, request.nonce, request.counter];
  if (expiresAtMs === null || !computeSignatures.verify(host.publicKey, "fluxiq.compute.credential.v1", signed, request.signature)) {
    throw new ComputeRefusal("proof-invalid", COMPUTE_REFUSAL_TEXT.proof);
  }
  const nowMs = deps.now();
  if (!await deps.registry.consumeNonce(request.nonce, expiresAtMs, nowMs)) throw new ComputeRefusal("proof-invalid", COMPUTE_REFUSAL_TEXT.proof);
  const counter = request.counter + 1;
  const credential = randomBytes(32).toString("base64url");
  const credentialExpiresAtMs = nowMs + deps.credentialMinutes * 60_000;
  const record = { digest: computeSecretDigest(credential), hostId: host.hostId, counter, issuedAtMs: nowMs, expiresAtMs: credentialExpiresAtMs, revokedAtMs: null };
  // The check and the write are one transaction, so two copies of one key renewing from the same counter cannot both win.
  if (request.counter !== host.credentialCounter || !await deps.registry.advanceCredential({ expectedCounter: request.counter, credential: record })) {
    await deps.registry.updateHost(host.hostId, { suspectReason: "A credential counter older than the current one was presented: the host key may have been copied." });
    await deps.registry.recordActivity({ hostId: host.hostId, atMs: nowMs, kind: "suspect", detail: "Marked suspect: a stale credential counter was presented. Join the host again.", ok: false });
    throw new ComputeRefusal("host-suspect", COMPUTE_REFUSAL_TEXT.suspect);
  }
  assertComputeHostUsable(await deps.registry.getHost(host.hostId));
  return { credential, expiresAtMs: credentialExpiresAtMs, counter };
}
