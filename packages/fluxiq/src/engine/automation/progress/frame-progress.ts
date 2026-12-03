// The progress of one frame of a run (`./index.ts`), kept on its run state from
// its first step to its last and told of each attempt once, as it settles.
//
// What counts for the frame's steps and for the run being sent back to a place:
//
// - a node that succeeded for the first time;
// - a For Each item the loop had not reached: an item is its own fields, which
//   of the equal ones in its list it is, and the items of the list loops around
//   it, so a list read again after a route back has nothing new in it up to the
//   rows it had not reached, and an inner list starts anew on each outer item;
// - a row the frame had not stored;
// - in a Repeat's or a Loop's body, a step that progressed for that loop
//   (`./loop-progress.ts`). A pass that merely began is nothing.
//
// A loop is kept by where it stands in the list loops around it, so one entered
// again on the same item goes on with what it has already seen, and one entered
// on an outer list's next item is another round of the work. What a called
// child's steps show counts for the loops of the frame that called it, whose
// pass they are.
//
// The steps a run may take without progress (`./max-steps-without-progress.ts`)
// also leave alone the body of an item it has just reached, whatever its length,
// and every node and item walked again after an admitted route back
// (`routed`): how often the run may be sent back is the route guards' to say.

import type { JsonValue } from "../../../core/index.ts";
import { getAutomationNodeDefinition, type AutomationNodeIterationState } from "../../../components/automation/index.ts";
import type { AutomationStudioFlowDocument, AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "../contracts.ts";
import { automationStudioProgressDigest } from "./digest.ts";
import { automationStudioGraphLoops, type AutomationStudioGraphLoop } from "./graph-loops.ts";
import { AutomationStudioLoopProgress, type AutomationStudioPassStep } from "./loop-progress.ts";
import { automationStudioRowFieldIsMinted } from "./minted-field.ts";
import { automationStudioStateDigest } from "./state-digest.ts";

const FOR_EACH = "builtin.control.for-each";
const REPEAT = "builtin.control.repeat";
const LOOP = "builtin.control.loop";
const HEADS: ReadonlySet<string> = new Set([FOR_EACH, REPEAT, LOOP]);

/** What a route guard reads of a frame's progress, and tells it. */
export type AutomationStudioProgressView = {
  /** How far the frame has got: a number that only grows, and stands still while nothing new is done. */
  mark(): number;
  /** The run was sent back to a place in this frame. */
  routed(): void;
};

/** What one settled attempt came to. */
export type AutomationStudioStepProgress = {
  /** Whether the run has got further, so its steps without progress begin again. */
  moved: boolean;
  /** The steps the attempt's loop asks for the pass it begins, when the pass before it earned them. */
  stepsForPass: number;
  /** How many passes in a row of the Repeat beginning a pass here made no progress. */
  stillPasses: number;
};

type Graph = Pick<AutomationStudioFlowDocument, "nodes" | "edges">;
type ListPlace = { key: string; items: readonly JsonValue[]; index: number; equal: Map<string, number> };

export class AutomationStudioFrameProgress implements AutomationStudioProgressView {
  private events = 0;
  private readonly acted = new Set<string>();
  private readonly visited = new Set<string>();
  private readonly reached = new Set<string>();
  private readonly rows = new Set<string>();
  private readonly loops = new Map<string, AutomationStudioLoopProgress>();
  private readonly places = new Map<string, ListPlace>();
  private credited = new Set<string>();
  private graph: Graph | undefined;
  private lists: readonly AutomationStudioGraphLoop[] = [];
  private repeats: readonly AutomationStudioGraphLoop[] = [];
  /** What a called child's steps have come to since the frame's last attempt settled. */
  private movedInside = false;

  /** `caller` is the frame that called this one, and the node it called it from. */
  constructor(private readonly caller?: { progress: AutomationStudioFrameProgress; nodeId: string } | undefined) {}

  mark(): number {
    return this.events;
  }

  routed(): void {
    this.credited = new Set();
  }

  /** The graph the frame runs now, which an in-run repair may replace. */
  runs(graph: Graph): void {
    if (this.graph === graph) return;
    this.graph = graph;
    const loops = automationStudioGraphLoops(graph, HEADS);
    this.lists = loops.filter((loop) => loop.definitionId === FOR_EACH);
    this.repeats = loops.filter((loop) => loop.definitionId !== FOR_EACH);
  }

  /** One attempt of the frame, settled; `iteration` is the place its node keeps in a list. */
  settled(node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace, iteration: AutomationNodeIterationState | undefined): AutomationStudioStepProgress {
    let moved = this.movedInside;
    this.movedInside = false;
    if (attempt.status === "succeeded") {
      if (!attempt.skipped && !this.acted.has(node.id)) {
        this.acted.add(node.id);
        this.events += 1;
      }
      if (this.credit(`node ${node.id}`)) moved = true;
    }
    if (node.definitionId === FOR_EACH && this.listArrived(node, attempt, iteration)) moved = true;
    const item = attempt.status === "succeeded" ? this.itemOf(node.id) : "";
    if (item && this.credit(`${item} ${node.id}`)) moved = true;
    if (this.weighed(node.id, storedBy(attempt), () => statesOf(attempt))) moved = true;
    if (attempt.status === "succeeded") this.visited.add(node.id);
    const pass = this.passBegins(node, attempt);
    return { moved: moved || pass.earned, stepsForPass: pass.earned ? pass.steps : 0, stillPasses: pass.still };
  }

  /** A step as the loops holding `nodeId` weigh it, in this frame and in the ones that called it. */
  private weighed(nodeId: string, rows: readonly JsonValue[] | undefined, states: () => Pick<AutomationStudioPassStep, "before" | "after">): boolean {
    const watched = this.watches(nodeId);
    // A node's first run is progress by itself, so its rows are only worth digesting where a loop weighs them or it runs again.
    let moved = (watched || this.visited.has(nodeId)) && this.storedRows(rows ?? []);
    const seen = watched ? states() : {};
    for (const loop of this.repeats) {
      if (!loop.members.has(nodeId) || !this.loopOf(loop.headId).step({ rows, ...seen })) continue;
      this.events += 1;
      moved = true;
    }
    const { caller } = this;
    if (caller && caller.progress.weighed(caller.nodeId, rows, () => seen)) caller.progress.movedInside = true;
    return moved;
  }

  /** Whether a loop of this frame, or of one that called it, holds the node: only then is what it saw worth digesting. */
  private watches(nodeId: string): boolean {
    return this.repeats.some((loop) => loop.members.has(nodeId)) || (this.caller !== undefined && this.caller.progress.watches(this.caller.nodeId));
  }

  /** Whether the rows hold one the frame had not stored. */
  private storedRows(rows: readonly JsonValue[]): boolean {
    let fresh = false;
    for (const row of rows) {
      const digest = automationStudioProgressDigest(row);
      if (this.rows.has(digest)) continue;
      this.rows.add(digest);
      fresh = true;
    }
    if (fresh) this.events += 1;
    return fresh;
  }

  /** A For Each's arrival: whether it handed on an item the loop had not reached, or walked again since a route back. */
  private listArrived(node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace, iteration: AutomationNodeIterationState | undefined): boolean {
    if (attempt.status !== "succeeded" || attempt.route !== "body" || !iteration || iteration.index < 1 || iteration.index > iteration.items.length) {
      this.places.delete(node.id);
      return false;
    }
    const prior = this.places.get(node.id);
    const onward = prior !== undefined && prior.items === iteration.items && iteration.index === prior.index + 1;
    const equal = onward ? prior.equal : new Map<string, number>();
    const digest = automationStudioProgressDigest(iteration.items[iteration.index - 1], automationStudioRowFieldIsMinted);
    const which = (equal.get(digest) ?? 0) + 1;
    equal.set(digest, which);
    const key = automationStudioProgressDigest([this.itemOf(node.id), node.id, digest, which]);
    this.places.set(node.id, { key, items: iteration.items, index: iteration.index, equal });
    if (!this.reached.has(key)) {
      this.reached.add(key);
      this.events += 1;
    }
    return this.credit(`item ${key}`);
  }

  /** The items of the list loops around a node, as one key; empty outside any. */
  private itemOf(nodeId: string): string {
    const held = this.lists.filter((loop) => loop.members.has(nodeId)).map((loop) => this.places.get(loop.headId)?.key ?? "").filter(Boolean);
    return held.sort().join(" ");
  }

  private loopOf(loopId: string): AutomationStudioLoopProgress {
    const key = `${this.itemOf(loopId)} ${loopId}`;
    const known = this.loops.get(key);
    if (known) return known;
    const made = new AutomationStudioLoopProgress();
    this.loops.set(key, made);
    return made;
  }

  /** A Repeat's or a Loop's arrival on its body: the pass before it ends, and the next begins. */
  private passBegins(node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace): { earned: boolean; steps: number; still: number } {
    const repeat = node.definitionId === REPEAT;
    if ((!repeat && node.definitionId !== LOOP) || attempt.status !== "succeeded" || attempt.route !== "body") return { earned: false, steps: 0, still: 0 };
    const loop = this.loopOf(node.id);
    const still = loop.end(repeat && written(node.parameterValues?.most));
    loop.begin();
    return { earned: loop.earnedNext(), steps: repeat ? stepsPerPass(node) : 0, still: repeat ? still : 0 };
  }

  /** Whether `key` has not been credited since the run was last sent back. */
  private credit(key: string): boolean {
    if (this.credited.has(key)) return false;
    this.credited.add(key);
    return true;
  }
}

/** The rows a step stored (`outputs.records`, `../records/capture.ts`). */
function storedBy(attempt: AutomationStudioNodeAttemptTrace): readonly JsonValue[] | undefined {
  const records = attempt.status === "succeeded" ? attempt.outputs.records : undefined;
  return Array.isArray(records) ? records : undefined;
}

/** The states a step was seen to begin and end in. */
function statesOf(attempt: AutomationStudioNodeAttemptTrace): Pick<AutomationStudioPassStep, "before" | "after"> {
  return { before: automationStudioStateDigest(attempt.stateRefs?.beforeAction), after: automationStudioStateDigest(attempt.stateRefs?.afterAction) };
}

/** Whether an author wrote a number of passes. */
function written(most: JsonValue | undefined): boolean {
  return most !== undefined && most !== null && most !== "";
}

/** The steps a Repeat's author allows one pass, at least. */
function stepsPerPass(node: AutomationStudioFlowNode): number {
  const declared = getAutomationNodeDefinition(node.definitionId)?.parameters.find((parameter) => parameter.id === "maxStepsPerIteration")?.defaultValue;
  for (const candidate of [node.parameterValues?.maxStepsPerIteration, declared]) if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 1) return Math.floor(candidate);
  return 1;
}
