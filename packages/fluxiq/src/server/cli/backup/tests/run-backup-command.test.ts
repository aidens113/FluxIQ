// @fluxiq-test-group real-sql
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILT_TENANT_ID, PRIMARY_KEY_VALUE, TENANT_KEY_VALUE, buildRoot, writeHostKeyring } from "../../../../platform/restore/tests/built-root.ts";
import { currentProcessIdentity, fluxIQDataRootOwnerFile, processStartTime, type FluxIQDataRootOwner } from "../../../data-root-owner/index.ts";
import { runBackupCommand } from "../run-backup-command.ts";
import { runExportCommand } from "../run-export-command.ts";

// `fluxiq backup` and `fluxiq export` end to end on a root built through
// Core's own stores: a key, a backup, a restore into an empty root and its
// proof, all as JSON with machine codes; and nothing while a server holds the root.

let scratch: string;
let root: string;
let keyring: string;
let server: ChildProcess | null = null;

beforeEach(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "fluxiq-backup-command-"));
  root = path.join(scratch, "data");
  keyring = path.join(scratch, "keyring.json");
  await writeHostKeyring(keyring);
  vi.stubEnv("FLUXIQ_PROFILE", "local");
  vi.stubEnv("FLUXIQ_HOST_MODULE", "");
  vi.stubEnv("FLUXIQ_SECRET_KEYS_KEYRING_FILE", keyring);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise<void>((resolve) => server!.once("exit", () => resolve()));
    server.kill("SIGKILL");
    await exited;
  }
  server = null;
  await rm(scratch, { recursive: true, force: true });
});

function io(env: Record<string, string | undefined> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, json: () => JSON.parse(out.join("")) as Record<string, unknown>, io: { stdout: (text: string) => void out.push(text), stderr: (text: string) => void err.push(text), env } };
}

/** A live process recorded as the web panel serving the root, as the panel records itself. */
async function liveServerHoldsRoot(): Promise<void> {
  server = spawn(process.execPath, ["-e", "setInterval(() => {}, 60_000)"], { stdio: "ignore" });
  await new Promise<void>((resolve, reject) => {
    server!.once("spawn", () => resolve());
    server!.once("error", reject);
  });
  const self = await currentProcessIdentity();
  const startedAt = await processStartTime(server.pid!);
  if (startedAt.kind !== "read") throw new Error(startedAt.reason);
  const owner: FluxIQDataRootOwner = {
    kind: "fluxiq.data-root-owner", version: 1, token: "panel-token", role: "the web panel", claimedAt: new Date().toISOString(),
    pid: server.pid!, startedAt: startedAt.value, platform: self.platform, machine: self.machine, hostname: self.hostname
  };
  await writeFile(fluxIQDataRootOwnerFile(root), JSON.stringify(owner), "utf8");
}

