import { createHmac } from "node:crypto";

/**
 * The `FluxIQ-Signature` header for `body`: `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + body)>`.
 * The same form signs Core's request to an endpoint and the endpoint's callback to Core.
 */
export function handOffSignatureHeader(secret: string, timestampSeconds: number, body: string): string {
  const digest = createHmac("sha256", secret).update(`${timestampSeconds}.${body}`, "utf8").digest("hex");
  return `t=${timestampSeconds},v1=${digest}`;
}
