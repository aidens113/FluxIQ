import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { SQLiteEnvironmentStore } from "../../environments/storage/index.ts";
import type { PlatformMembershipRecord, PlatformStore, PlatformWorkspaceRecord } from "../../store/index.ts";
import type { RestoreVerifyFailure, RestoreVerifyReport } from "./types.ts";

/** The platform's tenancy as the restored records state it, for the key and export checks that follow. */
export type RestoredTenancy = {
  report: RestoreVerifyReport["tenancy"];
  workspaces: PlatformWorkspaceRecord[];
  accountIds: ReadonlySet<string>;
  /** The workspace roots present under `workspaces/`, by workspace id. */
  workspaceRoots: string[];
};

/**
 * Whether every restored record belongs to a tenant that exists: each
 * personal workspace's owner is an account, each organisation has an active
 * member with an account, each membership names an account and a workspace,
 * each workspace root under `workspaces/` is a workspace on record, and each
 * dedicated environment names an existing workspace and an account that owns
 * it or belongs to it.
 */
export async function verifyTenancy(rootDir: string, stateDir: string, platform: PlatformStore, failures: RestoreVerifyFailure[]): Promise<RestoredTenancy> {
  const accounts = await platform.listAccounts();
  const accountIds = new Set(accounts.map((account) => account.userId));
  const workspaces = await platform.listWorkspaces();
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.workspaceId));
  const memberships = new Map<string, PlatformMembershipRecord[]>();
  let membershipCount = 0;
  for (const workspace of workspaces) {
    const members = await platform.listMembershipsOfWorkspace(workspace.workspaceId);
    memberships.set(workspace.workspaceId, members);
    membershipCount += members.length;
    for (const member of members) {
      if (!accountIds.has(member.userId)) failures.push({ code: "verify.membership_dangling", subject: `${workspace.workspaceId}/${member.userId}` });
    }
    if (!hasOwner(workspace, members, accountIds)) failures.push({ code: "verify.workspace_owner_missing", subject: workspace.workspaceId });
  }
  const workspaceRoots = await listWorkspaceRoots(rootDir);
  for (const id of workspaceRoots) {
    if (!workspaceIds.has(id)) failures.push({ code: "verify.workspace_root_orphaned", subject: id });
  }
  const environments = await verifyEnvironments(stateDir, { accountIds, memberships, workspaces }, failures);
  return {
    report: { workspaces: workspaces.length, memberships: membershipCount, workspaceRoots: workspaceRoots.length, environments },
    workspaces,
    accountIds,
    workspaceRoots
  };
}

function hasOwner(workspace: PlatformWorkspaceRecord, members: readonly PlatformMembershipRecord[], accountIds: ReadonlySet<string>): boolean {
  if (workspace.kind === "personal") return workspace.ownerUserId !== null && accountIds.has(workspace.ownerUserId);
  if (workspace.kind === "organisation") return members.some((member) => member.status === "active" && accountIds.has(member.userId));
  return true;
}

async function listWorkspaceRoots(rootDir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(path.join(rootDir, "workspaces"), { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

type Tenants = {
  accountIds: ReadonlySet<string>;
  memberships: ReadonlyMap<string, readonly PlatformMembershipRecord[]>;
  workspaces: readonly PlatformWorkspaceRecord[];
};

async function verifyEnvironments(stateDir: string, tenants: Tenants, failures: RestoreVerifyFailure[]): Promise<number> {
  const rootDir = path.join(stateDir, "platform", "environments");
  if (!existsSync(path.join(rootDir, "global.sqlite"))) return 0;
  const store = new SQLiteEnvironmentStore({ rootDir });
  try {
    const records = await store.listAll();
    for (const record of records) {
      const workspace = tenants.workspaces.find((candidate) => candidate.workspaceId === record.workspaceId);
      const belongs = workspace !== undefined
        && tenants.accountIds.has(record.accountId)
        && (workspace.ownerUserId === record.accountId || (tenants.memberships.get(record.workspaceId) ?? []).some((member) => member.userId === record.accountId));
      if (!belongs) failures.push({ code: "verify.environment_tenant_mismatch", subject: record.environmentId });
    }
    return records.length;
  } finally {
    await store.close();
  }
}
