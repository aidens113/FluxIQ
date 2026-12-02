// The attempt held before each call it sends to the target while a person holds it (`./open.ts`, header).

import { emitAutomationStudioActivityStatus } from "../../../../../runtime/activity/index.ts";
import type { AutomationStudioLlmEvidenceLoopInput } from "../../../../../runtime/llm/index.ts";
import type { AutomationStudioAnswerFirstAttemptRun } from "../attempt/index.ts";

type Execute = AutomationStudioLlmEvidenceLoopInput["executeTool"];
type Run = Pick<AutomationStudioAnswerFirstAttemptRun, "control" | "controlSteps" | "controlStopped">;

/** `execute`, held before each call while a person holds the attempt (header). `of` reads the attempt as it stands. */
export function automationStudioAnswerFirstRunControlGate(of: () => Run, execute: Execute): Execute {
  return (async (call) => {
    const run = of();
    run.controlSteps = (run.controlSteps ?? 0) + 1;
    const held = run.control?.checkpoint({ nodeId: call.callId, step: run.controlSteps });
    if (held) {
      emitAutomationStudioActivityStatus({ label: "Held for you", status: null, phase: "paused" });
      const outcome = await held;
      if (outcome.outcome === "stop") {
        run.controlStopped = true;
        throw new DOMException(outcome.message, "AbortError");
      }
      emitAutomationStudioActivityStatus({ label: "Carrying on", status: null, phase: "exploring" });
    }
    return await execute(call);
  }) as Execute;
}
