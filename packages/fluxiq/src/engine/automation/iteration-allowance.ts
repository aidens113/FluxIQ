import type { JsonValue } from "../../core/index.ts";
import { getAutomationNodeDefinition } from "../../components/automation/index.ts";
import type { AutomationStudioFlowNode } from "../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "./contracts.ts";
import type { AutomationStudioStepLoopContext } from "./step-loop/index.ts";

type Occurrence = { items: JsonValue[]; index: number; length: number };
type Active = Occurrence & { nodeId: string; visited: Set<string> };
const FOR_EACH = "builtin.control.for-each";
const REPEAT = "builtin.control.repeat";

/**
 * Steps in a row a run may take without getting anywhere before its step fails
 * and the Flow goes to repair: the user's rule (2026-10-02), "if it keeps looping
 * back to the same step and not progressing ENOUGH TIMES, it should count as
 * failed". It counts only steps since the run last progressed -- a node that
 * succeeded for the first time, or a For Each item it had not reached -- so a
 * Flow of any length, and a list of any length, runs whole. It was once the
 * whole run's ceiling, which cut a longer Flow short (t1131).
 */
export const AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS = 250;

/** Finite progress pays only for actual acyclic work; resets and repeated body visits do not mint steps. */
export class AutomationStudioIterationAllowance {
  private readonly occurrences = new Map<string, Occurrence>();
  private readonly active: Active[] = [];
  private readonly acted = new Set<string>();

  after(ctx: Pick<AutomationStudioStepLoopContext, "maxSteps" | "options" | "runState" | "step">, node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace): number {
    if (ctx.options.maxSteps !== undefined || attempt.status !== "succeeded") return ctx.maxSteps;
    const first = !this.acted.has(node.id);
    this.acted.add(node.id);
    const allowed = this.granted(ctx, node, attempt);
    // A credited For Each step is real progress too: it is never minted by a reset or a repeated visit (`granted`).
    const progressed = first || (node.definitionId !== REPEAT && allowed > ctx.maxSteps);
    return progressed ? Math.max(allowed, ctx.step + 1 + AUTOMATION_STUDIO_MAX_STEPS_WITHOUT_PROGRESS) : allowed;
  }

  private granted(ctx: Pick<AutomationStudioStepLoopContext, "maxSteps" | "runState">, node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace): number {
    if (node.definitionId === FOR_EACH) {
      const position = this.active.findIndex(entry => entry.nodeId === node.id);
      const parents = position < 0 ? this.active : this.active.slice(0, position);
      const state = ctx.runState.loops.get(node.id);
      if (attempt.route === "body" && state && Array.isArray(state.items) && Number.isSafeInteger(state.index) && state.index > 0 && state.index <= state.items.length) {
        const key = JSON.stringify([parents.map(entry => [entry.nodeId, entry.index]), node.id]);
        const prior = this.occurrences.get(key);
        if (!prior || prior.items === state.items && state.items.length === prior.length && state.index === prior.index + 1 && state.index <= prior.length) {
          this.occurrences.set(key, { items: state.items, index: state.index, length: state.items.length });
          this.active.splice(parents.length, this.active.length - parents.length, { nodeId: node.id, items: state.items, index: state.index, length: state.items.length, visited: new Set([node.id]) });
          return this.credit(ctx.maxSteps);
        }
        // A reset or new array under the same enclosing iteration is ordinary graph work.
        if (position >= 0) this.active.splice(position);
      } else if (attempt.route === "done" && position >= 0) {
        const completed = this.active[position]!;
        this.active.splice(position);
        if (completed.index === completed.length && completed.items.length === completed.length) return this.credit(ctx.maxSteps);
      }
    }
    const current = this.active.at(-1);
    if (current && !current.visited.has(node.id)) {
      current.visited.add(node.id);
      return this.credit(ctx.maxSteps);
    }
    if (node.definitionId !== REPEAT || attempt.route !== "body") return ctx.maxSteps;
    // Each Repeat pass grants its steps, however many passes a loop takes: no
    // ceiling on the run's steps ends it (t1131; it was 100,000). A pass that
    // gets nowhere is stopped by `./repeat-progress/`, not by running out.
    return ctx.maxSteps + this.repeatSteps(node);
  }

  private credit(maxSteps: number): number {
    return maxSteps + 1;
  }

  private repeatSteps(node: AutomationStudioFlowNode): number {
    const declared = getAutomationNodeDefinition(node.definitionId)?.parameters.find(parameter => parameter.id === "maxStepsPerIteration")?.defaultValue;
    for (const candidate of [node.parameterValues?.maxStepsPerIteration, declared]) if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 1) return Math.floor(candidate);
    return 1;
  }
}
