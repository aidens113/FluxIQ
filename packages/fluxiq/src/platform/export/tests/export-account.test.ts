// @fluxiq-test-group real-sql
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FluxIQ } from "../../../framework/index.ts";
import { BUILT_SIGN_IN, BUILT_TENANT_ID, PRIMARY_KEY_VALUE, TENANT_KEY_VALUE, buildRoot, writeHostKeyring } from "../../restore/tests/built-root.ts";
import { exportAccount } from "../export-account.ts";
import type { AccountExportWorkspace } from "../types.ts";

// One account's export from a root built through Core's own stores: its
// profile, its workspace's projects and Flows, and its keys by name only.

let scratch: string;
let root: string;

beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "fluxiq-export-account-"));
  root = path.join(scratch, "data");
  const keyring = path.join(scratch, "keyring.json");
  await writeHostKeyring(keyring);
  vi.stubEnv("FLUXIQ_PROFILE", "local");
  vi.stubEnv("FLUXIQ_SECRET_KEYS_KEYRING_FILE", keyring);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

function open(rootDir: string): FluxIQ {
  return FluxIQ.create({ rootDir, loadEnv: false, envFiles: [], modelProvidersEnabled: false });
}

async function openWorkspace(workspace: { rootDir: string }): Promise<AccountExportWorkspace> {
  const fluxiq = open(workspace.rootDir);
  return { flows: fluxiq.programs.automationStudio, close: () => fluxiq.close() };
}

/** Everything a key, a credential or a session could leave behind in an export. */
const NEVER = [PRIMARY_KEY_VALUE, TENANT_KEY_VALUE, "\"sealed\"", "hostProtection", "ciphertext", "passwordHash", "sessionDigest", "\"credential\""];

describe("exportAccount", () => {
  it("writes the account's profile, owned workspace, projects and key names, and no secret", async () => {
    const { accountId } = await buildRoot(root);
    const tenant = open(path.join(root, "workspaces", BUILT_TENANT_ID));
    try {
      await tenant.programs.automationStudio.createProject({ name: "Weekly report" });
    } finally {
      await tenant.close();
    }
    const out = path.join(scratch, "export.json");
    const result = await exportAccount({ rootDir: root, accountId, out, openWorkspace, now: () => new Date("2026-12-07T10:00:00.000Z") });
    expect(result).toMatchObject({ out, accountId, workspaces: 1, keys: 1 });
    expect(result.projects).toBeGreaterThanOrEqual(1);
    const text = await readFile(out, "utf8");
    const exported = JSON.parse(text) as { kind: string; account: { email: string }; person: { username: string }; memberships: unknown[]; workspaces: Array<{ workspaceId: string; keys: Array<{ name: string }>; projects: Array<{ project: { name: string }; flows: unknown[]; datasets: unknown[] }> }> };
    expect(exported.kind).toBe("fluxiq.account-export");
    expect(exported.account.email).toBe("owner@example.com");
    expect(exported.person.username).toBe("admin");
    expect(exported.memberships).toHaveLength(1);
    expect(exported.workspaces.map((workspace) => workspace.workspaceId)).toEqual([BUILT_TENANT_ID]);
    expect(exported.workspaces[0]!.keys.map((key) => key.name)).toEqual(["Workspace model"]);
    expect(exported.workspaces[0]!.projects.map((entry) => entry.project.name)).toContain("Weekly report");
    for (const secret of NEVER) expect(text).not.toContain(secret);
  });

  it("treats a single-person root with no platform records as the person's own workspace", async () => {
    const fluxiq = open(root);
    let accountId: string;
    try {
      await fluxiq.setup({ createGitkeep: false, createGuides: false });
      accountId = (await fluxiq.programs.identityAccess.authenticate(BUILT_SIGN_IN)).user.id;
      await fluxiq.programs.secretKeys.createKey({ name: "Primary model", kind: "llm", provider: "Anthropic", value: PRIMARY_KEY_VALUE, createdBy: accountId });
    } finally {
      await fluxiq.close();
    }
    const out = path.join(scratch, "single.json");
    const result = await exportAccount({ rootDir: root, accountId, out, openWorkspace });
    expect(result).toMatchObject({ workspaces: 1, keys: 1 });
    const text = await readFile(out, "utf8");
    expect((JSON.parse(text) as { account: unknown; workspaces: Array<{ workspaceId: string }> })).toMatchObject({ account: null, workspaces: [{ workspaceId: "workspace-main" }] });
    expect(text).not.toContain(PRIMARY_KEY_VALUE);
  });

  it("refuses an unknown account and never writes over an existing file", async () => {
    const { accountId } = await buildRoot(root);
    await expect(exportAccount({ rootDir: root, accountId: "nobody", out: path.join(scratch, "x.json"), openWorkspace })).rejects.toMatchObject({ code: "export.account_missing" });
    const taken = path.join(scratch, "taken.json");
    await writeFile(taken, "mine");
    await expect(exportAccount({ rootDir: root, accountId, out: taken, openWorkspace })).rejects.toMatchObject({ code: "export.out_exists" });
    expect(await readFile(taken, "utf8")).toBe("mine");
  });
});
