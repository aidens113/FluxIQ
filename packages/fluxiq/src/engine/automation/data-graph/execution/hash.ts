import { createHash } from "node:crypto";
import { automationStudioRecordJsonFragments } from "@fluxiq/contracts/records";

/** Stream canonical JSON into a digest without constructing one large serialized source value. */
export function resultDataGraphHash(value: unknown): string {
  const hash = createHash("sha256");
  for (const part of automationStudioRecordJsonFragments(value, true)) hash.update(part);
  return "sha256:" + hash.digest("hex");
}