describe("fluxiq backup", () => {
  it("makes a key, backs up, restores into an empty root and proves it, printing counts and never a secret", async () => {
    await buildRoot(root);
    const env = { FLUXIQ_SECRET_KEYS_KEYRING_FILE: keyring };
    const keyFile = path.join(scratch, "backup.key");
    expect(await runBackupCommand(["key", "--out", keyFile], io(env).io)).toBe(0);

    const archive = path.join(scratch, "root.fxbk");
    const created = io(env);
    expect(await runBackupCommand(["create", "--root", root, "--key", keyFile, "--out", archive], created.io), created.err.join("")).toBe(0);
    expect(created.json()).toMatchObject({ ok: true, archive, consistency: "stopped", keyring: true });
    // The command gave the root up again, so a server can start.
    expect(existsSync(fluxIQDataRootOwnerFile(root))).toBe(false);
    expect(JSON.parse(await readFile(path.join(root, ".fluxiq", "platform", "backup", "status.json"), "utf8"))).toMatchObject({ schema: 1, lastFailure: null });

    const restored = path.join(scratch, "restored");
    const restoredKeyring = path.join(scratch, "restored-keyring.json");
    const restoring = io(env);
    expect(await runBackupCommand(["restore", "--archive", archive, "--key", keyFile, "--root", restored, "--keyring-out", restoredKeyring], restoring.io), restoring.err.join("")).toBe(0);
    expect(restoring.json()).toMatchObject({ ok: true, rootDir: restored, keyringOut: restoredKeyring });

    const verified = io({ FLUXIQ_ROOT: restored });
    expect(await runBackupCommand(["verify", "--keyring", restoredKeyring], verified.io), verified.err.join("")).toBe(0);
    expect(verified.json()).toMatchObject({ ok: true, code: null, keys: { checked: 2, opened: 2 }, tenancy: { workspaces: 1, workspaceRoots: 1 } });

    const wrongKeyring = path.join(scratch, "other-keyring.json");
    await writeHostKeyring(wrongKeyring);
    const refused = io({ FLUXIQ_ROOT: restored });
    expect(await runBackupCommand(["verify", "--keyring", wrongKeyring], refused.io)).toBe(1);
    expect(refused.json()).toMatchObject({ ok: false, code: "verify.key_unopenable" });

    const everything = [created, restoring, verified, refused].map((run) => run.out.join("") + run.err.join("")).join("");
    const backupKey = (JSON.parse(await readFile(keyFile, "utf8")) as { key: string }).key;
    for (const secret of [PRIMARY_KEY_VALUE, TENANT_KEY_VALUE, backupKey]) expect(everything).not.toContain(secret);
  });

  it("refuses with a machine code: a root with no data, an occupied restore root, a wrong key", async () => {
    const keyFile = path.join(scratch, "backup.key");
    expect(await runBackupCommand(["key", "--out", keyFile], io().io)).toBe(0);
    const again = io();
    expect(await runBackupCommand(["key", "--out", keyFile], again.io)).toBe(1);
    expect(again.json()).toEqual({ ok: false, code: "backup.key_exists" });

    const missing = io();
    expect(await runBackupCommand(["create", "--root", root, "--key", keyFile, "--out", path.join(scratch, "a.fxbk")], missing.io)).toBe(1);
    expect(missing.json()).toEqual({ ok: false, code: "backup.root_missing" });
    expect(existsSync(root)).toBe(false);

    await buildRoot(root);
    const archive = path.join(scratch, "root.fxbk");
    expect(await runBackupCommand(["create", "--root", root, "--key", keyFile, "--out", archive], io({ FLUXIQ_SECRET_KEYS_KEYRING_FILE: keyring }).io)).toBe(0);
    const occupied = io();
    expect(await runBackupCommand(["restore", "--archive", archive, "--key", keyFile, "--root", root, "--keyring-out", path.join(scratch, "k.json")], occupied.io)).toBe(1);
    expect(occupied.json()).toEqual({ ok: false, code: "restore.root_not_empty" });
    const otherKey = path.join(scratch, "other.key");
    expect(await runBackupCommand(["key", "--out", otherKey], io().io)).toBe(0);
    const wrong = io();
    expect(await runBackupCommand(["restore", "--archive", archive, "--key", otherKey, "--root", path.join(scratch, "r"), "--keyring-out", path.join(scratch, "k.json")], wrong.io)).toBe(1);
    expect(wrong.json()).toEqual({ ok: false, code: "backup.wrong_key" });
  });

  it("is refused while a server holds the root, unless --live, and leaves the server's claim as it was", async () => {
    await buildRoot(root);
    await liveServerHoldsRoot();
    const keyFile = path.join(scratch, "backup.key");
    expect(await runBackupCommand(["key", "--out", keyFile], io().io)).toBe(0);
    const held = io();
    expect(await runBackupCommand(["create", "--root", root, "--key", keyFile, "--out", path.join(scratch, "a.fxbk")], held.io)).toBe(1);
    expect(held.json()).toEqual({ ok: false, code: "backup.root_in_use" });
    expect(held.err.join("")).toContain("runs only while no server serves them");
    expect(existsSync(path.join(scratch, "a.fxbk"))).toBe(false);

    const live = io({ FLUXIQ_SECRET_KEYS_KEYRING_FILE: keyring });
    expect(await runBackupCommand(["create", "--root", root, "--key", keyFile, "--out", path.join(scratch, "live.fxbk"), "--live"], live.io), live.err.join("")).toBe(0);
    expect(live.json()).toMatchObject({ ok: true, consistency: "live" });
    expect(JSON.parse(await readFile(fluxIQDataRootOwnerFile(root), "utf8"))).toMatchObject({ token: "panel-token" });

    const exporting = io();
    expect(await runExportCommand(["account", "--root", root, "--account", "x", "--out", path.join(scratch, "e.json")], exporting.io)).toBe(1);
    expect(exporting.json()).toEqual({ ok: false, code: "backup.root_in_use" });
  });
});

describe("fluxiq export account", () => {
  it("writes the account's export through the host's own instances and prints a summary", async () => {
    const { accountId } = await buildRoot(root);
    const out = path.join(scratch, "export.json");
    const run = io();
    expect(await runExportCommand(["account", "--root", root, "--account", accountId, "--out", out], run.io), run.err.join("")).toBe(0);
    expect(run.json()).toMatchObject({ ok: true, out, accountId, workspaces: 1, keys: 1 });
    const text = await readFile(out, "utf8");
    expect((JSON.parse(text) as { workspaces: Array<{ workspaceId: string }> }).workspaces.map((workspace) => workspace.workspaceId)).toEqual([BUILT_TENANT_ID]);
    expect(text).not.toContain(TENANT_KEY_VALUE);
    expect(existsSync(fluxIQDataRootOwnerFile(root))).toBe(false);
  });
});
