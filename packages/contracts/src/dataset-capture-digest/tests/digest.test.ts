import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createAutomationStudioDatasetCaptureDigest } from "../digest.ts";

it.each([
  ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
  ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
  ["The quick brown fox jumps over the lazy dog", "d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592"]
])("matches the SHA-256 known vector for %j", (text, expected) => {
  const digest = createAutomationStudioDatasetCaptureDigest();
  digest.update(new TextEncoder().encode(text));
  expect(digest.digestHex()).toBe(expected);
});

it("matches the million-a vector while consuming one thousand bounded parts", () => {
  const digest = createAutomationStudioDatasetCaptureDigest();
  const part = new TextEncoder().encode("a".repeat(1_000));
  for (let index = 0; index < 1_000; index += 1) digest.update(part);
  expect(digest.digestHex()).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
});

it("is equivalent across byte, block and Unicode splits without requiring WebCrypto", () => {
  const bytes = new TextEncoder().encode("世🙂é".repeat(16_000));
  const expected = createHash("sha256").update(bytes).digest("hex");
  vi.stubGlobal("crypto", undefined);
  try {
    for (const size of [1, 7, 64, 4_093, 16_384]) {
      const digest = createAutomationStudioDatasetCaptureDigest();
      for (let offset = 0; offset < bytes.byteLength; offset += size) digest.update(bytes.subarray(offset, offset + size));
      expect(digest.digestHex()).toBe(expected);
    }
  } finally { vi.unstubAllGlobals(); }
});

it("keeps independent state, permits digest retries and refuses writes after finalization", () => {
  const first = createAutomationStudioDatasetCaptureDigest();
  const other = createAutomationStudioDatasetCaptureDigest();
  const bytes = new TextEncoder().encode("abc");
  first.update(bytes);
  bytes.fill(0);
  const result = first.digestHex();
  expect(result).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(first.digestHex()).toBe(result);
  expect(() => first.update(new Uint8Array())).toThrow("capture.digest_finalized");
  expect(() => other.update("not bytes" as unknown as Uint8Array)).toThrow("capture.invalid_digest_bytes");
  expect(other.digestHex()).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
