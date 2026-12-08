import { randomBytes } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { pipeline as pipelineWithCallback, type Readable } from "node:stream";
import { ComputeRefusal, type ComputeProfilePointer, type ComputeProfiles } from "../model/index.ts";
import { decodeProfileArchiveHeader, encodeProfileArchiveHeader, PROFILE_ARCHIVE_HEADER_BYTES } from "./archive-header.ts";
import { assertProfileIds } from "./assert-profile-ids.ts";
import { createProfileArchiveDecryptor } from "./decrypt-profile-archive.ts";
import { createProfileArchiveEncryptor } from "./encrypt-profile-archive.ts";
import type { ProfileArchiveReader, ProfileArchiveStore, ProfileKeyStore, ProfilePointerStore, StoredProfilePointer } from "./types.ts";
import { unwrapProfileDataKey, wrapProfileDataKey } from "./wrap-data-key.ts";

/**
 * Saved environment profiles, encrypted in Core (design section 6). Each archive has its own data key,
 * wrapped by the workspace's profile key with the archive's workspace, environment and generation as
 * additional data; no key ever leaves this class. A save writes the archive in full, then commits the
 * pointer with a compare-and-set on `(epoch, generation)`, and only then deletes the previous generation,
 * so a failed or losing save leaves the previous profile intact. A restore forwards only authenticated
 * plaintext and fails its stream on any damage.
 */
export class EncryptedComputeProfiles implements ComputeProfiles {
  constructor(private readonly ports: { keys: ProfileKeyStore; pointers: ProfilePointerStore; archives: ProfileArchiveStore; close?: () => Promise<void> }) {}

  /** Closes the stores' kept connections. */
  async close(): Promise<void> {
    await this.ports.close?.();
  }

  async save(input: { workspaceId: string; environmentId: string; epoch: number; baseGeneration: number; source: Readable; maxBytes: number }): Promise<ComputeProfilePointer> {
    const { workspaceId, environmentId, epoch, baseGeneration, source, maxBytes } = input;
    try {
      assertProfileIds(workspaceId, environmentId);
      if (!Number.isSafeInteger(epoch) || epoch < 0 || !Number.isSafeInteger(baseGeneration) || baseGeneration < 0) throw new ComputeRefusal("invalid-request", "That profile save names no valid start or generation.");
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new ComputeRefusal("invalid-request", "That profile save names no valid disk allowance.");
      refuseStale(await this.ports.pointers.get(environmentId), input);
      const generation = baseGeneration + 1;
      const written = await this.writeArchive({ workspaceId, environmentId, generation, source, maxBytes });
      const next: StoredProfilePointer = { workspaceId, environmentId, generation, epoch, bytes: written.bytes, archive: written.archive };
      const result = await this.ports.pointers.commit({ next, baseGeneration });
      if (!result.committed) {
        await this.ports.archives.remove({ workspaceId, environmentId, archive: written.archive });
        refuseStale(result.current, input);
        throw new ComputeRefusal("not-allowed", "The profile changed while it was being saved, so this copy was not kept.");
      }
      await this.ports.archives.removeOlder({ workspaceId, environmentId, generation }).catch(() => {
        /* best-effort: every later save sweeps older generations again */
      });
      return { generation, epoch, bytes: written.bytes };
    } catch (error) {
      if (!source.destroyed) source.destroy();
      throw error;
    }
  }

  async restore(input: { workspaceId: string; environmentId: string; signal: AbortSignal }): Promise<{ pointer: ComputeProfilePointer; source: Readable } | undefined> {
    const { workspaceId, environmentId, signal } = input;
    assertProfileIds(workspaceId, environmentId);
    signal.throwIfAborted();
    const opened = await this.openCurrent(workspaceId, environmentId);
    if (opened === undefined) return undefined;
    const { pointer, reader } = opened;
    let source: Readable;
    try {
      source = await this.decrypting(pointer, reader);
    } catch (error) {
      await reader.close();
      throw error;
    }
    const abort = (): void => {
      source.destroy(signal.reason instanceof Error ? signal.reason : new Error("The profile restore was stopped."));
    };
    if (signal.aborted) abort();
    else {
      signal.addEventListener("abort", abort, { once: true });
      source.once("close", () => signal.removeEventListener("abort", abort));
    }
    return { pointer: { generation: pointer.generation, epoch: pointer.epoch, bytes: pointer.bytes }, source };
  }

  async current(environmentId: string): Promise<ComputeProfilePointer | null> {
    const pointer = await this.ports.pointers.get(environmentId);
    return pointer === null ? null : { generation: pointer.generation, epoch: pointer.epoch, bytes: pointer.bytes };
  }

  async fence(workspaceId: string, environmentId: string, epoch: number): Promise<void> {
    assertProfileIds(workspaceId, environmentId);
    if (!Number.isSafeInteger(epoch) || epoch < 0) throw new ComputeRefusal("invalid-request", "That profile fence names no valid start.");
    await this.ports.pointers.fence(workspaceId, environmentId, epoch);
  }

