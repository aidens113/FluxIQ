// An environment machine's client token: the same for the same deployment,
// environment and generation, different otherwise, within EC2's 64 characters.

import { describe, expect, it } from "vitest";
import { vmClientToken } from "../index.ts";

describe("vmClientToken", () => {
  it("derives the same token from the same inputs and a different one from any other", () => {
    const token = vmClientToken("fluxiq-prod", "env-1", 0);
    expect(token).toBe(vmClientToken("fluxiq-prod", "env-1", 0));
    expect(token).toMatch(/^fxvm-[0-9a-f]{48}$/u);
    expect(token.length).toBeLessThanOrEqual(64);
    const others = [vmClientToken("fluxiq-prod", "env-1", 1), vmClientToken("fluxiq-prod", "env-2", 0), vmClientToken("fluxiq-test", "env-1", 0)];
    expect(new Set([token, ...others]).size).toBe(4);
  });

  it("refuses an id that is not an environment's and a generation that is not one", () => {
    expect(() => vmClientToken("fluxiq-prod", "../escape", 0)).toThrow(TypeError);
    expect(() => vmClientToken("fluxiq-prod", "env-1", -1)).toThrow(TypeError);
    expect(() => vmClientToken("fluxiq-prod", "env-1", 1.5)).toThrow(TypeError);
  });
});
