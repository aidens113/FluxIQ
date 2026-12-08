import path from "node:path";
import type { SecretKeyHostProtection } from "../../custody/index.ts";
import { EncryptedComputeProfiles } from "./encrypted-compute-profiles.ts";
import { FilesystemArchiveStore } from "./filesystem-archive-store.ts";
import { SQLiteProfileKeyStore } from "./sqlite-profile-key-store.ts";
import { SQLiteProfilePointerStore } from "./sqlite-profile-pointer-store.ts";

/**
 * The install's saved profiles under its data root: workspace keys in
 * `platform/compute/profile-keys/` (backed up apart, on a short retention: M9), and archives with their
 * pointers in `platform/compute/profiles/` (backed up together with the host keyring). `storeId` names the
 * compute store in every key's sealing context; `hostProtection` is the install's host keyring
 * (`createHostSecretKeyProtection`).
 */
export function createComputeProfiles(options: { dataRoot: string; storeId: string; hostProtection: SecretKeyHostProtection }): EncryptedComputeProfiles {
  const compute = path.join(options.dataRoot, "platform", "compute");
  const keys = new SQLiteProfileKeyStore({ rootDir: path.join(compute, "profile-keys"), storeId: options.storeId, hostProtection: options.hostProtection });
  const pointers = new SQLiteProfilePointerStore({ rootDir: path.join(compute, "profiles") });
  const archives = new FilesystemArchiveStore({ rootDir: path.join(compute, "profiles") });
  const close = async (): Promise<void> => {
    await keys.close();
    await pointers.close();
  };
  return new EncryptedComputeProfiles({ keys, pointers, archives, close });
}
