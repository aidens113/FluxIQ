// Which server a Node program talks to: an explicit address, `FLUXIQ_ENDPOINT`, the
// profile's or project's, then the local engine. "local" means the local engine's
// default address. The address must be one the connection contract accepts.

import { DEFAULT_ENGINE_URL, serverOrigin, type AddressTrust } from "../connection/index.ts";
import type { ResolvedCredential } from "../keys/index.ts";
import { readProjectConfig } from "../keys/index.ts";

/** The server's origin. `trust` says whether a plain address on another machine is accepted, and whether the connection carries an API key. */
export function resolveEndpoint(explicit: string | undefined, credential: ResolvedCredential | undefined, env: NodeJS.ProcessEnv, cwd: string, trust: AddressTrust = {}): string {
  const chosen = explicit ?? (env.FLUXIQ_ENDPOINT !== undefined && env.FLUXIQ_ENDPOINT !== "" ? env.FLUXIQ_ENDPOINT : undefined) ?? credential?.endpoint ?? readProjectConfig(cwd)?.endpoint ?? "local";
  return serverOrigin(chosen === "local" ? DEFAULT_ENGINE_URL : chosen, { ...trust, withApiKey: trust.withApiKey === true || credential !== undefined });
}
