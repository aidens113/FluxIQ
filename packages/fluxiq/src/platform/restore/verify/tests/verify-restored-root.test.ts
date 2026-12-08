// @fluxiq-test-group real-sql
import { mkdtemp, readFile, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SQLiteRepository } from "../../../../framework/persistence/repository/sqlite-repository.ts";
import { SecretKeyDataKeys } from "../../../../programs/secret-keys/runtime/access/index.ts";
import { SecretValueSealer } from "../../../../programs/secret-keys/runtime/value-sealer.ts";
import type { SecretKeyRecord } from "../../../../programs/secret-keys/index.ts";
import { createBackupKeyFile, createBackup } from "../../../backup/index.ts";
import { restoredHostProtection } from "../restored-host-protection.ts";
import { restoreBackup } from "../../index.ts";
import { BUILT_TENANT_ID, PRIMARY_KEY_VALUE, TENANT_KEY_VALUE, buildRoot, signInOn, writeHostKeyring } from "../../tests/built-root.ts";
import { verifyRestoredRoot } from "../verify-restored-root.ts";

// The whole drill offline: a root built through Core's own stores is backed
// up, restored into an empty folder and proven: its person signs in, each
// key sealed before the backup decrypts with the restored keyring inside its
// own workspace, and every record belongs to its tenant.

let scratch: string;
let source: string;
let keyring: string;
let keyFile: string;
let accountId: string;
let archive: string;
let restored: string;
let restoredKeyring: string;

// One root is built and backed up for the file; each test restores it afresh.
beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "fluxiq-verify-restore-"));
  source = path.join(scratch, "source");
  keyring = path.join(scratch, "keyring.json");
  keyFile = path.join(scratch, "backup.key");
  archive = path.join(scratch, "root.fxbk");
  await writeHostKeyring(keyring);
  vi.stubEnv("FLUXIQ_PROFILE", "local");
  vi.stubEnv("FLUXIQ_HOST_MODULE", "");
  vi.stubEnv("FLUXIQ_SECRET_KEYS_KEYRING_FILE", keyring);
  ({ accountId } = await buildRoot(source));
  await createBackupKeyFile(keyFile);
  await createBackup({ rootDir: source, out: archive, backupKeyFile: keyFile, keyringFile: keyring, live: false });
  await rm(source, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.stubEnv("FLUXIQ_PROFILE", "local");
  vi.stubEnv("FLUXIQ_HOST_MODULE", "");
  vi.stubEnv("FLUXIQ_SECRET_KEYS_KEYRING_FILE", keyring);
  const run = await mkdtemp(path.join(scratch, "run-"));
  restored = path.join(run, "restored");
  restoredKeyring = path.join(run, "restored-secrets", "keyring.json");
  await restoreBackup({ archive, backupKeyFile: keyFile, rootDir: restored, keyringOut: restoredKeyring });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function openedValue(stateDir: string, storeId: string): Promise<string> {
  const rows = await new SQLiteRepository({ rootDir: stateDir, kind: "secret.keys", layoutVersion: 2 }).list({});
  const record = rows.find((row) => row.data.recordType === "secret-key")!.data as unknown as SecretKeyRecord;
  const sealer = new SecretValueSealer();
  const key = await new SecretKeyDataKeys({ hostProtection: restoredHostProtection(stateDir, restoredKeyring), storeId, sealer }).open(record, record.createdBy!);
  try {
    return sealer.openRecordWithKey(record, key)!.value;
  } finally {
    key.fill(0);
  }
}

describe("a restored root", () => {
  it("is proven: its person signs in, its keys open in their own workspaces, its records belong to their tenants", async () => {
    const report = await verifyRestoredRoot({ rootDir: restored, keyringFile: restoredKeyring });
    expect(report).toEqual({
      ok: true,
      code: null,
      accounts: { identityUsers: 1, signInReady: 1, platformAccounts: 1, awaitingFirstSignIn: 0 },
      keys: { checked: 2, opened: 2, ownerOnly: 0 },
      tenancy: { workspaces: 1, memberships: 1, workspaceRoots: 1, environments: 0 },
      failures: []
    });
    expect(JSON.stringify(report)).not.toContain(PRIMARY_KEY_VALUE);
    vi.stubEnv("FLUXIQ_SECRET_KEYS_KEYRING_FILE", restoredKeyring);
    expect(await signInOn(restored)).toBe(accountId);
  });

  it("decrypts each key sealed before the backup with the restored keyring", async () => {
    expect(await openedValue(path.join(restored, ".fluxiq"), "workspace-main")).toBe(PRIMARY_KEY_VALUE);
    expect(await openedValue(path.join(restored, "workspaces", BUILT_TENANT_ID, ".fluxiq"), BUILT_TENANT_ID)).toBe(TENANT_KEY_VALUE);
    expect((await readFile(archive)).includes(Buffer.from(PRIMARY_KEY_VALUE))).toBe(false);
  });

  it("fails with a machine code when the keyring is not the one backed up", async () => {
    const other = path.join(scratch, "other-keyring.json");
    await writeHostKeyring(other);
    const report = await verifyRestoredRoot({ rootDir: restored, keyringFile: other });
    expect(report.ok).toBe(false);
    expect(report.code).toBe("verify.key_unopenable");
    expect(report.keys).toEqual({ checked: 2, opened: 0, ownerOnly: 0 });
    expect(report.failures.map((failure) => failure.code)).toEqual(["verify.key_unopenable", "verify.key_unopenable"]);
  });

  it("refuses a workspace's data under another workspace: its root is orphaned and its key does not open there", async () => {
    await rename(path.join(restored, "workspaces", BUILT_TENANT_ID), path.join(restored, "workspaces", "ws-b"));
    const report = await verifyRestoredRoot({ rootDir: restored, keyringFile: restoredKeyring });
    expect(report.ok).toBe(false);
    expect(report.failures.map((failure) => failure.code).sort()).toEqual(["verify.key_unopenable", "verify.workspace_root_orphaned"]);
    expect(report.failures.find((failure) => failure.code === "verify.workspace_root_orphaned")?.subject).toBe("ws-b");
  });

  it("refuses a root that is not FluxIQ data", async () => {
    await expect(verifyRestoredRoot({ rootDir: path.join(scratch, "nothing") })).rejects.toMatchObject({ code: "verify.root_invalid" });
  });
});
