import { createHash } from "node:crypto";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import { environmentViewWithoutSecrets } from "./without-secrets.ts";

/** A digest of what a view holds, secret values left out, so Core can tell a changed state from an unchanged one. */
export function environmentViewDigest(view: EnvironmentView): string {
  return createHash("sha256").update(JSON.stringify(environmentViewWithoutSecrets(view))).digest("hex").slice(0, 32);
}
