// Every evidence loop runs as a run (`../../run-end/`): what a domain asked for
// at the run's end is called once the outermost loop settles, and a loop run
// inside another loop joins its run.

import { describe, expect, it, vi } from "vitest";
import type { AutomationStudioLlmEvidenceLoopResult } from "../../evidence-loop/index.ts";
import type { AutomationStudioLlmEvidenceLoopInput } from "../../loop-configuration.ts";
import { automationStudioLlmAtRunEnd } from "../../run-end/index.ts";
import { automationStudioLlmEvidenceLoopInAttempt } from "../index.ts";

const input = { tools: [], decide: vi.fn(), executeTool: vi.fn(), maxIterations: 1, maxToolCalls: 1, dryRun: false } as unknown as AutomationStudioLlmEvidenceLoopInput;
const result = { status: "completed" } as unknown as AutomationStudioLlmEvidenceLoopResult;

describe("an evidence loop's run", () => {
  it("calls what a domain asked for at the run's end once the loop has returned", async () => {
    const end = vi.fn();
    const answered = await automationStudioLlmEvidenceLoopInAttempt(input, async () => {
      expect(automationStudioLlmAtRunEnd({}, "flow", end)).toBe("registered");
      expect(end).not.toHaveBeenCalled();
      return result;
    });
    expect(answered).toBe(result);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("joins a loop run inside a loop to the outer loop's run", async () => {
    const end = vi.fn();
    await automationStudioLlmEvidenceLoopInAttempt(input, async () => {
      await automationStudioLlmEvidenceLoopInAttempt(input, async () => {
        automationStudioLlmAtRunEnd({}, "flow", end);
        return result;
      });
      expect(end).not.toHaveBeenCalled();
      return result;
    });
    expect(end).toHaveBeenCalledTimes(1);
  });
});
