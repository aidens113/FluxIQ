import { existsSync } from "node:fs";
import path from "node:path";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { SecretKeyDataKeys } from "../../../programs/secret-keys/runtime/access/index.ts";
import { isSecretKeyRecord } from "../../../programs/secret-keys/runtime/record-guard.ts";
import { SecretValueSealer } from "../../../programs/secret-keys/runtime/value-sealer.ts";
import type { SecretKeyHostProtection } from "../../custody/protection/index.ts";
import type { RestoreVerifyFailure, RestoreVerifyReport } from "./types.ts";

/** `SecretKeysService.storeKind`: the Secret Keys rows of a root's global database. */
const SECRET_KEYS_STORE_KIND = "secret.keys";

/** One state root's keys and the custody they must open under. */
export type KeyScope = {
  /** How a failure names this root: `platform` or `workspace/<id>`. */
  label: string;
  stateDir: string;
  /** The custody store ids a key here may be bound to: a workspace's own id, or the platform root's candidates. */
  storeIds: readonly string[];
  /** When given, the owner each key names must be one of these people. */
  owners?: ReadonlySet<string> | undefined;
};

/**
 * Opens every host-sealed provider key of one root with the restored keyring,
 * through Secret Keys' own data-key path, which also decrypts the value and
 * checks it against its record; the key and value are dropped at once and
 * only counted. The protection binds each key to its store (its workspace),
 * owner and record, so a key restored into another workspace's root, or
 * under another owner, does not open. A key sealed only to its owner's
 * sign-in is counted apart: the host cannot open it by design.
 */
export async function verifyKeys(scope: KeyScope, protection: SecretKeyHostProtection, failures: RestoreVerifyFailure[], totals: RestoreVerifyReport["keys"]): Promise<void> {
  if (!existsSync(path.join(scope.stateDir, "global.sqlite"))) return;
  const repository = new SQLiteRepository({ rootDir: scope.stateDir, kind: SECRET_KEYS_STORE_KIND, layoutVersion: 2 });
  const sealer = new SecretValueSealer();
  for (const row of await repository.list({})) {
    if (row.data.recordType !== "secret-key") continue;
    totals.checked += 1;
    const subject = `${scope.label}/${row.id}`;
    if (!isSecretKeyRecord(row.data, sealer)) {
      failures.push({ code: "verify.key_unreadable", subject });
      continue;
    }
    const record = row.data;
    if (record.hostProtection === undefined) {
      totals.ownerOnly += 1;
      continue;
    }
    const owner = record.hostProtection.ownerUserId;
    if (scope.owners !== undefined && !scope.owners.has(owner)) failures.push({ code: "verify.key_owner_missing", subject });
    if (await opens(record, owner, scope.storeIds, protection, sealer)) totals.opened += 1;
    else failures.push({ code: "verify.key_unopenable", subject });
  }
}

async function opens(record: Parameters<SecretKeyDataKeys["open"]>[0], owner: string, storeIds: readonly string[], protection: SecretKeyHostProtection, sealer: SecretValueSealer): Promise<boolean> {
  const failures: unknown[] = [];
  for (const storeId of storeIds) {
    try {
      const key = await new SecretKeyDataKeys({ hostProtection: protection, storeId, sealer }).open(record, owner);
      key.fill(0);
      return true;
    } catch (error) {
      // Another candidate store may be the one this key is bound to; every refusal is kept until one opens it.
      failures.push(error);
    }
  }
  return false;
}
