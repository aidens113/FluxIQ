import { describe, expect, it } from "vitest";
import { ENVIRONMENT_NODE_IDENTITY_DEFAULTS } from "../defaults.ts";

describe("ENVIRONMENT_NODE_IDENTITY_DEFAULTS", () => {
  it("carries the downstream resolver's floor and margin", () => {
    expect(ENVIRONMENT_NODE_IDENTITY_DEFAULTS).toEqual({ sameNodeAt: 0.35, ambiguousWithin: 0.2 });
  });
});
