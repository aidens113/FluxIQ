import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { computeSignedText } from "../protocol/index.ts";
import type { ComputeSignaturePurpose } from "../protocol/index.ts";

/**
 * A host's Ed25519 key, on the host only. The private key is kept as PKCS#8 PEM in the host's state
 * volume and never leaves it; `publicKey` is the canonical base64url SPKI DER Core registers.
 */
export class ComputeHostKey {
  readonly publicKey: string;
  private readonly privateKey: KeyObject;

  private constructor(privateKey: KeyObject) {
    if (privateKey.asymmetricKeyType !== "ed25519") throw new TypeError("A compute host key is an Ed25519 key");
    this.privateKey = privateKey;
    this.publicKey = createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64url");
  }

  static generate(): ComputeHostKey {
    return new ComputeHostKey(generateKeyPairSync("ed25519").privateKey);
  }

  static fromPem(pem: string): ComputeHostKey {
    return new ComputeHostKey(createPrivateKey(pem));
  }

  toPem(): string {
    return this.privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  }

  /** A base64url signature over `computeSignedText(purpose, fields)`. */
  sign(purpose: ComputeSignaturePurpose, fields: readonly (string | number)[]): string {
    return sign(null, computeSignedText(purpose, fields), this.privateKey).toString("base64url");
  }
}
