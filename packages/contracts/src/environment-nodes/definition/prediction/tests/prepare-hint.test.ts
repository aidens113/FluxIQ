import { describe, expect, it } from "vitest";
import { environmentNodeKeyDigest } from "../../../key-digest.ts";
import { environmentPrepareHintSchema } from "../index.ts";

const VALID_HINT = {
  hintId: "hint_1",
  taskId: "task-alpha",
  predictedAction: "env.focus",
  targetIdentityDigests: [environmentNodeKeyDigest(["env", "item", "1"]), "a".repeat(64)],
  params: { index: 0, label: "first" },
  confidence: 0.72,
  matchTier: "coarse",
  expiresAtMs: 1_800_000_000_000
};

describe("environmentPrepareHintSchema", () => {
  it("accepts a valid hint with base32 or hex identity digests and optional params", () => {
    expect(environmentPrepareHintSchema.safeParse(VALID_HINT).success).toBe(true);
    const { params: _params, ...withoutParams } = VALID_HINT;
    expect(environmentPrepareHintSchema.safeParse(withoutParams).success).toBe(true);
  });

  it("rejects out-of-range confidence, invalid match tier, empty identifiers, non-JSON params, and unknown keys", () => {
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, confidence: -0.01 }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, confidence: 1.01 }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, confidence: Number.NaN }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, matchTier: "raw" }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, taskId: "" }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, predictedAction: "" }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, targetIdentityDigests: [""] }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, params: { bad: undefined } }).success).toBe(false);
    expect(environmentPrepareHintSchema.safeParse({ ...VALID_HINT, extra: true }).success).toBe(false);
  });
});
