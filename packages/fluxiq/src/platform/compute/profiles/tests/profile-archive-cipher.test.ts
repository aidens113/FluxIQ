import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  PROFILE_ARCHIVE_HEADER_BYTES,
  PROFILE_CHUNK_BYTES,
  createProfileArchiveDecryptor,
  createProfileArchiveEncryptor,
  decodeProfileArchiveHeader,
  encodeProfileArchiveHeader,
  unwrapProfileDataKey,
  wrapProfileDataKey
} from "../index.ts";
import { ComputeRefusal } from "../../model/index.ts";

const SEALED = PROFILE_CHUNK_BYTES + 16;

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

function keys() {
  const workspaceKey = randomBytes(32);
  const dataKey = randomBytes(32);
  const noncePrefix = randomBytes(7);
  const owner = { workspaceId: "ws-a", environmentId: "env-a", generation: 1 };
  const wrap = wrapProfileDataKey({ workspaceKey, dataKey, owner });
  const header = encodeProfileArchiveHeader({ keyVersion: 1, wrapIv: wrap.iv, wrapTag: wrap.tag, wrappedKey: wrap.wrapped, noncePrefix });
  return { workspaceKey, dataKey, noncePrefix, owner, wrap, header };
}

async function encrypt(plain: Buffer, maxBytes = plain.byteLength): Promise<{ archive: Buffer; k: ReturnType<typeof keys> }> {
  const k = keys();
  const encryptor = createProfileArchiveEncryptor({ header: k.header.bytes, headerDigest: k.header.digest, dataKey: k.dataKey, noncePrefix: k.noncePrefix, maxBytes });
  // Feed in odd-sized pieces so chunk boundaries never line up with writes.
  const pieces: Buffer[] = [];
  for (let at = 0; at < plain.byteLength; at += 300_001) pieces.push(plain.subarray(at, at + 300_001));
  return { archive: await collect(Readable.from(pieces).pipe(encryptor)), k };
}

async function decrypt(archive: Buffer, k: ReturnType<typeof keys>): Promise<Buffer> {
  const { header, digest } = decodeProfileArchiveHeader(archive.subarray(0, PROFILE_ARCHIVE_HEADER_BYTES));
  const dataKey = unwrapProfileDataKey({ workspaceKey: k.workspaceKey, iv: header.wrapIv, tag: header.wrapTag, wrapped: header.wrappedKey, owner: k.owner });
  const decryptor = createProfileArchiveDecryptor({ headerDigest: digest, dataKey, noncePrefix: header.noncePrefix });
  return collect(Readable.from([archive.subarray(PROFILE_ARCHIVE_HEADER_BYTES)]).pipe(decryptor));
}

