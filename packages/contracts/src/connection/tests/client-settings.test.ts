// The client settings layer (I-7): two optional switches, nothing else.
import { describe, expect, it } from "vitest";
import { fluxIQClientSettingsSchema } from "../index.ts";

describe("fluxIQClientSettingsSchema", () => {
  it("takes either switch, both, or neither", () => {
    for (const settings of [{}, { recordings: false }, { offlineEngine: true }, { recordings: true, offlineEngine: false }]) {
      expect(fluxIQClientSettingsSchema.safeParse(settings).success, JSON.stringify(settings)).toBe(true);
    }
  });

  it("refuses anything that is not a boolean switch it knows", () => {
    expect(fluxIQClientSettingsSchema.safeParse({ recordings: "off" }).success).toBe(false);
    expect(fluxIQClientSettingsSchema.safeParse({ humanness: 50 }).success).toBe(false);
  });
});
