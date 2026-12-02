import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { keySessionActorId, readKeySessionActorId } from "../index.ts";

const KEY_ID = "fxk_ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const TOKEN = `fxs1.${randomBytes(32).toString("base64url")}`;

describe("a key session's actor session", () => {
  it("names the key and the session's digest, never its bearer, and reads back to the same reference", () => {
    const actor = keySessionActorId({ keyId: KEY_ID, token: TOKEN });
    const digest = createHash("sha256").update(TOKEN, "utf8").digest("hex");
    expect(actor).toBe(`key-session:${KEY_ID}:${digest}`);
    expect(actor).not.toContain(TOKEN.slice(5));
    expect(readKeySessionActorId(actor)).toEqual({ keyId: KEY_ID, sessionRef: digest });
  });

  it("refuses to name a session from anything but a well-formed bearer and key id", () => {
    for (const token of ["", "fxs1.AA", `Bearer ${TOKEN}`, TOKEN.slice(5)]) expect(() => keySessionActorId({ keyId: KEY_ID, token })).toThrow();
    for (const keyId of ["", "fxk_short", `${KEY_ID}:x`, "key-a"]) expect(() => keySessionActorId({ keyId, token: TOKEN })).toThrow();
  });

  it("is null for a panel session or a paired client, and a malformed key session is refused rather than read as another kind", () => {
    expect(readKeySessionActorId("panel-session-1")).toBeNull();
    expect(readKeySessionActorId("client-gateway:abc")).toBeNull();
    const digest = "a".repeat(64);
    for (const bad of ["key-session:", `key-session:${KEY_ID}`, `key-session:${KEY_ID}:${"A".repeat(64)}`, `key-session:key-a:${digest}`, `key-session:${KEY_ID}:${digest}:extra`]) {
      expect(() => readKeySessionActorId(bad)).toThrow(TypeError);
    }
  });
});
