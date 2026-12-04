// A run as the host knows it: the id its attempts are given to the host under,
// and the one notice that it has ended (t1131 finding 21).

import type { AutomationStudioHostRunScope, AutomationStudioHostRuntimeBoundary } from "../../../runtime/automation-host/index.ts";
import type { AutomationStudioInvocationFrame } from "./invocation-frame.ts";
import type { AutomationStudioInvocationOptions, AutomationStudioRunFrames } from "./invocation-options.ts";

/**
 * A run's host scope, from the frame that begins it to the frame's end.
 *
 * A run begins with the first frame it executes and ends with that frame. What
 * a nested frame left running behind it has no run any more, so the host is
 * asked nothing about it and never begins to hold a run nothing would end.
 */
export class AutomationStudioHostRun {
  /** The scope an attempt of this invocation is given to the host under; none outside a run or after its end. */
  static scope(invocation: AutomationStudioInvocationOptions | undefined): AutomationStudioHostRunScope | undefined {
    return invocation?.run.root ? { runId: invocation.run.runId, invocationId: invocation.frame.invocationId } : undefined;
  }

  /** `frame` starts executing; answers whether it is the run's root. */
  static begins(run: AutomationStudioRunFrames, frame: AutomationStudioInvocationFrame): boolean {
    if (run.root) return false;
    run.root = frame;
    return true;
  }

  /** The root frame is over, however it ended: the host is told, once. */
  static ended(run: AutomationStudioRunFrames, host: AutomationStudioHostRuntimeBoundary | undefined): void {
    run.root = undefined;
    try {
      host?.runEnded?.({ runId: run.runId });
    } catch {
      // best-effort: a host that could not let go of what it held changes nothing about a run that is over.
    }
  }
}
