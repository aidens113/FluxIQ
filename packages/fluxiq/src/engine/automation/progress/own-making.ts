import type { JsonValue } from "../../../core/index.ts";
import { getAutomationNodeDefinition, resolveAutomationNodeParameterValues, type AutomationNodeIterationState } from "../../../components/automation/index.ts";
import type { AutomationStudioFlowDocument, AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import type { AutomationStudioNodeAttemptTrace } from "../contracts.ts";
import { automationStudioNodeOutputReferences } from "../graph-navigation/index.ts";

/** What the frame's run knows of a step as it settles, beside its attempt. */
export type AutomationStudioSettledRun = {
  /** Whether the step asked anything outside Core's own nodes: a host, a called Flow, a definition that is not Core's. */
  asked: boolean;
  /** The frame's variables as the step left them. */
  variables: ReadonlyMap<string, JsonValue>;
  /** The values the run was started with, the same for as long as it runs. */
  inputs?: Readonly<Record<string, JsonValue>> | undefined;
};

type Graph = Pick<AutomationStudioFlowDocument, "nodes" | "edges">;

const FOR_EACH = "builtin.control.for-each";
const GET_VARIABLE = "builtin.data.get-variable";
const SET_VARIABLE = "builtin.data.set-variable";
const WRITE_RECORDS = "builtin.data.write-records";
/** Where Write Records is given its rows when its author wrote them. */
const WRITTEN_ROWS = "records";
/** How Set Variable writes onto what the variable already held. */
const WRITES_ONTO: ReadonlySet<JsonValue | undefined> = new Set<JsonValue | undefined>(["merge-object", "append-list"]);

/**
 * Core's nodes whose every output is made from their parameters, the values at
 * their own input ports and, for the two variable nodes, one variable: nothing
 * else is read and nothing outside Core is asked. Any node not here is taken to
 * hand on something the run was given.
 */
const MAKES_FROM_WHAT_IT_IS_GIVEN: ReadonlySet<string> = new Set([
  "builtin.control.start", "builtin.control.merge", "builtin.control.branch", "builtin.control.switch", "builtin.control.loop", FOR_EACH, "builtin.control.repeat",
  "builtin.data.constant", "builtin.data.filter-list", "builtin.data.map-object", GET_VARIABLE, SET_VARIABLE, WRITE_RECORDS,
  "builtin.logic.and", "builtin.logic.compare", "builtin.logic.not", "builtin.logic.or",
  "builtin.math.add", "builtin.math.clamp", "builtin.math.divide", "builtin.math.multiply", "builtin.math.round", "builtin.math.subtract",
  "builtin.random.jitter", "builtin.random.choice", "builtin.random.number", "builtin.random.weighted-choice"
]);

/**
 * What a frame's run made by itself, and what it was given.
 *
 * A value is the run's own making when a node of Core's made it from nothing
 * but its parameters as written, the run's fixed inputs and other values of
 * the run's own making: a loop's pass number, a constant, a sum of the two, a
 * random number, a variable only such values were written to. Everything else
 * was given to the run: what a host answered, what a called Flow returned, what
 * a person said, what a frame's caller handed it, and any value this frame did
 * not see made (one a run carried over a park, one seeded before it began).
 *
 * It matters for one thing. A row is progress by what it holds that the run was
 * given (`./frame-progress.ts`): a run can number its own passes for ever, and
 * a row holding only that number, or that number beside a value it was given
 * once and has stored already, is nothing a pass got from anywhere. So rows a
 * step of the run's own making stored are weighed by the part of them that was
 * given, and not at all when no part was.
 *
 * Each value is known by the key the run keeps it under and by being that very
 * value, so a key another step has since written over is not mistaken for it.
 */
export class AutomationStudioOwnMaking {
  private readonly values = new Map<string, JsonValue>();
  private readonly variables = new Map<string, JsonValue>();
  private readonly lists = new Map<string, { items: readonly JsonValue[]; own: boolean }>();

  /**
   * One settled attempt. Answers the rows to weigh in place of the ones it
   * stored, the given part of each and none of a row with no such part, when
   * the step is Core's own and wrote its rows itself; nothing when its stored
   * rows are to be weighed as they are. `root` is a frame no other called.
   */
  settled(graph: Graph, node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace, iteration: AutomationNodeIterationState | undefined, run: AutomationStudioSettledRun | undefined, root: boolean): readonly JsonValue[] | undefined {
    const read = run && !run.asked && MAKES_FROM_WHAT_IT_IS_GIVEN.has(node.definitionId) ? this.reads(graph, node, attempt, run, root) : undefined;
    const own = read !== undefined && this.listOwn(node, iteration, read.own);
    if (node.definitionId === SET_VARIABLE) this.wrote(read?.name, own, run);
    for (const [output, value] of Object.entries(attempt.outputs)) {
      for (const key of [`${node.id}.${output}`, output]) {
        if (own) this.values.set(key, value);
        else this.values.delete(key);
      }
    }
    if (read === undefined || node.definitionId !== WRITE_RECORDS) return undefined;
    return own ? [] : givenPart(read.authored[WRITTEN_ROWS], read.resolved[WRITTEN_ROWS], read.given);
  }

  /** What the step read, and whether all of it was the run's own making. */
  private reads(graph: Graph, node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace, run: AutomationStudioSettledRun, root: boolean): { own: boolean; name: string | undefined; authored: Record<string, JsonValue>; resolved: Record<string, JsonValue>; given: string[][] } {
    // The state a node's parameters are resolved against: what the run was started with, its variables, then every value it holds.
    const state: Record<string, JsonValue> = { ...(run.inputs ?? {}), ...Object.fromEntries(run.variables), ...attempt.inputs };
    const given: string[][] = [];
    let own = true;
    const authored = automationStudioNodeOutputReferences(graph, node.parameterValues ?? {});
    const resolved = resolveAutomationNodeParameterValues(authored, state, (binding) => {
      if (binding.holder === state && this.ownKey(graph, node, attempt, run, root, binding.key)) return;
      given.push([...binding.parameterPath]);
      own = false;
    }).values;
    for (const port of getAutomationNodeDefinition(node.definitionId)?.inputs ?? []) {
      if (Object.hasOwn(attempt.inputs, port.id) && !this.ownKey(graph, node, attempt, run, root, port.id)) own = false;
    }
    const variable = node.definitionId === GET_VARIABLE || node.definitionId === SET_VARIABLE;
    const name = variable && typeof resolved.name === "string" ? resolved.name.trim() : undefined;
    if (variable && name === undefined) own = false;
    if (node.definitionId === GET_VARIABLE && name !== undefined && run.variables.has(name) && !this.ownVariable(name, run)) own = false;
    // Written onto what the variable held, which was the run's own only if this frame saw it written so.
    if (node.definitionId === SET_VARIABLE && name !== undefined && WRITES_ONTO.has(resolved.writeMode) && !this.variables.has(name)) own = false;
    return { own, name, authored, resolved, given };
  }

  /** Whether the value the step read under `key` is the run's own making. */
  private ownKey(graph: Graph, node: AutomationStudioFlowNode, attempt: AutomationStudioNodeAttemptTrace, run: AutomationStudioSettledRun, root: boolean, key: string): boolean {
    if (Object.hasOwn(attempt.inputs, key)) {
      // An edge to a port of that name brings its source's value over whatever the run holds under the bare name.
      const wired = graph.edges.filter((edge) => edge.targetNodeId === node.id && edge.targetPortId === key).map((edge) => (edge.sourcePortId ? `${edge.sourceNodeId}.${edge.sourcePortId}` : edge.sourceNodeId)).filter((source) => attempt.inputs[source] !== undefined).at(-1);
      return this.values.has(wired ?? key) && Object.is(this.values.get(wired ?? key), attempt.inputs[key]);
    }
    if (run.variables.has(key)) return this.ownVariable(key, run);
    // What the run was started with is its own for a frame nothing called: a called frame's is whatever its caller handed it.
    return root && run.inputs !== undefined && Object.hasOwn(run.inputs, key);
  }

  private ownVariable(name: string, run: AutomationStudioSettledRun): boolean {
    return this.variables.has(name) && Object.is(this.variables.get(name), run.variables.get(name));
  }

  /** Set Variable settled: the variable is the run's own making, or it is not; one whose name is not known leaves none known. */
  private wrote(name: string | undefined, own: boolean, run: AutomationStudioSettledRun | undefined): void {
    if (name === undefined || !run) this.variables.clear();
    else if (own && run.variables.has(name)) this.variables.set(name, run.variables.get(name)!);
    else this.variables.delete(name);
  }

  /** A For Each hands on items of the list it took, so it is that list's making for as long as it holds it. */
  private listOwn(node: AutomationStudioFlowNode, iteration: AutomationNodeIterationState | undefined, own: boolean): boolean {
    if (node.definitionId !== FOR_EACH) return own;
    const held = this.lists.get(node.id);
    if (!iteration) {
      this.lists.delete(node.id);
      return held?.own ?? own;
    }
    if (held?.items === iteration.items) return held.own;
    this.lists.set(node.id, { items: iteration.items, own });
    return own;
  }
}

/**
 * The part of the rows Write Records was given that the run did not make
 * itself: a row bound whole to something given is weighed whole, a row written
 * field by field keeps the fields bound to something given, and a row with none
 * is left out. Nothing when the rows were not written out row by row, and so
 * are weighed as they were stored.
 */
function givenPart(authored: JsonValue | undefined, resolved: JsonValue | undefined, given: readonly (readonly string[])[]): readonly JsonValue[] | undefined {
  if (!Array.isArray(authored) || !Array.isArray(resolved)) return undefined;
  const rows: JsonValue[] = [];
  for (const [index, row] of resolved.entries()) {
    const under = given.filter((path) => path[0] === WRITTEN_ROWS && path[1] === String(index));
    if (!under.length) continue;
    const fields = row !== null && typeof row === "object" && !Array.isArray(row) && under.every((path) => path.length > 2);
    rows.push(fields ? Object.fromEntries(Object.entries(row).filter(([field]) => under.some((path) => path[2] === field))) : row);
  }
  return rows;
}