  async remove(workspaceId: string, environmentId: string): Promise<void> {
    assertProfileIds(workspaceId, environmentId);
    await this.ports.pointers.remove(workspaceId, environmentId);
    await this.ports.archives.removeEnvironment({ workspaceId, environmentId });
  }

  async purgeWorkspace(workspaceId: string): Promise<void> {
    assertProfileIds(workspaceId);
    // The key goes first: once it is erased, no archive left behind by a later failure can be read.
    await this.ports.keys.purge(workspaceId);
    await this.ports.pointers.removeWorkspace(workspaceId);
    await this.ports.archives.removeWorkspace(workspaceId);
  }

  async workspaceBytes(workspaceId: string): Promise<number> {
    return this.ports.pointers.workspaceBytes(workspaceId);
  }

  private async writeArchive(input: { workspaceId: string; environmentId: string; generation: number; source: Readable; maxBytes: number }): Promise<{ archive: string; bytes: number }> {
    const { workspaceId, environmentId, generation } = input;
    const workspaceKey = await this.ports.keys.current(workspaceId);
    const dataKey = randomBytes(32);
    try {
      const wrap = wrapProfileDataKey({ workspaceKey: workspaceKey.key, dataKey, owner: { workspaceId, environmentId, generation } });
      const noncePrefix = randomBytes(7);
      const header = encodeProfileArchiveHeader({ keyVersion: workspaceKey.version, wrapIv: wrap.iv, wrapTag: wrap.tag, wrappedKey: wrap.wrapped, noncePrefix });
      const encryptor = createProfileArchiveEncryptor({ header: header.bytes, headerDigest: header.digest, dataKey, noncePrefix, maxBytes: input.maxBytes });
      return await this.ports.archives.write({ workspaceId, environmentId, generation }, (sink) => pipeline(input.source, encryptor, sink));
    } finally {
      dataKey.fill(0);
      workspaceKey.key.fill(0);
    }
  }

  /** The current pointer and its open archive. A save may replace both between the two reads; then it reads again. */
  private async openCurrent(workspaceId: string, environmentId: string): Promise<{ pointer: StoredProfilePointer; reader: ProfileArchiveReader } | undefined> {
    let pointer = await this.ports.pointers.get(environmentId);
    while (pointer !== null) {
      if (pointer.workspaceId !== workspaceId) throw new ComputeRefusal("not-allowed", "That environment's profile belongs to another workspace.");
      const reader = await this.ports.archives.open({ workspaceId, environmentId, archive: pointer.archive });
      if (reader !== undefined) return { pointer, reader };
      const again = await this.ports.pointers.get(environmentId);
      if (again !== null && again.archive === pointer.archive) throw new Error("The saved profile's archive is missing from storage.");
      pointer = again;
    }
    return undefined;
  }

  private async decrypting(pointer: StoredProfilePointer, reader: ProfileArchiveReader): Promise<Readable> {
    const { header, digest } = decodeProfileArchiveHeader(await reader.head(PROFILE_ARCHIVE_HEADER_BYTES));
    const workspaceKey = await this.ports.keys.open(pointer.workspaceId, header.keyVersion);
    let dataKey: Buffer;
    try {
      dataKey = unwrapProfileDataKey({ workspaceKey, iv: header.wrapIv, tag: header.wrapTag, wrapped: header.wrappedKey, owner: { workspaceId: pointer.workspaceId, environmentId: pointer.environmentId, generation: pointer.generation } });
    } finally {
      workspaceKey.fill(0);
    }
    try {
      const decryptor = createProfileArchiveDecryptor({ headerDigest: digest, dataKey, noncePrefix: header.noncePrefix });
      pipelineWithCallback(reader.stream(PROFILE_ARCHIVE_HEADER_BYTES), decryptor, (error) => {
        // The pipeline has destroyed the decryptor with this error already; this keeps it the reader's error.
        if (error && !decryptor.destroyed) decryptor.destroy(error);
      });
      return decryptor;
    } finally {
      dataKey.fill(0);
    }
  }
}

/** Refuses a save that would replace a newer one: another generation, a newer start, or another workspace. */
function refuseStale(current: StoredProfilePointer | null, input: { workspaceId: string; epoch: number; baseGeneration: number }): void {
  if (current !== null && current.workspaceId !== input.workspaceId) throw new ComputeRefusal("not-allowed", "That environment's profile belongs to another workspace.");
  if (current !== null && current.epoch > input.epoch) throw new ComputeRefusal("not-allowed", "A newer start of this environment saved its profile, so this older copy was not kept.");
  if ((current?.generation ?? 0) !== input.baseGeneration) throw new ComputeRefusal("not-allowed", "The profile was saved again since this copy started, so this copy was not kept.");
}
