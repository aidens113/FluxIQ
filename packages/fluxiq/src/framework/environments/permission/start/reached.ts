import { automationStudioEvidenceBuildScope, automationStudioLlmAtRunEnd } from "../../../../runtime/llm/index.ts";

/** The builds of each owner that reached their start, held until the run each is in ends. */
const reached = new WeakMap<object, Set<string>>();

/**
 * Whether the build the current call belongs to has reached its start, and
 * noting that it has. A build is one run's: what is noted goes when that run
 * ends (`automationStudioLlmAtRunEnd`), and outside every run nothing is kept.
 * `owner` is what the environment keeps for its runs, so two environments never
 * share a note.
 */
export const environmentStartReached = Object.freeze({
  is(owner: object, scope: { projectId: string; flowId: string }): boolean {
    return reached.get(owner)?.has(keyOf(scope)) === true;
  },
  note(owner: object, scope: { projectId: string; flowId: string }): void {
    const key = keyOf(scope);
    if (automationStudioLlmAtRunEnd(owner, `start:${key}`, () => { reached.get(owner)?.delete(key); }) === "outside") return;
    reached.set(owner, (reached.get(owner) ?? new Set<string>()).add(key));
  }
});

function keyOf({ projectId, flowId }: { projectId: string; flowId: string }): string {
  const build = automationStudioEvidenceBuildScope();
  return JSON.stringify([projectId, flowId, build?.buildId ?? "", build?.callScope ?? ""]);
}
