// @fluxiq-test-group real-sql
import { randomBytes } from "node:crypto";
import { readFile, readdir, mkdtemp, rm, writeFile, mkdir, copyFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { AesGcmSecretKeyHostProtection, type SecretKeyHostProtection, type SecretKeyProtectedDataKey } from "../../../custody/index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import { PROFILE_ARCHIVE_HEADER_BYTES, PROFILE_CHUNK_BYTES, SQLiteProfilePointerStore, createComputeProfiles, type EncryptedComputeProfiles } from "../index.ts";

const SEALED = PROFILE_CHUNK_BYTES + 16;
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!();
});

type Setup = { dataRoot: string; profiles: EncryptedComputeProfiles; sealed: SecretKeyProtectedDataKey[]; ring: Buffer };

async function setup(options: { dataRoot?: string; ring?: Buffer } = {}): Promise<Setup> {
  const dataRoot = options.dataRoot ?? await mkdtemp(path.join(os.tmpdir(), "fluxiq-profiles-"));
  if (!options.dataRoot) cleanups.unshift(() => rm(dataRoot, { recursive: true, force: true }));
  const ring = options.ring ?? randomBytes(32);
  const base = new AesGcmSecretKeyHostProtection(() => ({ keyId: "ring-1", key: ring }));
  const sealed: SecretKeyProtectedDataKey[] = [];
  const hostProtection: SecretKeyHostProtection = {
    async seal(input) {
      const result = await base.seal(input);
      sealed.push(result);
      return result;
    },
    open: (input) => base.open(input)
  };
  const profiles = createComputeProfiles({ dataRoot, storeId: "compute-store-test", hostProtection });
  cleanups.push(() => profiles.close());
  return { dataRoot, profiles, sealed, ring };
}

function archiveDir(dataRoot: string, workspaceId: string, environmentId: string): string {
  return path.join(dataRoot, "platform", "compute", "profiles", workspaceId, environmentId);
}

async function archiveFile(dataRoot: string, workspaceId: string, environmentId: string): Promise<string> {
  const names = await readdir(archiveDir(dataRoot, workspaceId, environmentId));
  expect(names).toHaveLength(1);
  return path.join(archiveDir(dataRoot, workspaceId, environmentId), names[0]!);
}

function save(profiles: EncryptedComputeProfiles, input: { workspaceId?: string; environmentId?: string; plain: Buffer | Readable; epoch?: number; baseGeneration?: number; maxBytes?: number }) {
  const source = Buffer.isBuffer(input.plain) ? Readable.from([input.plain]) : input.plain;
  return profiles.save({
    workspaceId: input.workspaceId ?? "ws-a",
    environmentId: input.environmentId ?? "env-a",
    epoch: input.epoch ?? 1,
    baseGeneration: input.baseGeneration ?? 0,
    source,
    maxBytes: input.maxBytes ?? 64 * 1024 * 1024
  });
}

async function restore(profiles: EncryptedComputeProfiles, workspaceId = "ws-a", environmentId = "env-a", signal = new AbortController().signal): Promise<Buffer | undefined> {
  const restored = await profiles.restore({ workspaceId, environmentId, signal });
  if (restored === undefined) return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of restored.source) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

/** Rewrites the archive's chunk list (after its header) through `change`. */
async function rewriteChunks(file: string, change: (chunks: Buffer[]) => Buffer[]): Promise<void> {
  const bytes = await readFile(file);
  const chunks: Buffer[] = [];
  for (let at = PROFILE_ARCHIVE_HEADER_BYTES; at < bytes.byteLength; at += SEALED) chunks.push(Buffer.from(bytes.subarray(at, at + SEALED)));
  await writeFile(file, Buffer.concat([bytes.subarray(0, PROFILE_ARCHIVE_HEADER_BYTES), ...change(chunks)]));
}

