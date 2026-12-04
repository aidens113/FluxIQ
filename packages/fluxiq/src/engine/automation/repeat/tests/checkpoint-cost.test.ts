// What a checkpoint says, and what it reads to say it. The reference below is how an attempt itself collects its inputs and resolves
// its parameters (`collectNodeInputs`, `collectWiredNodeInputs`, `automationStudioRefreshInputs`): a checkpoint must digest the same.
import { describe, expect, it } from "vitest";
import { createAutomationStudioDatasetCaptureDigest } from "@fluxiq/contracts/dataset-capture-digest";
import { automationStudioRecordJsonFragments } from "@fluxiq/contracts/records";
import type { JsonValue } from "../../../../core/index.ts";
import type { AutomationStudioFlowNode } from "../../../../flows/executable/graph/index.ts";
import { getAutomationNodeDefinition } from "../../../../components/automation/index.ts";
import { automationStudioRuntimeRepeatDigest, automationStudioRuntimeRepeatExecutionKind, type AutomationStudioRuntimeRepeatEvidence } from "../../../../runtime/repeat/index.ts";
import { collectNodeInputs, collectWiredNodeInputs } from "../../graph-navigation/index.ts";
import type { AutomationStudioGraphExecutionOptions, AutomationStudioRunState } from "../../index.ts";
import { automationStudioRefreshInputs } from "../../parameter-refresh/index.ts";
import { automationStudioRunState } from "../../state/index.ts";
import type { AutomationStudioFlowDocument } from "../../tests/fixture-contracts.ts";
import { automationStudioRuntimeRepeatCheckpoint } from "../checkpoint.ts";

type Flow = AutomationStudioFlowDocument;
type Values = Record<string, JsonValue>;

const flowOf = (nodes: AutomationStudioFlowNode[], edges: Flow["edges"]): Flow => ({ schemaVersion: "0.1", flowId: "cost", ownerKind: "task", ownerId: "task", name: "Cost", createdAt: 1, updatedAt: 1, nodes, edges });

describe("a checkpoint's digest", () => {
  it("t1131 finding 7: a checkpoint digests what an attempt would collect, over random graphs", () => {
    const known = { count: 0 };
    const unavailable = new Set<string>();
    for (let seed = 1; seed <= 400; seed += 1) {
      const { flow, values, options, state } = randomGraph(seed);
      const expected = reference(flow, flow.nodes, values, options, state);
      expect(automationStudioRuntimeRepeatCheckpoint(flow, flow.nodes, values, options, state), `seed ${seed}`).toEqual(expected);
      if (expected.kind === "known") known.count += 1;
      else unavailable.add(expected.reason);
    }
    // The graphs reach both answers, so agreement says something.
    expect(known.count).toBeGreaterThan(50);
    expect(unavailable).toContain("missing");
  });

  it("t1131 finding 7: a checkpoint reads each edge and each node's own inputs, and copies nothing else the run holds", () => {
    const cost = (size: number) => {
      const nodes: AutomationStudioFlowNode[] = Array.from({ length: size }, (_, index) => ({ id: `n${index}`, definitionId: "example.act", parameterValues: { text: { $state: { path: `$node.k${index}.value` } } }, metadata: { bootstrapSymbolicKey: `k${index}` } }));
      const reads = { edges: 0, keys: 0, values: 0 };
      const edges = new Proxy(Array.from({ length: size }, (_, index) => ({ id: `e${index}`, sourceNodeId: `n${index}`, sourcePortId: "value", targetNodeId: `n${(index + 1) % size}`, targetPortId: "subject" })), {
        get(target, key, receiver) {
          if (typeof key === "string" && /^[0-9]+$/u.test(key)) reads.edges += 1;
          return Reflect.get(target, key, receiver);
        }
      });
      const values = new Proxy<Values>(Object.fromEntries(Array.from({ length: size }, (_, index) => [`n${index}.value`, index])), {
        ownKeys(target) {
          reads.keys += 1;
          return Reflect.ownKeys(target);
        },
        get(target, key, receiver) {
          reads.values += 1;
          return Reflect.get(target, key, receiver);
        }
      });
      const flow = flowOf(nodes, edges);
      expect(automationStudioRuntimeRepeatCheckpoint(flow, nodes, values, {}, automationStudioRunState()).kind).toBe("known");
      return reads;
    };
    const small = cost(50);
    const large = cost(400);
    expect(large.keys).toBe(0);
    expect(large.edges).toBe(400);
    expect(large.values).toBe(small.values * 8);
  });
});

