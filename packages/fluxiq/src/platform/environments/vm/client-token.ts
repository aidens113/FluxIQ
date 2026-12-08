import { createHash } from "node:crypto";
import { ENVIRONMENT_ID_PATTERN } from "../model/index.ts";

/**
 * The client token an environment's machine is created under, derived from
 * the deployment, the environment id and a generation alone, so a repeated
 * create is a replay of the first. Generation 0 is an environment's first
 * machine; a token whose machine has since been terminated stays bound to it
 * at the provider, so the next machine (an environment deleted and created
 * again, or a machine that was terminated outside FluxIQ) takes the next
 * generation. 53 ASCII characters, within every provider's limit we know of
 * (64 on AWS).
 */
export function vmClientToken(deployment: string, environmentId: string, generation: number): string {
  if (typeof environmentId !== "string" || !ENVIRONMENT_ID_PATTERN.test(environmentId)) throw new TypeError("Invalid environment id");
  if (!Number.isSafeInteger(generation) || generation < 0) throw new TypeError("Invalid machine generation");
  const digest = createHash("sha256").update(`${deployment}\u0000${environmentId}\u0000${generation}`).digest("hex");
  return `fxvm-${digest.slice(0, 48)}`;
}
