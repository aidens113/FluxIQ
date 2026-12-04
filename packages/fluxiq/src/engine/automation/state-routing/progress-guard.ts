import type { AutomationStudioProgressView } from "../progress/index.ts";

/**
 * How many times state routing may return the run to one node without the run
 * having made progress since the previous route there. The next return fails
 * the step and stops the run of the Flow, and says so: a page that keeps
 * sending the run back to the same step is a loop, not a recovery.
 *
 * It is the user's rule (2026-10-02): "if it keeps looping back to the same
 * step and not progressing ENOUGH TIMES, it should count as failed". It hands
 * the Flow to repair and never ends the task, and any progress starts it again.
 * What progress is is `../progress/`'s to say: a new item, a new row or a new
 * state, never a pass of a loop by itself.
 * Returns to a lifecycle checkpoint are judged by the same number
 * (`../step-loop/lifecycle/route-guard.ts`).
 */
export const AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT = 3;

/** The latest route taken to one place: the run's progress mark then, and how many returns in a row had been made without it moving. */
export type AutomationStudioRouteTaken = { mark: number; returns: number };

/** How many returns without progress in a row a route taken now, at `mark`, would be: none on the first route there or after any progress. */
export function automationStudioReturnsWithoutProgress(previous: AutomationStudioRouteTaken | undefined, mark: number): number {
  return previous !== undefined && previous.mark === mark ? previous.returns + 1 : 0;
}

/** Whether a route may be taken, or how many returns without progress it would have been. */
export type AutomationStudioStateRouteAdmission = { admitted: true } | { admitted: false; returns: number };

/** One run's record of where state routing has sent it. */
export type AutomationStudioStateRouteGuard = {
  /**
   * Records a route into `nodeId` taken now, or refuses it. A route taken with
   * no progress since the previous route into the same node is a return without
   * progress; the one past `AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT` is
   * refused. Any progress resets the count, and routes into different nodes are
   * counted apart.
   */
  admit(nodeId: string): AutomationStudioStateRouteAdmission;
  /**
   * Records a return to `nodeId` to show a control a later step found on the
   * page but not shown (`./reopen.ts`, t661), or refuses it: one such return per
   * node until the run makes progress, so a second return to the same opener
   * with nothing done since stops the run.
   */
  reopen(nodeId: string): boolean;
};

/** A fresh guard, one per run, over the run's progress (`../progress/`), which it tells of each route it admits. */
export function automationStudioStateRouteGuard(progress: AutomationStudioProgressView): AutomationStudioStateRouteGuard {
  const routes = new Map<string, AutomationStudioRouteTaken>();
  const reopened = new Map<string, number>();
  return {
    admit(nodeId) {
      const mark = progress.mark();
      const returns = automationStudioReturnsWithoutProgress(routes.get(nodeId), mark);
      if (returns > AUTOMATION_STUDIO_STATE_ROUTE_RETURN_LIMIT) return { admitted: false, returns };
      routes.set(nodeId, { mark, returns });
      progress.routed();
      return { admitted: true };
    },
    reopen(nodeId) {
      const mark = progress.mark();
      if (reopened.get(nodeId) === mark) return false;
      reopened.set(nodeId, mark);
      return true;
    }
  };
}