describe("saved environment profiles (B8)", () => {
  it("saves, restores and replaces a profile, keeping one archive per environment", async () => {
    const { dataRoot, profiles } = await setup();
    expect(await profiles.current("env-a")).toBeNull();
    expect(await restore(profiles)).toBeUndefined();
    const first = randomBytes(2 * PROFILE_CHUNK_BYTES + 77);
    const pointer = await save(profiles, { plain: first, epoch: 3 });
    expect(pointer).toMatchObject({ generation: 1, epoch: 3 });
    expect(await restore(profiles)).toEqual(first);
    const second = randomBytes(1000);
    expect(await save(profiles, { plain: second, epoch: 3, baseGeneration: 1 })).toMatchObject({ generation: 2, epoch: 3 });
    expect(await restore(profiles)).toEqual(second);
    const file = await archiveFile(dataRoot, "ws-a", "env-a");
    expect(path.basename(file)).toMatch(/^2-[0-9a-f]{16}\.fxpa$/u);
    expect((await profiles.current("env-a"))?.bytes).toBe((await readFile(file)).byteLength);
  });

  it("saves and restores an empty profile", async () => {
    const { profiles } = await setup();
    await save(profiles, { plain: Buffer.alloc(0) });
    expect(await restore(profiles)).toEqual(Buffer.alloc(0));
  });

  it("counts archive bytes per workspace", async () => {
    const { dataRoot, profiles } = await setup();
    await save(profiles, { environmentId: "env-a", plain: randomBytes(5000) });
    await save(profiles, { environmentId: "env-b", plain: randomBytes(9000) });
    await save(profiles, { workspaceId: "ws-b", environmentId: "env-c", plain: randomBytes(3000) });
    const sizes = await Promise.all(["env-a", "env-b"].map(async (env) => (await readFile(await archiveFile(dataRoot, "ws-a", env))).byteLength));
    expect(await profiles.workspaceBytes("ws-a")).toBe(sizes[0]! + sizes[1]!);
    expect(await profiles.workspaceBytes("ws-b")).toBe((await readFile(await archiveFile(dataRoot, "ws-b", "env-c"))).byteLength);
  });

  it.each([
    ["a changed chunk byte", (chunks: Buffer[]) => chunks.map((chunk, index) => (index === 1 ? Buffer.concat([chunk.subarray(0, 9), Buffer.from([chunk[9]! ^ 1]), chunk.subarray(10)]) : chunk))],
    ["a changed tag", (chunks: Buffer[]) => chunks.map((chunk, index) => (index === 0 ? Buffer.concat([chunk.subarray(0, -1), Buffer.from([chunk[chunk.byteLength - 1]! ^ 1])]) : chunk))],
    ["the final chunk cut off", (chunks: Buffer[]) => chunks.slice(0, -1)],
    ["a cut inside the final chunk", (chunks: Buffer[]) => [...chunks.slice(0, -1), chunks[chunks.length - 1]!.subarray(0, 40)]],
    ["two chunks swapped", (chunks: Buffer[]) => [chunks[1]!, chunks[0]!, ...chunks.slice(2)]],
    ["a chunk repeated", (chunks: Buffer[]) => [chunks[0]!, chunks[0]!, ...chunks.slice(1)]]
  ])("refuses an archive with %s", async (_name, change) => {
    const { dataRoot, profiles } = await setup();
    await save(profiles, { plain: randomBytes(2 * PROFILE_CHUNK_BYTES + 500) });
    await rewriteChunks(await archiveFile(dataRoot, "ws-a", "env-a"), change);
    await expect(restore(profiles)).rejects.toThrow(/integrity/u);
  });

  it("refuses an archive whose header was changed", async () => {
    const { dataRoot, profiles } = await setup();
    await save(profiles, { plain: randomBytes(4000) });
    const file = await archiveFile(dataRoot, "ws-a", "env-a");
    const original = await readFile(file);
    for (const offset of [12, 30, 50, PROFILE_ARCHIVE_HEADER_BYTES - 1]) {
      const changed = Buffer.from(original);
      changed.writeUInt8(changed.readUInt8(offset) ^ 1, offset);
      await writeFile(file, changed);
      await expect(restore(profiles)).rejects.toThrow(/could not be opened|integrity/u);
    }
    // The key version names a key the workspace does not have.
    const version = Buffer.from(original);
    version.writeUInt32BE(7, 6);
    await writeFile(file, version);
    await expect(restore(profiles)).rejects.toThrow(/key version is gone/u);
  });

  it("refuses a chunk spliced in from another archive of the same environment", async () => {
    const { dataRoot, profiles } = await setup();
    await save(profiles, { plain: randomBytes(2 * PROFILE_CHUNK_BYTES + 10) });
    const older = await readFile(await archiveFile(dataRoot, "ws-a", "env-a"));
    await save(profiles, { plain: randomBytes(2 * PROFILE_CHUNK_BYTES + 10), baseGeneration: 1 });
    await rewriteChunks(await archiveFile(dataRoot, "ws-a", "env-a"), (chunks) => [chunks[0]!, Buffer.from(older.subarray(PROFILE_ARCHIVE_HEADER_BYTES + SEALED, PROFILE_ARCHIVE_HEADER_BYTES + 2 * SEALED)), chunks[2]!]);
    await expect(restore(profiles)).rejects.toThrow(/integrity/u);
  });

  it("refuses an archive swapped in from another environment or another workspace", async () => {
    const { dataRoot, profiles } = await setup();
    await save(profiles, { environmentId: "env-a", plain: randomBytes(3000) });
    await save(profiles, { environmentId: "env-b", plain: randomBytes(3000) });
    await save(profiles, { workspaceId: "ws-b", environmentId: "env-c", plain: randomBytes(3000) });
    const fromA = await readFile(await archiveFile(dataRoot, "ws-a", "env-a"));
    await writeFile(await archiveFile(dataRoot, "ws-a", "env-b"), fromA);
    await expect(restore(profiles, "ws-a", "env-b")).rejects.toThrow(/could not be opened/u);
    await writeFile(await archiveFile(dataRoot, "ws-b", "env-c"), fromA);
    await expect(restore(profiles, "ws-b", "env-c")).rejects.toThrow(/could not be opened/u);
  });

  it("refuses another workspace's environment and a save into it", async () => {
    const { profiles } = await setup();
    await save(profiles, { plain: randomBytes(100) });
    await expect(restore(profiles, "ws-b", "env-a")).rejects.toThrow(/another workspace/u);
    await expect(save(profiles, { workspaceId: "ws-b", plain: randomBytes(100), baseGeneration: 1 })).rejects.toThrow(/another workspace/u);
  });

  it("refuses an archive under a different host keyring", async () => {
    const first = await setup();
    await save(first.profiles, { plain: randomBytes(3000) });
    await first.profiles.close();
    const other = await setup({ dataRoot: first.dataRoot, ring: randomBytes(32) });
    await expect(restore(other.profiles)).rejects.toThrow(/authentication failed/u);
  });

  it("refuses a profile larger than its disk limit, keeps the previous one and leaves no partial file", async () => {
    const { dataRoot, profiles } = await setup();
    const kept = randomBytes(2000);
    await save(profiles, { plain: kept });
    const bytes = await profiles.workspaceBytes("ws-a");
    await expect(save(profiles, { plain: randomBytes(PROFILE_CHUNK_BYTES + 5), baseGeneration: 1, maxBytes: PROFILE_CHUNK_BYTES })).rejects.toBeInstanceOf(ComputeRefusal);
    expect(await profiles.current("env-a")).toMatchObject({ generation: 1 });
    expect(await restore(profiles)).toEqual(kept);
    expect(await readdir(archiveDir(dataRoot, "ws-a", "env-a"))).toHaveLength(1);
    expect(await profiles.workspaceBytes("ws-a")).toBe(bytes);
  });

  it("keeps the previous profile when the export fails part way", async () => {
    const { dataRoot, profiles } = await setup();
    const kept = randomBytes(2000);
    await save(profiles, { plain: kept });
    const failing = new Readable({
      read() {
        this.push(randomBytes(PROFILE_CHUNK_BYTES + 100));
        this.destroy(new Error("the host went away"));
      }
    });
    await expect(save(profiles, { plain: failing, baseGeneration: 1 })).rejects.toThrow(/the host went away/u);
    expect(await restore(profiles)).toEqual(kept);
    expect(await readdir(archiveDir(dataRoot, "ws-a", "env-a"))).toHaveLength(1);
  });

  it("refuses a save from an older start or an older generation (compare-and-set)", async () => {
    const { profiles } = await setup();
    await save(profiles, { plain: randomBytes(10), epoch: 5 });
    await expect(save(profiles, { plain: randomBytes(10), epoch: 4, baseGeneration: 1 })).rejects.toThrow(/newer start/u);
    await expect(save(profiles, { plain: randomBytes(10), epoch: 5, baseGeneration: 0 })).rejects.toThrow(/saved again/u);
    expect(await save(profiles, { plain: randomBytes(10), epoch: 6, baseGeneration: 1 })).toMatchObject({ generation: 2, epoch: 6 });
  });

  it("M1: once a newer start fenced the environment, a save from the older start is refused even before the newer one saved", async () => {
    const { dataRoot, profiles } = await setup();
    // Never saved: the old host's start was epoch 1, and the environment moved to a new start, epoch 2.
    await profiles.fence("ws-a", "env-a", 2);
    await expect(save(profiles, { plain: randomBytes(10), epoch: 1, baseGeneration: 0 })).rejects.toBeInstanceOf(ComputeRefusal);
    expect(await profiles.current("env-a")).toBeNull();
    expect(await readdir(archiveDir(dataRoot, "ws-a", "env-a")).catch(() => [])).toHaveLength(0);
    // A fence never moves back, and the newer start's own save commits.
    await profiles.fence("ws-a", "env-a", 1);
    expect(await save(profiles, { plain: randomBytes(10), epoch: 2, baseGeneration: 0 })).toMatchObject({ generation: 1, epoch: 2 });
    // Removing the environment removes its fence with it.
    await profiles.remove("ws-a", "env-a");
    expect(await save(profiles, { plain: randomBytes(10), epoch: 1, baseGeneration: 0 })).toMatchObject({ generation: 1, epoch: 1 });
  });

  it("commits exactly one of two racing saves and removes the loser's archive", async () => {
    const { dataRoot, profiles } = await setup();
    const one = randomBytes(PROFILE_CHUNK_BYTES + 1);
    const two = randomBytes(PROFILE_CHUNK_BYTES + 2);
    const results = await Promise.allSettled([save(profiles, { plain: one }), save(profiles, { plain: two })]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((result) => result.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(ComputeRefusal);
    const winner = results[0]!.status === "fulfilled" ? one : two;
    expect(await restore(profiles)).toEqual(winner);
    expect(await readdir(archiveDir(dataRoot, "ws-a", "env-a"))).toHaveLength(1);
  });

  it("stops a restore when its signal aborts", async () => {
    const { profiles } = await setup();
    await save(profiles, { plain: randomBytes(3 * PROFILE_CHUNK_BYTES) });
    const controller = new AbortController();
    const restored = await profiles.restore({ workspaceId: "ws-a", environmentId: "env-a", signal: controller.signal });
    const failure = new Promise<Error>((resolve) => restored!.source.once("error", resolve));
    restored!.source.once("data", () => controller.abort(new Error("the person pressed stop")));
    restored!.source.resume();
    expect((await failure).message).toMatch(/pressed stop/u);
  });

  it("removes one environment's profile", async () => {
    const { dataRoot, profiles } = await setup();
    await save(profiles, { environmentId: "env-a", plain: randomBytes(100) });
    await save(profiles, { environmentId: "env-b", plain: randomBytes(100) });
    await profiles.remove("ws-a", "env-a");
    expect(await profiles.current("env-a")).toBeNull();
    expect(await restore(profiles, "ws-a", "env-b")).toHaveLength(100);
    await expect(readdir(archiveDir(dataRoot, "ws-a", "env-a"))).rejects.toThrow(/ENOENT/u);
  });

  it("purges a workspace: its key is erased first and no copy of its archives can be read again", async () => {
    const { dataRoot, profiles, sealed } = await setup();
    await save(profiles, { environmentId: "env-a", plain: randomBytes(5000) });
    await save(profiles, { environmentId: "env-b", plain: randomBytes(5000) });
    await save(profiles, { workspaceId: "ws-b", environmentId: "env-c", plain: randomBytes(5000) });
    expect(sealed).toHaveLength(2);
    const sealedOfA = sealed[0]!.ciphertext;
    // A copy of the archives and pointers, as a backup of `profiles/` would hold them.
    const backup = await mkdtemp(path.join(os.tmpdir(), "fluxiq-profiles-backup-"));
    cleanups.unshift(() => rm(backup, { recursive: true, force: true }));
    const copied = await archiveFile(dataRoot, "ws-a", "env-a");
    await copyFile(copied, path.join(backup, "archive"));
    const pointer = new SQLiteProfilePointerStore({ rootDir: path.join(dataRoot, "platform", "compute", "profiles") });
    const stored = await pointer.get("env-a");
    await pointer.close();

    await profiles.purgeWorkspace("ws-a");
    expect(await profiles.current("env-a")).toBeNull();
    expect(await profiles.workspaceBytes("ws-a")).toBe(0);
    expect(await restore(profiles, "ws-a", "env-a")).toBeUndefined();
    await expect(readdir(path.join(dataRoot, "platform", "compute", "profiles", "ws-a"))).rejects.toThrow(/ENOENT/u);
    expect(await restore(profiles, "ws-b", "env-c")).toHaveLength(5000);
    // The sealed key is gone from the key store's files, not only from its rows.
    await profiles.close();
    const keyFiles = path.join(dataRoot, "platform", "compute", "profile-keys");
    for (const name of await readdir(keyFiles)) {
      expect((await readFile(path.join(keyFiles, name))).includes(Buffer.from(sealedOfA))).toBe(false);
    }

    // Put the backup back: the archive is there, the key is not.
    await mkdir(path.dirname(copied), { recursive: true });
    await copyFile(path.join(backup, "archive"), copied);
    const restoredPointers = new SQLiteProfilePointerStore({ rootDir: path.join(dataRoot, "platform", "compute", "profiles") });
    expect((await restoredPointers.commit({ next: stored!, baseGeneration: 0 })).committed).toBe(true);
    await restoredPointers.close();
    await expect(restore(profiles, "ws-a", "env-a")).rejects.toThrow(/workspace key was erased/u);
  });
});

describe("profile pointer compare-and-set", () => {
  it("commits only on the expected generation and never under a newer epoch", async () => {
    const dataRoot = await mkdtemp(path.join(os.tmpdir(), "fluxiq-profile-pointers-"));
    cleanups.unshift(() => rm(dataRoot, { recursive: true, force: true }));
    const store = new SQLiteProfilePointerStore({ rootDir: dataRoot });
    cleanups.push(() => store.close());
    const pointer = (generation: number, epoch: number) => ({ workspaceId: "ws-a", environmentId: "env-a", generation, epoch, bytes: 10, archive: `${generation}-0123456789abcdef.fxpa` });
    expect(await store.commit({ next: pointer(1, 5), baseGeneration: 0 })).toEqual({ committed: true, previous: null });
    expect(await store.commit({ next: pointer(2, 4), baseGeneration: 1 })).toEqual({ committed: false, current: pointer(1, 5) });
    expect(await store.commit({ next: pointer(1, 6), baseGeneration: 0 })).toEqual({ committed: false, current: pointer(1, 5) });
    expect(await store.commit({ next: { ...pointer(2, 6), workspaceId: "ws-b" }, baseGeneration: 1 })).toEqual({ committed: false, current: pointer(1, 5) });
    expect(await store.commit({ next: pointer(2, 5), baseGeneration: 1 })).toEqual({ committed: true, previous: pointer(1, 5) });
    expect(await store.workspaceBytes("ws-a")).toBe(10);
    await expect(store.commit({ next: pointer(4, 5), baseGeneration: 2 })).rejects.toThrow(/one generation/u);
  });
});
