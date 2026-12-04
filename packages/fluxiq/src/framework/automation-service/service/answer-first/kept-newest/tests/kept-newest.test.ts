import { describe, expect, it } from "vitest";
import { automationStudioAnswerFirstKeptNewest } from "../index.ts";

describe("automationStudioAnswerFirstKeptNewest", () => {
  it("t1131 finding 16: keeps the newest ended entries and every one that can still be gone on with, in order", () => {
    const entries = Array.from({ length: 5_000 }, (_, at) => ({ at, open: at % 1_000 === 0 }));
    const kept = automationStudioAnswerFirstKeptNewest(entries, 10, (entry) => entry.open);
    expect(kept.filter((entry) => entry.open).map((entry) => entry.at)).toEqual([0, 1_000, 2_000, 3_000, 4_000]);
    expect(kept.filter((entry) => !entry.open).map((entry) => entry.at)).toEqual(Array.from({ length: 10 }, (_, at) => 4_990 + at));
    expect(kept.map((entry) => entry.at)).toEqual(kept.map((entry) => entry.at).sort((one, other) => one - other));
  });

  it("keeps everything where there are no more ended entries than it keeps", () => {
    expect(automationStudioAnswerFirstKeptNewest([{ at: 1 }, { at: 2 }, { at: 3 }], 3, () => false)).toHaveLength(3);
  });
});
