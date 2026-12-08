import { existsSync } from "node:fs";
import path from "node:path";
import { createHostSecretKeyProtection } from "../../custody/keyring/index.ts";
import { AesGcmSecretKeyHostProtection, type SecretKeyHostProtection } from "../../custody/protection/index.ts";

/**
 * The host protection a restored server would use: the given keyring file
 * (`FLUXIQ_SECRET_KEYS_KEYRING_FILE`, as `service` reads it), or else the
 * root's own local keyring under `<state dir>/host-secrets/`, as `local` and
 * `self-hosted` read it. A root without one gets a protection that opens
 * nothing, so its host-sealed keys fail verification instead of a new keyring
 * being created inside the restored root.
 */
export function restoredHostProtection(stateDir: string, keyringFile: string | undefined): SecretKeyHostProtection {
  if (keyringFile !== undefined) return createHostSecretKeyProtection({ profile: "service", keyringFile });
  const local = path.join(stateDir, "host-secrets", process.platform === "win32" ? "keyring.dpapi" : "keyring.json");
  if (existsSync(local)) return createHostSecretKeyProtection({ profile: "local", rootDir: stateDir });
  return new AesGcmSecretKeyHostProtection(() => undefined);
}
