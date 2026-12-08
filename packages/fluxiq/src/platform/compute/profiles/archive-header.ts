import { createHash } from "node:crypto";

const MAGIC = Buffer.from("FXPA1", "ascii");
const FORMAT_VERSION = 1;

/**
 * The fixed layout of an archive's header, in bytes: `FXPA1`, the format version (1 byte), the workspace
 * key version (4, big-endian), the wrap's IV (12) and tag (16), the wrapped data key (32) and the nonce
 * prefix (7). Its SHA-256 is every chunk's additional data, so a chunk cannot move between archives.
 */
export const PROFILE_ARCHIVE_HEADER_BYTES = MAGIC.byteLength + 1 + 4 + 12 + 16 + 32 + 7;

export type ProfileArchiveHeader = {
  keyVersion: number;
  wrapIv: Buffer;
  wrapTag: Buffer;
  wrappedKey: Buffer;
  noncePrefix: Buffer;
};

/** The header's bytes and their digest, the additional data of every chunk. */
export function encodeProfileArchiveHeader(header: ProfileArchiveHeader): { bytes: Buffer; digest: Buffer } {
  if (!Number.isSafeInteger(header.keyVersion) || header.keyVersion < 1 || header.keyVersion > 0xffff_ffff) throw new TypeError("Invalid profile key version.");
  const parts = [header.wrapIv, header.wrapTag, header.wrappedKey, header.noncePrefix];
  const widths = [12, 16, 32, 7];
  parts.forEach((part, index) => {
    if (!Buffer.isBuffer(part) || part.byteLength !== widths[index]) throw new TypeError("Invalid profile archive header field.");
  });
  const version = Buffer.alloc(5);
  version.writeUInt8(FORMAT_VERSION, 0);
  version.writeUInt32BE(header.keyVersion, 1);
  const bytes = Buffer.concat([MAGIC, version, ...parts]);
  return { bytes, digest: createHash("sha256").update(bytes).digest() };
}

/** Reads a header; throws on anything that is not exactly this format, before any key is touched. */
export function decodeProfileArchiveHeader(bytes: Buffer): { header: ProfileArchiveHeader; digest: Buffer } {
  if (!Buffer.isBuffer(bytes) || bytes.byteLength !== PROFILE_ARCHIVE_HEADER_BYTES) throw new Error("The saved profile is damaged: its header is incomplete.");
  if (!bytes.subarray(0, MAGIC.byteLength).equals(MAGIC)) throw new Error("The saved profile is damaged: it is not a profile archive.");
  let offset = MAGIC.byteLength;
  if (bytes.readUInt8(offset) !== FORMAT_VERSION) throw new Error("The saved profile was written in a format this server does not read.");
  offset += 1;
  const keyVersion = bytes.readUInt32BE(offset);
  offset += 4;
  if (keyVersion < 1) throw new Error("The saved profile is damaged: its key version is not valid.");
  const take = (length: number): Buffer => {
    const part = Buffer.from(bytes.subarray(offset, offset + length));
    offset += length;
    return part;
  };
  const header: ProfileArchiveHeader = { keyVersion, wrapIv: take(12), wrapTag: take(16), wrappedKey: take(32), noncePrefix: take(7) };
  return { header, digest: createHash("sha256").update(bytes).digest() };
}
