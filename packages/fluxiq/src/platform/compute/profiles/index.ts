// Saved environment profiles (design section 6): workspace profile keys sealed by the host keyring, the
// streaming archive cipher, and the archive and pointer stores. Encryption happens here, never on a host.
export type * from "./types.ts";
export { assertProfileIds } from "./assert-profile-ids.ts";
export { PROFILE_ARCHIVE_HEADER_BYTES, encodeProfileArchiveHeader, decodeProfileArchiveHeader } from "./archive-header.ts";
export type { ProfileArchiveHeader } from "./archive-header.ts";
export { PROFILE_CHUNK_BYTES, profileChunkNonce } from "./chunk-nonce.ts";
export { wrapProfileDataKey, unwrapProfileDataKey } from "./wrap-data-key.ts";
export type { ProfileDataKeyOwner } from "./wrap-data-key.ts";
export { createProfileArchiveEncryptor } from "./encrypt-profile-archive.ts";
export { createProfileArchiveDecryptor } from "./decrypt-profile-archive.ts";
export { profileKeyContext } from "./profile-key-context.ts";
export { SQLiteProfileKeyStore } from "./sqlite-profile-key-store.ts";
export { SQLiteProfilePointerStore } from "./sqlite-profile-pointer-store.ts";
export { FilesystemArchiveStore } from "./filesystem-archive-store.ts";
export { EncryptedComputeProfiles } from "./encrypted-compute-profiles.ts";
export { createComputeProfiles } from "./create-compute-profiles.ts";
