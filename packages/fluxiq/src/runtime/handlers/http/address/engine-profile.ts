import type { FluxIQProfile } from "@fluxiq/contracts/platform";
import { resolveFluxIQProfile } from "../../../../platform/profile/index.ts";

type ProcessLike = { process?: { env?: Readonly<Record<string, string | undefined>> } };

/**
 * The profile of the engine this code runs in, for the endpoint rules: `FLUXIQ_PROFILE` as
 * `resolveFluxIQProfile` reads it (unset is `local`). With no process environment at all it is
 * `service`, the strictest, so an unknown engine is never treated as a local one.
 */
export function handOffEngineProfile(): FluxIQProfile {
  const env = (globalThis as ProcessLike).process?.env;
  return env === undefined ? "service" : resolveFluxIQProfile(env);
}
