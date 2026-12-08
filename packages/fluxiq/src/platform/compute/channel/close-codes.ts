import type { ComputeRefusalCode } from "../model/index.ts";

/**
 * WebSocket close codes the channel uses. A refused handshake closes with `refused` and the refusal
 * code as its reason, so the host can show the person the matching words.
 */
export const COMPUTE_CLOSE = Object.freeze({
  normal: 1000,
  goingAway: 1001,
  violation: 1008,
  refused: 4003,
  liveness: 4008,
  revoked: 4010
});

/** The refusal code a close carries, when it is one. */
export function computeCloseRefusal(code: number, reason: string): ComputeRefusalCode | null {
  if (code !== COMPUTE_CLOSE.refused && code !== COMPUTE_CLOSE.revoked) return null;
  const known: readonly ComputeRefusalCode[] = ["token-invalid", "proof-invalid", "host-revoked", "host-suspect", "credential-invalid", "protocol-mismatch", "not-allowed", "invalid-request", "not-found"];
  return (known as readonly string[]).includes(reason) ? reason as ComputeRefusalCode : null;
}
