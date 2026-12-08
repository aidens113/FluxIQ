import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { SecretKeyHostProtection, SecretKeyProtectionContext } from "../../custody/index.ts";
import type { ComputeSealedSecret } from "../model/index.ts";

/** The keyring context of one sealed compute secret: it opens only as that record in that store. */
function context(storeId: string, recordId: string): SecretKeyProtectionContext {
  const sealDigest = createHash("sha256").update(JSON.stringify(["fluxiq.compute.secret.v1", storeId, recordId]), "utf8").digest("hex");
  return { storeId, ownerUserId: "install", recordId, sealDigest };
}

/** Encrypts `plaintext` under a fresh data key that the install's keyring seals; the record id is authenticated data. */
async function seal(protection: SecretKeyHostProtection, input: { storeId: string; recordId: string; plaintext: Buffer }): Promise<ComputeSealedSecret> {
  const dataKey = randomBytes(32);
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", dataKey, iv);
    cipher.setAAD(Buffer.from(input.recordId, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(input.plaintext), cipher.final()]);
    const sealed = await protection.seal({ context: context(input.storeId, input.recordId), dataKey });
    return { dataKey: sealed, ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
  } finally {
    dataKey.fill(0);
  }
}

/** Opens a sealed secret of exactly this record; any change to it or its context fails. The caller zeroes the answer. */
async function open(protection: SecretKeyHostProtection, input: { storeId: string; recordId: string; sealed: ComputeSealedSecret }): Promise<Buffer> {
  const dataKey = await protection.open({ context: context(input.storeId, input.recordId), sealed: input.sealed.dataKey });
  try {
    const decipher = createDecipheriv("aes-256-gcm", dataKey, Buffer.from(input.sealed.iv, "base64"));
    decipher.setAAD(Buffer.from(input.recordId, "utf8"));
    decipher.setAuthTag(Buffer.from(input.sealed.tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(input.sealed.ciphertext, "base64")), decipher.final()]);
  } finally {
    dataKey.fill(0);
  }
}

/** Secrets compute keeps (a cloud account's access key, the install's tag secret), sealed by the install keyring. */
export const computeSealedSecrets = Object.freeze({ seal, open });
