import { existsSync } from "node:fs";
import { open, rm, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { SQLiteRepository } from "../../framework/persistence/repository/sqlite-repository.ts";
import { readStoredState } from "../../programs/identity-access/runtime/stored-state.ts";
import { BackupError } from "../backup/index.ts";
import { createPlatformStore, type PlatformAccountRecord, type PlatformMembershipRecord, type PlatformStore, type PlatformWorkspaceRecord } from "../store/index.ts";
import { accountKeyNames } from "./account-key-names.ts";
import type { AccountExportFlowSource, AccountExportInput, AccountExportResult } from "./types.ts";

/** The predefined policy that makes a member the owner of an organisation or single workspace. */
const OWNER_POLICY = "FluxIQOwnerFullAccess";

type Output = { write(text: string): Promise<void> };
type OwnedWorkspace = { record: PlatformWorkspaceRecord | null; workspaceId: string; rootDir: string };

/**
 * `fluxiq export account`: one person's own data as one JSON file: their
 * account and sign-in profile, their memberships, and for each workspace
 * they own (their personal workspace, any where they hold the owner policy,
 * or a single-person root with no platform records) its provider keys by
 * name, its projects with their Flows, and every run's datasets in full. No
 * key value, sealed or not, no credential and no session is ever read into
 * it. The file is written owner-only and removed if the export fails.
 */
export async function exportAccount(input: AccountExportInput): Promise<AccountExportResult> {
  const rootDir = path.resolve(input.rootDir);
  const stateDir = path.join(rootDir, input.stateDirName ?? ".fluxiq");
  if (!existsSync(path.join(stateDir, "global.sqlite"))) throw new BackupError("export.root_invalid", `${rootDir} holds no FluxIQ data.`);
  const platform = createPlatformStore({ repository: new SQLiteRepository({ rootDir: stateDir, kind: "platform.store", layoutVersion: 2 }) });
  const account = await platform.getAccount(input.accountId);
  const state = await readStoredState(new SQLiteRepository({ rootDir: stateDir, kind: "identity.users", layoutVersion: 2 }));
  const person = state.users.find((user) => user.id === input.accountId) ?? null;
  if (account === null && person === null) throw new BackupError("export.account_missing", `There is no account ${input.accountId} in ${rootDir}.`);
  const memberships = await platform.listMembershipsOfUser(input.accountId);
  const owned = await ownedWorkspaces(platform, rootDir, input.accountId, memberships);
  const out = path.resolve(input.out);
  let handle: FileHandle;
  try {
    handle = await open(out, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new BackupError("export.out_exists", `A file already exists at ${out}; an export never replaces another file.`);
    throw error;
  }
  const output: Output = { write: async (text) => void (await handle.writeFile(text)) };
  const result: AccountExportResult = { out, accountId: input.accountId, workspaces: owned.length, projects: 0, flows: 0, datasets: 0, runs: 0, keys: 0 };
  try {
    const head = {
      kind: "fluxiq.account-export",
      schema: 1,
      exportedAt: (input.now ?? (() => new Date()))().toISOString(),
      account: account === null ? null : accountProfile(account),
      person: person === null ? null : { id: person.id, username: person.username, displayName: person.displayName, roleId: person.roleId, enabled: person.enabled, totpEnabled: person.totpEnabled },
      memberships: memberships.map((member) => ({ workspaceId: member.workspaceId, policies: member.policies, groups: member.groups, status: member.status, createdAtMs: member.createdAtMs, updatedAtMs: member.updatedAtMs }))
    };
    await output.write(`${JSON.stringify(head).slice(0, -1)},"workspaces":[`);
    for (const [index, workspace] of owned.entries()) {
      await output.write(index === 0 ? "\n" : ",\n");
      await writeWorkspace(output, workspace, input, stateDir, result);
    }
    await output.write("\n]}\n");
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(out, { force: true });
    throw error;
  }
  await handle.close();
  return result;
}

function accountProfile(account: PlatformAccountRecord) {
  return {
    userId: account.userId,
    email: account.email,
    emailVerifiedAtMs: account.emailVerifiedAtMs,
    displayName: account.displayName,
    externalId: account.externalId,
    identities: account.identities.map((identity) => ({ provider: identity.provider, subject: identity.subject })),
    status: account.status,
    createdVia: account.createdVia,
    termsVersion: account.termsVersion,
    createdAtMs: account.createdAtMs,
    updatedAtMs: account.updatedAtMs,
    lastSignInAtMs: account.lastSignInAtMs
  };
}

async function ownedWorkspaces(platform: PlatformStore, rootDir: string, accountId: string, memberships: readonly PlatformMembershipRecord[]): Promise<OwnedWorkspace[]> {
  const workspaces = await platform.listWorkspaces();
  if (workspaces.length === 0) return [{ record: null, workspaceId: "workspace-main", rootDir }];
  const ownerOf = new Set(memberships.filter((member) => member.status === "active" && member.policies.includes(OWNER_POLICY)).map((member) => member.workspaceId));
  return workspaces
    .filter((workspace) => workspace.ownerUserId === accountId || ownerOf.has(workspace.workspaceId))
    .map((workspace) => ({ record: workspace, workspaceId: workspace.workspaceId, rootDir: workspace.kind === "single" ? rootDir : path.join(rootDir, "workspaces", workspace.workspaceId) }));
}

async function writeWorkspace(output: Output, workspace: OwnedWorkspace, input: AccountExportInput, platformStateDir: string, result: AccountExportResult): Promise<void> {
  const stateDir = workspace.rootDir === path.resolve(input.rootDir) ? platformStateDir : path.join(workspace.rootDir, path.basename(platformStateDir));
  const keys = await accountKeyNames(stateDir, input.accountId);
  result.keys += keys.length;
  await output.write(`${JSON.stringify({ workspaceId: workspace.workspaceId, workspace: workspace.record, keys }).slice(0, -1)},"projects":[`);
  if (existsSync(stateDir)) {
    const opened = await input.openWorkspace({ workspaceId: workspace.workspaceId, rootDir: workspace.rootDir });
    try {
      await writeProjects(output, opened.flows, input.accountId, result);
    } finally {
      await opened.close();
    }
  }
  await output.write("]}");
}

async function writeProjects(output: Output, flows: AccountExportFlowSource, accountId: string, result: AccountExportResult): Promise<void> {
  const { projects } = await flows.listProjects();
  for (const [index, project] of projects.entries()) {
    result.projects += 1;
    const entries = await flows.listFlows(project.id);
    result.flows += entries.length;
    const flowList = entries.map((entry) => ({ source: entry.source, readOnly: entry.readOnly, flow: entry.flow }));
    await output.write(`${index === 0 ? "" : ","}${JSON.stringify({ project, flows: flowList }).slice(0, -1)},"datasets":[`);
    await writeDatasets(output, flows, project.id, accountId, result);
    await output.write("]}");
  }
}

async function writeDatasets(output: Output, flows: AccountExportFlowSource, projectId: string, accountId: string, result: AccountExportResult): Promise<void> {
  let first = true;
  let cursor: string | null = null;
  do {
    const page = await flows.runDatasets.listProjectDatasets({ projectId, cursor });
    for (const dataset of page.datasets) {
      result.datasets += 1;
      await output.write(`${first ? "" : ","}${JSON.stringify({ dataset }).slice(0, -1)},"runs":[`);
      first = false;
      await writeRuns(output, flows, { projectId, flowId: dataset.flowId, datasetId: dataset.datasetId }, accountId, result);
      await output.write("]}");
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
}

async function writeRuns(output: Output, flows: AccountExportFlowSource, table: { projectId: string; flowId: string; datasetId: string }, accountId: string, result: AccountExportResult): Promise<void> {
  let first = true;
  let cursor: string | null = null;
  do {
    const page = await flows.runDatasets.listDatasetRuns({ ...table, cursor });
    for (const run of page.runs) {
      const rows = await flows.runDatasets.streamRunDataset({ projectId: table.projectId, runId: run.runId, datasetId: table.datasetId, format: "json", actorId: accountId });
      if (rows === null) continue;
      result.runs += 1;
      await output.write(`${first ? "" : ","}${JSON.stringify({ run }).slice(0, -1)},"rows":`);
      first = false;
      for await (const chunk of rows) await output.write(chunk);
      await output.write("}");
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
}
