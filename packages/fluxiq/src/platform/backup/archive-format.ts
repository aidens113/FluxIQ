import { createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { BackupError } from "./backup-error.ts";

// The archive's outer layout, all of it authenticated:
//
//   0   "FLUXIQBK"            magic, 8 bytes
//   8   1                     format version, 1 byte
//   9   key id                16 bytes: names the backup key without revealing it
//   25  salt                  32 random bytes: the archive key is HKDF(backup key, salt)
//   57  iv                    12 random bytes
//   69  ciphertext            AES-256-GCM of the gzipped payload, the header as AAD
//   end tag                   16 bytes
//
// A fresh salt per archive gives every archive its own key, so one backup key
// can encrypt any number of archives. The key id lets a wrong key be named as
// such before any decryption is attempted.

const MAGIC = Buffer.from("FLUXIQBK", "ascii");
const VERSION = 1;
const KEY_ID_BYTES = 16;
const SALT_BYTES = 32;
const IV_BYTES = 12;

/** The archive's header, as written and as read. */
export const BACKUP_ARCHIVE_FORMAT = {
  headerBytes: MAGIC.byteLength + 1 + KEY_ID_BYTES + SALT_BYTES + IV_BYTES,
  tagBytes: 16,

  /** A fresh header for `backupKey`, and the archive key that header selects. The caller zeroes `archiveKey`. */
  newHeader(backupKey: Buffer): { header: Buffer; archiveKey: Buffer; iv: Buffer } {
    const salt = randomBytes(SALT_BYTES);
    const iv = randomBytes(IV_BYTES);
    const header = Buffer.concat([MAGIC, Buffer.from([VERSION]), keyId(backupKey), salt, iv]);
    return { header, archiveKey: archiveKey(backupKey, salt), iv };
  },

  /** Reads a header and derives its archive key; refuses another file, another format version or another key. The caller zeroes `archiveKey`. */
  openHeader(header: Buffer, backupKey: Buffer): { archiveKey: Buffer; iv: Buffer } {
    if (header.byteLength < MAGIC.byteLength || !header.subarray(0, MAGIC.byteLength).equals(MAGIC)) {
      throw new BackupError("backup.not_an_archive", "The file is not a FluxIQ backup archive.");
    }
    if (header.byteLength < BACKUP_ARCHIVE_FORMAT.headerBytes) throw new BackupError("backup.archive_invalid", "The archive is truncated: its header is incomplete.");
    if (header[MAGIC.byteLength] !== VERSION) {
      throw new BackupError("backup.unsupported_format", `The archive has format version ${header[MAGIC.byteLength]}, which this release does not read.`);
    }
    let offset = MAGIC.byteLength + 1;
    const id = header.subarray(offset, offset + KEY_ID_BYTES);
    offset += KEY_ID_BYTES;
    if (!timingSafeEqual(id, keyId(backupKey))) throw new BackupError("backup.wrong_key", "The archive was encrypted with another backup key.");
    const salt = header.subarray(offset, offset + SALT_BYTES);
    offset += SALT_BYTES;
    const iv = Buffer.from(header.subarray(offset, offset + IV_BYTES));
    return { archiveKey: archiveKey(backupKey, salt), iv };
  }
};

function keyId(backupKey: Buffer): Buffer {
  return createHash("sha256").update("fluxiq.backup.key-id.v1").update(backupKey).digest().subarray(0, KEY_ID_BYTES);
}

function archiveKey(backupKey: Buffer, salt: Buffer): Buffer {
  return Buffer.from(hkdfSync("sha256", backupKey, salt, "fluxiq.backup.archive.v1", 32));
}
