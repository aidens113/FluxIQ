import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ENVIRONMENT_NODE_COMPARES, environmentNodeKeyDigest } from "../index.ts";

const KEY = new Uint8Array(Array.from({ length: 32 }, (_, index) => index + 1));
const OTHER_KEY = new Uint8Array(Array.from({ length: 32 }, (_, index) => 200 - index));

describe("environmentNodeKeyDigest", () => {
  it("is stable", () => {
    expect(environmentNodeKeyDigest(["ledger", "row"])).toBe(environmentNodeKeyDigest(["ledger", "row"]));
    expect(environmentNodeKeyDigest(["ledger", "row"])).toBe("o5e6n2ba2p3fkvvbgm2f6c3yjriyebvvuvugxwetwtu3qqiyktba");
  });

  it("tells part boundaries apart", () => {
    expect(environmentNodeKeyDigest(["ab", "c"])).not.toBe(environmentNodeKeyDigest(["a", "bc"]));
    expect(environmentNodeKeyDigest(["ab", "c"], KEY)).not.toBe(environmentNodeKeyDigest(["a", "bc"], KEY));
  });

  it("uses only the base32 alphabet, unpadded", () => {
    expect(environmentNodeKeyDigest(["kitchen panel", "café"])).toMatch(/^[a-z2-7]{52}$/);
    expect(environmentNodeKeyDigest(["kitchen panel", "café"], KEY)).toMatch(/^[a-z2-7]{52}$/);
  });

  it("with a key, is HMAC-SHA256 under that key over the same length-prefixed parts", () => {
    const parts = ["kiosk", "s:pay", "n:4821"];
    expect(environmentNodeKeyDigest(parts, KEY)).toBe(base32(createHmac("sha256", KEY).update(framed(parts)).digest()));
    expect(environmentNodeKeyDigest(parts, KEY)).toBe(environmentNodeKeyDigest(parts, KEY));
  });

  it("with a key, differs from the unkeyed digest and from the digest under another key", () => {
    const parts = ["kiosk", "s:pay", "n:4821"];
    const keyed = environmentNodeKeyDigest(parts, KEY);
    expect(keyed).not.toBe(environmentNodeKeyDigest(parts));
    expect(keyed).not.toBe(environmentNodeKeyDigest(parts, OTHER_KEY));
  });

  it("refuses a key shorter than 32 bytes", () => {
    expect(() => environmentNodeKeyDigest(["kiosk"], new Uint8Array(16))).toThrow(/32 bytes/u);
  });

  it("lists the seven compares in order", () => {
    expect(ENVIRONMENT_NODE_COMPARES).toEqual(["exact", "loose", "text", "path", "set", "pairs", "bounds"]);
  });
});

/** Each part as a 32-bit big-endian byte length, then its UTF-8 bytes. */
function framed(parts: readonly string[]): Buffer {
  return Buffer.concat(parts.flatMap((part) => {
    const bytes = Buffer.from(part, "utf8");
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    return [length, bytes];
  }));
}

/** Lowercase unpadded RFC 4648 base32. */
function base32(bytes: Uint8Array): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  let text = "";
  for (let at = 0; at < bits.length; at += 5) text += alphabet[Number.parseInt(bits.slice(at, at + 5).padEnd(5, "0"), 2)];
  return text;
}
