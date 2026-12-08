import { createHostSecretKeyProtection } from "../../custody/index.ts";
import type { SecretKeyHostProtection } from "../../custody/index.ts";

/**
 * The install's host keyring for compute: cloud account keys, the install's tag secret and the
 * workspace profile keys are sealed by the same keyring the secret-key store uses, so one backup of
 * the keyring covers them all. `service` reads it from `FLUXIQ_SECRET_KEYS_KEYRING_FILE` and refuses
 * without it; a local or self-hosted install without the file keeps it under its FluxIQ root.
 */
export function computeHostProtection(input: { profile: "local" | "self-hosted" | "service"; fluxiqRoot: string; env?: Readonly<Record<string, string | undefined>> }): SecretKeyHostProtection {
  const keyringFile = (input.env ?? process.env)["FLUXIQ_SECRET_KEYS_KEYRING_FILE"];
  return createHostSecretKeyProtection({ profile: input.profile, rootDir: input.fluxiqRoot, ...(keyringFile ? { keyringFile } : {}) });
}
