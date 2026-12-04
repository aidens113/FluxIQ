import type { AutomationStudioFrameProgress } from "../progress/index.ts";
import type { AutomationStudioInvocationOptions } from "./invocation-options.ts";

/**
 * The progress of the frame that called this one, and the node it called it
 * from, so a loop whose pass is a call weighs what the child did (`../progress/`).
 * Nothing for a root frame, and for a handler's body, which is no node's call.
 */
export function automationStudioCallerProgress(invocation: AutomationStudioInvocationOptions | undefined): { progress: AutomationStudioFrameProgress; nodeId: string } | undefined {
  const frame = invocation?.frame;
  if (!frame?.parentInvocationId || !frame.callNodeId) return undefined;
  const progress = invocation?.run.lifecycle.frames.get(frame.parentInvocationId)?.progress;
  return progress ? { progress, nodeId: frame.callNodeId } : undefined;
}
