// Which runs a project's index keeps listed: the newest, and every one that can still be gone on with, however old (t1131 finding 16).
import { describe, expect, it } from "vitest";
import { fluxNodeRunCanGoOn } from "../can-go-on.ts";
import { keptFluxNodeRuns } from "../kept-runs.ts";

const ids = (count: number): string[] => Array.from({ length: count }, (_, at) => `run-${at}`);

describe("the runs a project's index keeps", () => {
  it("t1131 finding 16: keeps a waiting run however many newer runs there are", () => {
    const runs = ids(12_000);
    const kept = keptFluxNodeRuns(runs, new Set(["run-3", "run-4000"]), "run-11999");
    expect(kept).toContain("run-3");
    expect(kept).toContain("run-4000");
    expect(kept).toContain("run-11999");
    expect(kept).toHaveLength(5_002);
    expect(kept.slice(-5_000)).toEqual(runs.slice(-5_000));
  });

  it("lists everything while it fits", () => {
    expect(keptFluxNodeRuns(ids(10), new Set(), "run-9")).toEqual(ids(10));
  });

  it("a run can be gone on with while it has no result or its result holds a resume handle", () => {
    expect(fluxNodeRunCanGoOn({ result: undefined })).toBe(true);
    expect(fluxNodeRunCanGoOn({ result: { resumeHandle: "h" } })).toBe(true);
    expect(fluxNodeRunCanGoOn({ result: {} })).toBe(false);
  });
});
