import { createHmac, timingSafeEqual } from "node:crypto";

const MANAGED_BY = "fluxiq-compute";

/**
 * The tags every machine Core creates carries (L3): this install, the manager, the operation that
 * created it, and `fluxiq:mac`, an HMAC-SHA256 under the install's secret over the install and the
 * operation. A machine is ours only if its MAC verifies, and the reconciler deletes one only when the
 * operation's own record does not name another machine, so tags copied onto a machine Core did not
 * create neither verify (without the secret) nor match (with copied tags) and it is never touched.
 */
function tags(input: { secret: Buffer; installId: string; operationId: string }): Record<string, string> {
  return {
    "fluxiq:install": input.installId,
    "fluxiq:managed-by": MANAGED_BY,
    "fluxiq:operation": input.operationId,
    "fluxiq:mac": mac(input)
  };
}

/** The tags a provider lists this install's machines by. */
function installTags(installId: string): Record<string, string> {
  return { "fluxiq:install": installId, "fluxiq:managed-by": MANAGED_BY };
}

/** The machine's operation when its tags name this install and their MAC verifies; null otherwise. */
function verified(input: { secret: Buffer; installId: string; tags: Readonly<Record<string, string>> }): string | null {
  const operationId = input.tags["fluxiq:operation"];
  const given = input.tags["fluxiq:mac"];
  if (input.tags["fluxiq:install"] !== input.installId || input.tags["fluxiq:managed-by"] !== MANAGED_BY) return null;
  if (typeof operationId !== "string" || typeof given !== "string") return null;
  const expected = Buffer.from(mac({ secret: input.secret, installId: input.installId, operationId }), "utf8");
  const actual = Buffer.from(given, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual) ? operationId : null;
}

function mac(input: { secret: Buffer; installId: string; operationId: string }): string {
  return createHmac("sha256", input.secret).update(JSON.stringify(["fluxiq.compute.machine.v1", input.installId, input.operationId]), "utf8").digest("base64url");
}

export const computeMachineTags = Object.freeze({ tags, installTags, verified });
