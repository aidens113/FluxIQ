// A key made in the browser is one the server registers and the SDK loads: its public half is the canonical
// base64url SPKI the route checks, and its private half is the SDK's `fxkey1.` PKCS#8 form of the same key.

import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeApiKeyPair } from "../make-api-key-pair";

describe("making an API key in the browser", () => {
  it("makes an Ed25519 pair whose halves match, in the forms the route and the SDK take", async () => {
    const pair = await makeApiKeyPair(webcrypto.subtle as unknown as SubtleCrypto);
    expect(pair).not.toBeNull();
    if (!pair) return;
    expect(pair.secret.startsWith("fxkey1.")).toBe(true);
    const privateKey = createPrivateKey({ key: Buffer.from(pair.secret.slice("fxkey1.".length), "base64url"), format: "der", type: "pkcs8" });
    expect(privateKey.asymmetricKeyType).toBe("ed25519");
    const der = Buffer.from(pair.publicKey, "base64url");
    const publicKey = createPublicKey({ key: der, format: "der", type: "spki" });
    // The route refuses anything but the canonical re-export of the key.
    expect(publicKey.export({ format: "der", type: "spki" }).toString("base64url")).toBe(pair.publicKey);
    expect(createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64url")).toBe(pair.publicKey);
    const message = Buffer.from("proof");
    expect(verify(null, message, publicKey, sign(null, message, privateKey))).toBe(true);
    expect(`fxk_${createHash("sha256").update(der).digest("base64url").slice(0, 26)}`).toMatch(/^fxk_[A-Za-z0-9_-]{26}$/u);
  });

  it("makes a different key every time", async () => {
    const subtle = webcrypto.subtle as unknown as SubtleCrypto;
    const [one, two] = await Promise.all([makeApiKeyPair(subtle), makeApiKeyPair(subtle)]);
    expect(one?.publicKey).not.toBe(two?.publicKey);
  });

  it("answers null where the browser has no Web Crypto or no Ed25519", async () => {
    const noEd25519 = { generateKey: async () => { throw new DOMException("Unrecognized name", "NotSupportedError"); } } as unknown as SubtleCrypto;
    expect(await makeApiKeyPair(noEd25519)).toBeNull();
  });
});
