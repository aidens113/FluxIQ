// The build's cancellation as one attempt reads it, with the service's closing signal in it (`./close.ts`). An attempt
// reads every stop through its cancellation: its rounds and model calls, its waits on a person or a silent service, its
// saved Flow's run and its tool calls. So a closing service is heard everywhere a Stop is, with no line of its own in
// each. What the attempt then does differs from a Stop: it writes no ending (`../attempt/run-attempt.ts`).

import type { AutomationStudioBuildCancellation } from "../../flow-bootstrap-commands/index.ts";

type Cancellation = Pick<AutomationStudioBuildCancellation, "signal" | "tool" | "checkpoint">;

/** `cancellation`, aborted also when `closing` is (header). */
export function automationStudioTaskAttemptClosingCancellation(cancellation: Cancellation, closing: AbortSignal): Cancellation {
  // One combined signal per build signal, so asking again hands back the same one.
  let combined: { build: AbortSignal; signal: AbortSignal } | undefined;
  const signal = (): AbortSignal => {
    const build = cancellation.signal();
    if (!build) return closing;
    if (combined?.build !== build) combined = { build, signal: AbortSignal.any([build, closing]) };
    return combined.signal;
  };
  const checkpoint = (): void => {
    if (closing.aborted) throw closing.reason;
    cancellation.checkpoint();
  };
  // A call is refused unsent once the service is closing, and told the closing signal. It is not let go here: the call
  // to the target inside it is (`../attempt/run-attempt.ts`), so its act gate has settled it before this returns.
  return {
    signal,
    checkpoint,
    tool: (execute) => cancellation.tool(async (call) => {
      checkpoint();
      const answer = await execute({ ...call, signal: call.signal ? AbortSignal.any([call.signal, closing]) : closing });
      checkpoint();
      return answer;
    })
  };
}
