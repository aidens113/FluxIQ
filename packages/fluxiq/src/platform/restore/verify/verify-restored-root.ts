import { existsSync } from "node:fs";
import path from "node:path";
import { SQLiteRepository } from "../../../framework/persistence/repository/sqlite-repository.ts";
import { BackupError } from "../../backup/index.ts";
import { createPlatformStore } from "../../store/index.ts";
import { restoredHostProtection } from "./restored-host-protection.ts";
import type { RestoreVerifyFailure, RestoreVerifyReport } from "./types.ts";
import { verifyKeys } from "./keys.ts";
import { verifySignIn } from "./sign-in.ts";
import { verifyTenancy } from "./tenancy.ts";

/** The workspace id a single-workspace root's own keys are bound to unless the server names another. */
const DEFAULT_WORKSPACE_ID = "workspace-main";

export type VerifyRestoredRootInput = {
  rootDir: string;
  /** The restored host keyring file; absent, the root's own local keyring is used, as `local` and `self-hosted` do. */
  keyringFile?: string | undefined;
  /** The single workspace id the server is started with (`FLUXIQ_WORKSPACE_ID`), when not the default. */
  workspaceId?: string | undefined;
  stateDirName?: string;
};

/**
 * `fluxiq backup verify`: proves a restored data root serves as the one
 * backed up. People can sign in (`verifySignIn`), every host-sealed key opens
 * with the restored keyring inside its own workspace (`verifyKeys`), and every
 * workspace, membership, workspace root and environment belongs to a tenant
 * on record (`verifyTenancy`). Run it on a stopped root, before a server
 * starts on it. Reports counts and ids; `ok` is false, and `code` the first
 * failure's, when anything fails.
 */
export async function verifyRestoredRoot(input: VerifyRestoredRootInput): Promise<RestoreVerifyReport> {
  const rootDir = path.resolve(input.rootDir);
  const stateDir = path.join(rootDir, input.stateDirName ?? ".fluxiq");
  if (!existsSync(path.join(stateDir, "config.json")) || !existsSync(path.join(stateDir, "global.sqlite"))) {
    throw new BackupError("verify.root_invalid", `${rootDir} holds no FluxIQ data in storage layout v2 (no ${path.basename(stateDir)}/config.json and global.sqlite).`);
  }
  const failures: RestoreVerifyFailure[] = [];
  const platform = createPlatformStore({ repository: new SQLiteRepository({ rootDir: stateDir, kind: "platform.store", layoutVersion: 2 }) });
  const accounts = await verifySignIn(stateDir, platform, failures);
  const tenancy = await verifyTenancy(rootDir, stateDir, platform, failures);
  const protection = restoredHostProtection(stateDir, input.keyringFile);
  const keys: RestoreVerifyReport["keys"] = { checked: 0, opened: 0, ownerOnly: 0 };
  const singles = tenancy.workspaces.filter((workspace) => workspace.kind === "single").map((workspace) => workspace.workspaceId);
  const platformStoreIds = [...new Set([input.workspaceId ?? DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_ID, ...singles])];
  const owners = tenancy.accountIds.size > 0 ? tenancy.accountIds : undefined;
  await verifyKeys({ label: "platform", stateDir, storeIds: platformStoreIds, owners }, protection, failures, keys);
  for (const workspaceId of tenancy.workspaceRoots) {
    const workspaceStateDir = path.join(rootDir, "workspaces", workspaceId, path.basename(stateDir));
    await verifyKeys({ label: `workspace/${workspaceId}`, stateDir: workspaceStateDir, storeIds: [workspaceId], owners }, protection, failures, keys);
  }
  return { ok: failures.length === 0, code: failures[0]?.code ?? null, accounts, keys, tenancy: tenancy.report, failures };
}
