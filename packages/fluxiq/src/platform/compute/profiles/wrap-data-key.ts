import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Whose archive a data key belongs to; all of it is the wrap's additional data. */
export type ProfileDataKeyOwner = { workspaceId: string; environmentId: string; generation: number };

/** Canonical JSON, as `secretKeyProtectionContext` builds its context: a swapped archive fails to unwrap. */
function wrapAad(owner: ProfileDataKeyOwner): Buffer {
  if (!Number.isSafeInteger(owner.generation) || owner.generation < 1) throw new TypeError("Invalid profile generation.");
  return Buffer.from(JSON.stringify(["fluxiq.compute.profile.v1", owner.workspaceId, owner.environmentId, owner.generation]), "utf8");
}

/** Wraps one archive's data key with the workspace profile key (AES-256-GCM). */
export function wrapProfileDataKey(input: { workspaceKey: Buffer; dataKey: Buffer; owner: ProfileDataKeyOwner }): { iv: Buffer; tag: Buffer; wrapped: Buffer } {
  if (input.workspaceKey.byteLength !== 32 || input.dataKey.byteLength !== 32) throw new TypeError("Profile keys hold 32 bytes.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", input.workspaceKey, iv);
  cipher.setAAD(wrapAad(input.owner));
  const wrapped = Buffer.concat([cipher.update(input.dataKey), cipher.final()]);
  return { iv, tag: cipher.getAuthTag(), wrapped };
}

/** Unwraps a data key; throws when the key, the archive's owner or any wrapped byte is not the original. */
export function unwrapProfileDataKey(input: { workspaceKey: Buffer; iv: Buffer; tag: Buffer; wrapped: Buffer; owner: ProfileDataKeyOwner }): Buffer {
  const aad = wrapAad(input.owner);
  try {
    const decipher = createDecipheriv("aes-256-gcm", input.workspaceKey, input.iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(input.tag);
    return Buffer.concat([decipher.update(input.wrapped), decipher.final()]);
  } catch (error) {
    throw new Error("The saved profile could not be opened: it was not saved for this environment, or it was changed.", { cause: error });
  }
}