describe("profile archive cipher", () => {
  it.each([
    ["an empty profile", 0],
    ["less than a chunk", 1000],
    ["exactly one chunk", PROFILE_CHUNK_BYTES],
    ["exactly two chunks", 2 * PROFILE_CHUNK_BYTES],
    ["two and a half chunks", 2.5 * PROFILE_CHUNK_BYTES]
  ])("round-trips %s", async (_name, size) => {
    const plain = randomBytes(size);
    const { archive, k } = await encrypt(plain);
    const chunks = Math.max(1, Math.ceil(size / PROFILE_CHUNK_BYTES));
    // Header, then every chunk with its 16-byte tag; an empty profile still has its final chunk.
    expect(archive.byteLength).toBe(PROFILE_ARCHIVE_HEADER_BYTES + size + 16 * chunks);
    expect(archive.subarray(0, 5).toString("ascii")).toBe("FXPA1");
    expect((await decrypt(archive, k)).equals(plain)).toBe(true);
  });

  it("refuses a profile larger than its disk allowance instead of cutting it short", async () => {
    await expect(encrypt(randomBytes(5000), 4999)).rejects.toBeInstanceOf(ComputeRefusal);
  });

  it("fails when the final chunk is cut off at a chunk boundary", async () => {
    const { archive, k } = await encrypt(randomBytes(2 * PROFILE_CHUNK_BYTES + 10));
    await expect(decrypt(archive.subarray(0, PROFILE_ARCHIVE_HEADER_BYTES + SEALED), k)).rejects.toThrow(/integrity/u);
    await expect(decrypt(archive.subarray(0, PROFILE_ARCHIVE_HEADER_BYTES + 2 * SEALED), k)).rejects.toThrow(/integrity/u);
  });

  it("fails on a header with no chunk at all", async () => {
    const { archive, k } = await encrypt(randomBytes(0));
    await expect(decrypt(archive.subarray(0, PROFILE_ARCHIVE_HEADER_BYTES), k)).rejects.toThrow(/ends before its final chunk/u);
  });

  it("fails on bytes appended after the final chunk", async () => {
    const { archive, k } = await encrypt(randomBytes(1000));
    await expect(decrypt(Buffer.concat([archive, randomBytes(20)]), k)).rejects.toThrow(/integrity/u);
  });

  it("forwards no plaintext of a chunk that fails its check", async () => {
    const plain = randomBytes(2 * PROFILE_CHUNK_BYTES + 5);
    const { archive, k } = await encrypt(plain);
    const damaged = Buffer.from(archive);
    const at = PROFILE_ARCHIVE_HEADER_BYTES + SEALED + 7;
    damaged.writeUInt8(damaged.readUInt8(at) ^ 1, at);
    const { header, digest } = decodeProfileArchiveHeader(damaged.subarray(0, PROFILE_ARCHIVE_HEADER_BYTES));
    const dataKey = unwrapProfileDataKey({ workspaceKey: k.workspaceKey, iv: header.wrapIv, tag: header.wrapTag, wrapped: header.wrappedKey, owner: k.owner });
    const decryptor = createProfileArchiveDecryptor({ headerDigest: digest, dataKey, noncePrefix: header.noncePrefix });
    const received: Buffer[] = [];
    const failure = new Promise<Error>((resolve) => decryptor.once("error", resolve));
    decryptor.on("data", (chunk: Buffer) => received.push(chunk));
    Readable.from([damaged.subarray(PROFILE_ARCHIVE_HEADER_BYTES)]).pipe(decryptor);
    expect((await failure).message).toMatch(/integrity/u);
    // Only the first chunk, which verified, came through.
    expect(Buffer.concat(received).equals(plain.subarray(0, PROFILE_CHUNK_BYTES))).toBe(true);
  });

  it("binds the wrapped data key to its workspace, environment and generation", () => {
    const k = keys();
    const open = (owner: typeof k.owner) => unwrapProfileDataKey({ workspaceKey: k.workspaceKey, iv: k.wrap.iv, tag: k.wrap.tag, wrapped: k.wrap.wrapped, owner });
    expect(open(k.owner).equals(k.dataKey)).toBe(true);
    expect(() => open({ ...k.owner, environmentId: "env-b" })).toThrow(/could not be opened/u);
    expect(() => open({ ...k.owner, workspaceId: "ws-b" })).toThrow(/could not be opened/u);
    expect(() => open({ ...k.owner, generation: 2 })).toThrow(/could not be opened/u);
    expect(() => unwrapProfileDataKey({ workspaceKey: randomBytes(32), iv: k.wrap.iv, tag: k.wrap.tag, wrapped: k.wrap.wrapped, owner: k.owner })).toThrow(/could not be opened/u);
  });

  it("refuses a header that is not this format", () => {
    const k = keys();
    const bytes = Buffer.from(k.header.bytes);
    expect(decodeProfileArchiveHeader(bytes).header.keyVersion).toBe(1);
    expect(() => decodeProfileArchiveHeader(bytes.subarray(1))).toThrow(/incomplete/u);
    const magic = Buffer.from(bytes);
    magic.writeUInt8(0x41, 0);
    expect(() => decodeProfileArchiveHeader(magic)).toThrow(/not a profile archive/u);
    const version = Buffer.from(bytes);
    version.writeUInt8(2, 5);
    expect(() => decodeProfileArchiveHeader(version)).toThrow(/format/u);
  });
});
