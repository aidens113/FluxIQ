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
// - a row the frame had not stored, told apart by its own fields
//   (`./stored-row-digest.ts`) and, where a step of the run's own making wrote
//   it, by the part of it the run was given (`./own-making.ts`): a row holding
//   only what the run made itself, a pass number or a sum, is nothing new;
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
//
// A Repeat's pass that begins after one that earned it is given steps of its
// own, as many as its author wrote and never more than a pass may be given
// (`AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS`). They are that pass's: it
// holds them from the arrival that begins it until its loop's head is arrived
// at again or a step settles outside the loop, and then they go back
// (`AutomationStudioStepProgress.passes`, `../iteration-allowance.ts`).

import type { JsonValue } from "../../../core/index.ts";
import { getAutomationNodeDefinition, type AutomationNodeIterationState } from "../../../components/automation/index.ts";
import { AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS } from "../../../components/automation/control-flow/index.ts";
import type { AutomationStudioFlowDocument, AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "../contracts.ts";
import { automationStudioProgressDigest } from "./digest.ts";
import { automationStudioGraphLoops, type AutomationStudioGraphLoop } from "./graph-loops.ts";
import { AutomationStudioLoopProgress, type AutomationStudioPassStep } from "./loop-progress.ts";
import { automationStudioRowFieldIsMinted } from "./minted-field.ts";
import { AutomationStudioOwnMaking, type AutomationStudioSettledRun } from "./own-making.ts";
import { automationStudioStateDigest } from "./state-digest.ts";
import { automationStudioStoredRowDigest } from "./stored-row-digest.ts";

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
  /**
   * The passes under way that hold steps of their own: each by which of the
   * frame's passes given steps it is, and how many it was given. A pass is here
   * from the attempt that begins it until it ends or the run leaves its loop.
   */
  passes: ReadonlyMap<number, number>;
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
  /** The nodes a pass of each Repeat or Loop can run, by its head. */
  private bodies: ReadonlyMap<string, ReadonlySet<string>> = new Map();
  /** The pass under way of each Repeat that holds steps of its own, by its head: which of the frame's such passes it is. */
  private readonly holding = new Map<string, number>();
  /** What each of those passes was given (`AutomationStudioStepProgress.passes`). */
  private readonly given = new Map<number, number>();
  private gave = 0;
  /** What the frame's run made itself, and what it was given (`./own-making.ts`). */
  private readonly made = new AutomationStudioOwnMaking();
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
    this.bodies = new Map(this.repeats.map((loop) => [loop.headId, loop.members]));
  }

  /**
   * One attempt of the frame, settled; `iteration` is the place its node keeps
   * in a list, and `run` what the run knows of the step beside its attempt.
   * Without `run` every row the step stored is weighed as it was stored.
   */
  settled(node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace, iteration: AutomationNodeIterationState | undefined, run?: AutomationStudioSettledRun): AutomationStudioStepProgress {
    let moved = this.movedInside;
    this.movedInside = false;
    // A step outside a loop has left it, and the steps its pass held go back.
    for (const headId of this.holding.keys()) if (headId !== node.id && !this.bodies.get(headId)?.has(node.id)) this.takeBack(headId);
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
    const stored = storedBy(attempt);
    const given = this.graph ? this.made.settled(this.graph, node, attempt, iteration, run, this.caller === undefined) : undefined;
    if (this.weighed(node.id, stored && given ? given : stored, () => statesOf(attempt))) moved = true;
    if (attempt.status === "succeeded") this.visited.add(node.id);
    const pass = this.passBegins(node, attempt);
    return { moved: moved || pass.earned, passes: this.given, stillPasses: pass.still };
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
      const digest = automationStudioStoredRowDigest(row);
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

  /**
   * A Repeat's or a Loop's arrival. Whatever comes of it, the pass that was
   * under way is over, and its steps go back. On its body, the pass before it
   * ends and the next begins, with steps of its own when it is a Repeat's and
   * the one before earned them.
   */
  private passBegins(node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace): { earned: boolean; still: number } {
    const repeat = node.definitionId === REPEAT;
    if (!repeat && node.definitionId !== LOOP) return { earned: false, still: 0 };
    this.takeBack(node.id);
    if (attempt.status !== "succeeded" || attempt.route !== "body") return { earned: false, still: 0 };
    const loop = this.loopOf(node.id);
    const still = loop.end(repeat && written(node.parameterValues?.most));
    loop.begin();
    const earned = loop.earnedNext();
    if (repeat && earned) {
      this.gave += 1;
      this.holding.set(node.id, this.gave);
      this.given.set(this.gave, stepsPerPass(node));
    }
    return { earned, still: repeat ? still : 0 };
  }

  /** The steps the pass under way of the loop at `headId` held go back. */
  private takeBack(headId: string): void {
    const pass = this.holding.get(headId);
    if (pass === undefined) return;
    this.holding.delete(headId);
    this.given.delete(pass);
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

/** The steps a Repeat's author gives one pass, held to as many as a pass may be given: a stored number is anybody's to have written. */
function stepsPerPass(node: AutomationStudioFlowNode): number {
  const declared = getAutomationNodeDefinition(node.definitionId)?.parameters.find((parameter) => parameter.id === "maxStepsPerIteration")?.defaultValue;
  for (const candidate of [node.parameterValues?.maxStepsPerIteration, declared]) if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 1) return Math.floor(Math.min(AUTOMATION_STUDIO_MAX_DECLARED_STEPS_PER_PASS, candidate));
  return 1;
}
