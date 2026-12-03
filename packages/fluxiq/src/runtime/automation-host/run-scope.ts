/**
 * Which run an attempt belongs to, and which invocation of a graph within it.
 *
 * `runId` is Core's own id for one execution of a Flow: every invocation nested
 * in it -- a called Flow, a called Subflow, a handler body -- carries the root's,
 * and two executions never share one, however alike their attempts' ids are. A
 * host keeps what it holds for a run under it, and lets it go when Core says the
 * run has ended (`AutomationStudioHostRuntimeBoundary.runEnded`).
 *
 * `invocationId` is unique within the run, and the attempts of one invocation
 * follow one another: when one begins, the one before it in that invocation is
 * over, and so is every invocation that was begun inside it.
 */
export type AutomationStudioHostRunScope = {
  runId: string;
  invocationId: string;
};
