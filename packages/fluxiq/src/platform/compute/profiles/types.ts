import type { Readable, Writable } from "node:stream";
import type { ComputeProfilePointer } from "../model/index.ts";

/** A pointer as stored: the public pointer, whose environment and workspace it is, and its archive file. */
export type StoredProfilePointer = ComputeProfilePointer & {
  workspaceId: string;
  environmentId: string;
  /** The archive's file name, `<generation>-<random>.fxpa`; unique, so two racing saves never share a file. */
  archive: string;
};

/** The answer of a compare-and-set: committed with what it replaced, or refused with what is there now. */
export type ProfilePointerCommit =
  | { committed: true; previous: StoredProfilePointer | null }
  | { committed: false; current: StoredProfilePointer | null };

/**
 * Which archive is current for each environment. `commit` is a compare-and-set on `(epoch, generation)`:
 * it replaces the pointer only while the stored generation is still `baseGeneration` (0 for none) and no
 * newer epoch has saved or been fenced, in one store transaction.
 */
export interface ProfilePointerStore {
  get(environmentId: string): Promise<StoredProfilePointer | null>;
  commit(input: { next: StoredProfilePointer; baseGeneration: number }): Promise<ProfilePointerCommit>;
  /** Raises the environment's fence to `epoch` (never lowers it); a commit from an older epoch is then refused. */
  fence(workspaceId: string, environmentId: string, epoch: number): Promise<void>;
  /** Removes the environment's pointer; answers what was removed. */
  remove(workspaceId: string, environmentId: string): Promise<StoredProfilePointer | null>;
  /** Removes every pointer of the workspace; answers what was removed. */
  removeWorkspace(workspaceId: string): Promise<StoredProfilePointer[]>;
  /** The archive bytes of the workspace's current generations. */
  workspaceBytes(workspaceId: string): Promise<number>;
}

/** One workspace profile key in the clear; the caller zeroes `key` once it is done with it. */
export type WorkspaceProfileKey = { version: number; key: Buffer };

/** Workspace profile keys, sealed by the install's host keyring and kept in their own store (M9). */
export interface ProfileKeyStore {
  /** The workspace's current key, created at its first use. */
  current(workspaceId: string): Promise<WorkspaceProfileKey>;
  /** One version of the workspace's key; refused when it is gone (a purged workspace). */
  open(workspaceId: string, version: number): Promise<Buffer>;
  /** Erases the workspace's keys; its archives can never be read again. */
  purge(workspaceId: string): Promise<void>;
}

/** Where an archive belongs. */
export type ProfileArchiveRef = { workspaceId: string; environmentId: string };

/** Encrypted archives on durable storage. Bytes are opaque here; the store never sees a key. */
export interface ProfileArchiveStore {
  /**
   * Writes a new archive for `generation`: `fill` writes the encrypted bytes into `sink`, then the store
   * flushes it to disk under a temporary name and renames it into place. A failed `fill` leaves nothing.
   */
  write(ref: ProfileArchiveRef & { generation: number }, fill: (sink: Writable) => Promise<void>): Promise<{ archive: string; bytes: number }>;
  /** Opens an archive for reading; undefined when the file is not there. */
  open(ref: ProfileArchiveRef & { archive: string }): Promise<ProfileArchiveReader | undefined>;
  remove(ref: ProfileArchiveRef & { archive: string }): Promise<void>;
  /** Removes the environment's archives of generations below `generation`: the previous one and any left over. */
  removeOlder(ref: ProfileArchiveRef & { generation: number }): Promise<void>;
  removeEnvironment(ref: ProfileArchiveRef): Promise<void>;
  removeWorkspace(workspaceId: string): Promise<void>;
}

/** An open archive: its leading bytes, read at once, and a stream of the rest. */
export interface ProfileArchiveReader {
  /** Reads exactly `length` bytes from the start; fewer when the file is shorter. */
  head(length: number): Promise<Buffer>;
  /** Streams the bytes from `start` to the end and closes the file after. */
  stream(start: number): Readable;
  close(): Promise<void>;
}
