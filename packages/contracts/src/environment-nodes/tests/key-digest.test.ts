import { describe, expect, it } from "vitest";
import { ENVIRONMENT_NODE_COMPARES, environmentNodeKeyDigest } from "../index.ts";

describe("environmentNodeKeyDigest", () => {
  it("is stable", () => {
    expect(environmentNodeKeyDigest(["ledger", "row"])).toBe(environmentNodeKeyDigest(["ledger", "row"]));
    expect(environmentNodeKeyDigest(["ledger", "row"])).toBe("o5e6n2ba2p3fkvvbgm2f6c3yjriyebvvuvugxwetwtu3qqiyktba");
  });

  it("tells part boundaries apart", () => {
    expect(environmentNodeKeyDigest(["ab", "c"])).not.toBe(environmentNodeKeyDigest(["a", "bc"]));
  });

  it("uses only the base32 alphabet, unpadded", () => {
    expect(environmentNodeKeyDigest(["kitchen panel", "café"])).toMatch(/^[a-z2-7]{52}$/);
  });

  it("lists the seven compares in order", () => {
    expect(ENVIRONMENT_NODE_COMPARES).toEqual(["exact", "loose", "text", "path", "set", "pairs", "bounds"]);
  });
});