/** The checkpoint, made of what an attempt is given. */
function reference(flow: Flow, nodes: readonly AutomationStudioFlowNode[], values: Values, options: AutomationStudioGraphExecutionOptions, state: AutomationStudioRunState): AutomationStudioRuntimeRepeatEvidence<string> {
  try {
    const dependencies: unknown[] = [];
    for (const node of nodes) {
      const parameters = automationStudioRuntimeRepeatDigest(node.parameterValues ?? {});
      if (parameters.kind === "unavailable") return parameters;
      const resolved = automationStudioRefreshInputs(flow, node, values, options, state.variables);
      if (resolved.missingPaths.length) return { kind: "unavailable", reason: "missing" };
      const definition = getAutomationNodeDefinition(node.definitionId);
      const namesVariable = definition?.id === "builtin.data.get-variable" || definition?.id === "builtin.data.set-variable";
      if (namesVariable && typeof resolved.values.name !== "string") return { kind: "unavailable", reason: "unsupported" };
      const collected = collectNodeInputs(flow, node, values);
      const iteration = definition?.id === "builtin.control.for-each" ? state.loops.get(node.id) : undefined;
      const inputs = automationStudioRuntimeRepeatExecutionKind(definition) === "transparent"
        ? Object.fromEntries((definition?.inputs ?? []).map((port) => [port.id, port.id === "items" && iteration ? held(iteration.items) : constant(flow, node, port.id, values, options, state) ?? present(collected[port.id])]))
        : { ...(options.inputs ?? {}), ...collectWiredNodeInputs(flow, node, values) };
      const variable = namesVariable ? present(state.variables.get(String(resolved.values.name).trim())) : null;
      dependencies.push([node.id, node.definitionId, resolved.values, inputs, variable]);
    }
    const loops = [...state.loops].map(([id, iteration]) => [id, iteration.index]).sort((left, right) => String(left[0]).localeCompare(String(right[0])));
    return automationStudioRuntimeRepeatDigest({ dependencies, loops });
  } catch {
    return { kind: "unavailable", reason: "unreadable" };
  }
}

function present(value: JsonValue | undefined): unknown {
  return value === undefined ? { present: false } : { present: true, value };
}

/** The list a For Each holds: read whole, as the JSON it is. */
function held(items: readonly JsonValue[]): unknown {
  const digest = createAutomationStudioDatasetCaptureDigest();
  for (const fragment of automationStudioRecordJsonFragments(items, true)) digest.update(new TextEncoder().encode(fragment));
  return { present: true, heldList: digest.digestHex() };
}

function constant(flow: Flow, node: AutomationStudioFlowNode, port: string, values: Values, options: AutomationStudioGraphExecutionOptions, state: AutomationStudioRunState): unknown {
  const edge = flow.edges.filter((candidate) => candidate.targetNodeId === node.id && candidate.targetPortId === port && candidate.sourcePortId).at(-1);
  if (edge?.sourcePortId !== "value") return undefined;
  const source = flow.nodes.find((candidate) => candidate.id === edge.sourceNodeId);
  if (source?.definitionId !== "builtin.data.constant") return undefined;
  const resolved = automationStudioRefreshInputs(flow, source, values, options, state.variables);
  if (resolved.missingPaths.length) throw new Error("unproven");
  return { constant: source.id, value: resolved.values.value ?? null };
}

function randomGraph(seed: number): { flow: Flow; values: Values; options: AutomationStudioGraphExecutionOptions; state: AutomationStudioRunState } {
  let held = seed * 7_919;
  const below = (limit: number): number => {
    held = (held * 69_069 + 12_345) % 2_147_483_648;
    return Math.floor((held / 2_147_483_648) * limit);
  };
  const pick = <Item>(items: readonly Item[]): Item => items[below(items.length)]!;
  const definitions = ["builtin.control.for-each", "builtin.control.merge", "builtin.control.branch", "builtin.data.constant", "builtin.data.get-variable", "builtin.data.set-variable", "builtin.policy.action", "example.act"];
  const ports = ["in", "value", "items", "left", "right", "condition", "subject"];
  const size = 2 + below(7);
  const ids = Array.from({ length: size }, (_, index) => `n.${index}`);
  const values: Values = { item: { name: "bare" }, state: { deep: 3 }, namespaces: { space: { values: { field: { value: "named" } } } } };
  for (const id of ids) {
    for (const port of ["value", "items", "out"]) {
      if (below(3) > 0) values[`${id}.${port}`] = pick<JsonValue>([1, "text", [1, { a: 2 }], { field: { inner: below(9) } }, null]);
    }
  }
  for (const port of ports) {
    if (below(3) === 0) values[port] = `bare ${port}`;
  }
  const paths = ["item.name", "deep", "space.field", "given", "kept", "left", "subject", "n.0.value", "n.1.items", "n.0.value.field.inner", "$node.k0.value", "$node.k1.out", "$node.both.value", "state.deep"];
  const bound = (): JsonValue => {
    const path = pick(paths);
    return below(8) > 0 ? { $state: { path, fallback: "kept back" } } : { $state: { path } };
  };
  const nodes = ids.map((id, index): AutomationStudioFlowNode => ({
    id,
    definitionId: pick(definitions),
    parameterValues: { name: "kept", value: pick<JsonValue>([index, { nested: [bound()] }, "plain"]), ...(below(2) ? { target: bound() } : {}) },
    metadata: below(3) ? { bootstrapSymbolicKey: below(4) ? `k${index}` : "both" } : {}
  }));
  const edges = Array.from({ length: below(size * 3) }, (_, index): Flow["edges"][number] => ({ id: `e${index}`, sourceNodeId: pick(ids), ...(below(6) ? { sourcePortId: pick(["value", "items", "out"]) } : {}), targetNodeId: pick(ids), ...(below(8) ? { targetPortId: pick(ports) } : {}) }));
  const state = automationStudioRunState();
  state.variables.set("kept", { variable: below(3) });
  if (below(2)) state.loops.set(pick(ids), { items: [1, 2, 3], index: below(3) });
  return { flow: flowOf(nodes, edges), values, options: below(2) ? { inputs: { given: "by the caller", subject: "input" } } : {}, state };
}
