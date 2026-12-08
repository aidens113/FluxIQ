import { describe, expect, it } from "vitest";
import { handOffSignatureHeader, verifyHandOffSignature } from "../index.ts";

const SECRET = "test-only-signing-secret";
const NOW_MS = 1_800_000_000_000;
const BODY = JSON.stringify({ outcome: "resolved" });

describe("the hand-off signature", () => {
  it("verifies what it signed", () => {
    const header = handOffSignatureHeader(SECRET, NOW_MS / 1000, BODY);
    expect(header).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/u);
    expect(verifyHandOffSignature(SECRET, header, BODY, NOW_MS)).toBe(true);
  });

  it("refuses another body, another secret, or no header", () => {
    const header = handOffSignatureHeader(SECRET, NOW_MS / 1000, BODY);
    expect(verifyHandOffSignature(SECRET, header, `${BODY} `, NOW_MS)).toBe(false);
    expect(verifyHandOffSignature("another-secret", header, BODY, NOW_MS)).toBe(false);
    expect(verifyHandOffSignature(SECRET, null, BODY, NOW_MS)).toBe(false);
    expect(verifyHandOffSignature(SECRET, "v1=abc", BODY, NOW_MS)).toBe(false);
  });

  it("accepts five minutes of skew either way and no more", () => {
    const seconds = NOW_MS / 1000;
    expect(verifyHandOffSignature(SECRET, handOffSignatureHeader(SECRET, seconds - 300, BODY), BODY, NOW_MS)).toBe(true);
    expect(verifyHandOffSignature(SECRET, handOffSignatureHeader(SECRET, seconds + 300, BODY), BODY, NOW_MS)).toBe(true);
    expect(verifyHandOffSignature(SECRET, handOffSignatureHeader(SECRET, seconds - 301, BODY), BODY, NOW_MS)).toBe(false);
    expect(verifyHandOffSignature(SECRET, handOffSignatureHeader(SECRET, seconds + 301, BODY), BODY, NOW_MS)).toBe(false);
  });

  it("accepts any one matching v1, so a sender can rotate", () => {
    const good = handOffSignatureHeader(SECRET, NOW_MS / 1000, BODY);
    const stale = handOffSignatureHeader("old-secret", NOW_MS / 1000, BODY);
    expect(verifyHandOffSignature(SECRET, `${stale},${good.split(",")[1]}`, BODY, NOW_MS)).toBe(true);
  });
});
