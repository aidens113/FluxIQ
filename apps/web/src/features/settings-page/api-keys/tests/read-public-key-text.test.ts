// A pasted public key becomes the route's base64url SPKI; private key text is refused before anything is sent.

import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { readPublicKeyText } from "../read-public-key-text";

const pair = generateKeyPairSync("ed25519");
const spki = pair.publicKey.export({ format: "der", type: "spki" }).toString("base64url");

describe("reading a pasted public key", () => {
  it("takes the PEM of owner.pub, with its line breaks, or the base64url form", () => {
    const pem = pair.publicKey.export({ format: "pem", type: "spki" }).toString();
    expect(readPublicKeyText(pem)).toEqual({ ok: true, publicKey: spki });
    expect(readPublicKeyText(`\n  ${pem.replace(/\n/gu, "\r\n")}  `)).toEqual({ ok: true, publicKey: spki });
    expect(readPublicKeyText(spki)).toEqual({ ok: true, publicKey: spki });
  });

  it("refuses private key text in either form, so the private half is never sent", () => {
    const pem = pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const oneLine = `fxkey1.${pair.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url")}`;
    for (const text of [pem, oneLine, `-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----`]) {
      const read = readPublicKeyText(text);
      expect(read.ok).toBe(false);
      expect(read.ok ? "" : read.reason).toContain("private key");
    }
  });

  it("refuses an empty paste, text that is not a key, and a key that is not Ed25519", () => {
    expect(readPublicKeyText("  ").ok).toBe(false);
    expect(readPublicKeyText("hello world").ok).toBe(false);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ format: "pem", type: "spki" }).toString();
    const read = readPublicKeyText(rsa);
    expect(read.ok ? "" : read.reason).toContain("not an Ed25519 public key");
  });
});
