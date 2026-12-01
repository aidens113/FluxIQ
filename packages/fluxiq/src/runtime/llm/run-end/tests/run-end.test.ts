// A run is the outermost evidence loop in an async chain: what is asked for at
// its end is called once when it settles, a run inside a run joins it, two runs
// at once keep apart, and a request outside every run is answered as such.

import { describe, expect, it, vi } from "vitest";
import { automationStudioLlmAtRunEnd, automationStudioLlmWithinRun } from "../index.ts";

describe("a run's end", () => {
  it("calls each end once when the run returns, and never before", async () => {
    const owner = {};
    const end = vi.fn();
    const answer = await automationStudioLlmWithinRun(async () => {
      expect(automationStudioLlmAtRunEnd(owner, "a", end)).toBe("registered");
      expect(automationStudioLlmAtRunEnd(owner, "a", vi.fn())).toBe("held");
      await Promise.resolve();
      expect(end).not.toHaveBeenCalled();
      return 7;
    });
    expect(answer).toBe(7);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("calls each end when the run throws, and keeps the run's own error", async () => {
    const end = vi.fn();
    await expect(automationStudioLlmWithinRun(async () => {
      automationStudioLlmAtRunEnd({}, "a", end);
      throw new Error("round failed");
    })).rejects.toThrow("round failed");
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("joins a run started inside a run, so only the outer run's end calls anything", async () => {
    const end = vi.fn();
    await automationStudioLlmWithinRun(async () => {
      await automationStudioLlmWithinRun(async () => {
        automationStudioLlmAtRunEnd({}, "inner", end);
      });
      expect(end).not.toHaveBeenCalled();
    });
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("keeps two runs at once apart: each calls only what was asked in it", async () => {
    const owner = {};
    const first = vi.fn();
    const second = vi.fn();
    let letFirstEnd = () => {};
    const firstMayEnd = new Promise<void>((resolve) => {
      letFirstEnd = resolve;
    });
    const running = automationStudioLlmWithinRun(async () => {
      automationStudioLlmAtRunEnd(owner, "flow", first);
      await firstMayEnd;
    });
    await automationStudioLlmWithinRun(async () => {
      expect(automationStudioLlmAtRunEnd(owner, "flow", second)).toBe("registered");
    });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
    letFirstEnd();
    await running;
    expect(first).toHaveBeenCalledTimes(1);
  });

  it("answers outside when no run is open, and after the run has ended", async () => {
    expect(automationStudioLlmAtRunEnd({}, "a", vi.fn())).toBe("outside");
    let late: Promise<string> | undefined;
    let letLateAsk = () => {};
    const asked = new Promise<void>((resolve) => {
      letLateAsk = resolve;
    });
    await automationStudioLlmWithinRun(async () => {
      late = asked.then(() => automationStudioLlmAtRunEnd({}, "late", vi.fn()));
    });
    letLateAsk();
    expect(await late).toBe("outside");
  });

  it("calls every end even when one throws, then throws that error", async () => {
    const after = vi.fn();
    await expect(automationStudioLlmWithinRun(async () => {
      automationStudioLlmAtRunEnd({}, "a", () => {
        throw new Error("release failed");
      });
      automationStudioLlmAtRunEnd({}, "b", after);
    })).rejects.toThrow("release failed");
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("never lets an end's error replace the run's own: both are reported, the run's first", async () => {
    const own = new Error("the run's own failure");
    const release = new Error("release failed");
    let caught: unknown;
    try {
      await automationStudioLlmWithinRun(async () => {
        automationStudioLlmAtRunEnd({}, "a", () => {
          throw release;
        });
        throw own;
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([own, release]);
    expect((caught as AggregateError).message).toContain("the run's own failure");
  });
});
