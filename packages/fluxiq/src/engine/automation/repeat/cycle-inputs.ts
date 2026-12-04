import type { JsonValue } from "../../../core/index.ts";
import type { AutomationStudioFlowDocument, AutomationStudioFlowNode } from "../../../flows/executable/graph/index.ts";
import { automationNodeOutputReference, automationStudioProcessingInputs, resolveAutomationNodeParameterValues, rewriteAutomationNodeStatePaths } from "../../../components/automation/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../index.ts";

/** Where a node a build wrote keeps the key other nodes name its outputs by (`../graph-navigation/inputs.ts`). */
const SYMBOLIC_KEY_METADATA = "bootstrapSymbolicKey";

type Edge = AutomationStudioFlowDocument["edges"][number];

/**
 * What one checkpoint reads of a cycle's nodes: the same values
 * `collectNodeInputs`, `collectWiredNodeInputs` and `automationStudioRefreshInputs` give an attempt, read in place.
 * The graph is indexed once and no value the run holds is copied, so a node costs what its own edges and parameters do.
 */
export function automationStudioRuntimeRepeatCycleInputs(flow: AutomationStudioFlowDocument, values: Record<string, JsonValue>, options: AutomationStudioGraphExecutionOptions, variables: ReadonlyMap<string, JsonValue>) {
  const incoming = byTarget(flow.edges);
  const wiredInputs = new Map<string, Record<string, JsonValue>>();
  let nodesById: Map<string, AutomationStudioFlowNode> | undefined;
  let idsByKey: Map<string, string | null> | undefined;

  /** Only the values an edge brings to one of the node's ports. */
  const wired = (nodeId: string): Record<string, JsonValue> => {
    const known = wiredInputs.get(nodeId);
    if (known) return known;
    const inputs: Record<string, JsonValue> = {};
    for (const edge of incoming.get(nodeId) ?? []) {
      if (!edge.targetPortId || edge.targetPortId === "in") continue;
      const value = values[edge.sourcePortId ? `${edge.sourceNodeId}.${edge.sourcePortId}` : edge.sourceNodeId];
      if (value !== undefined) inputs[edge.targetPortId] = value;
    }
    wiredInputs.set(nodeId, inputs);
    return inputs;
  };
  const node = (id: string): AutomationStudioFlowNode | undefined => {
    nodesById ??= firstById(flow.nodes);
    return nodesById.get(id);
  };
  const outputPath = (path: string): string | undefined => {
    const reference = automationNodeOutputReference(path);
    if (!reference) return undefined;
    idsByKey ??= onlyByKey(flow.nodes);
    const id = idsByKey.get(reference.key);
    return id ? `${id}.${reference.rest}` : undefined;
  };
  return {
    node,
    wired,
    /** One port's value: what an edge brings it, else the value the run holds under its name. */
    port(nodeId: string, portId: string): JsonValue | undefined {
      const inputs = wired(nodeId);
      return Object.hasOwn(inputs, portId) ? inputs[portId] : values[portId];
    },
    /** The last edge from a named output into one of a node's ports. */
    edge(nodeId: string, portId: string): Edge | undefined {
      return incoming.get(nodeId)?.filter((edge) => edge.targetPortId === portId && edge.sourcePortId).at(-1);
    },
    /** The node's parameters as its next attempt would resolve them. */
    parameters(of: AutomationStudioFlowNode): { values: Record<string, JsonValue>; missingPaths: string[] } {
      const authored = rewriteAutomationNodeStatePaths(of.parameterValues ?? {}, outputPath);
      const rawOutput = authored.recordOutput;
      const output = rawOutput && typeof rawOutput === "object" && !Array.isArray(rawOutput) ? rawOutput : undefined;
      const process = output?.process;
      const automatic = process && typeof process === "object" && !Array.isArray(process) && Object.hasOwn(process, "declaration");
      const current = automatic ? automationStudioProcessingInputs({ process, schema: output?.schema, inputs: options.inputs }) : undefined;
      if (current && !current.ok) return { values: authored, missingPaths: current.missingPaths };
      const parameters = current?.ok ? { ...authored, recordOutput: { ...output, process: current.process } } : authored;
      return resolveAutomationNodeParameterValues(parameters, layered([wired(of.id), values, variables, options.inputs ?? {}]));
    }
  };
}

function byTarget(edges: readonly Edge[]): Map<string, Edge[]> {
  const incoming = new Map<string, Edge[]>();
  for (const edge of edges) {
    const known = incoming.get(edge.targetNodeId);
    if (known) known.push(edge);
    else incoming.set(edge.targetNodeId, [edge]);
  }
  return incoming;
}

/** Each node by its id, the first of two that share one, as a search of the list finds it. */
function firstById(nodes: readonly AutomationStudioFlowNode[]): Map<string, AutomationStudioFlowNode> {
  const byId = new Map<string, AutomationStudioFlowNode>();
  for (const node of nodes) {
    if (!byId.has(node.id)) byId.set(node.id, node);
  }
  return byId;
}

/** Each key a node carries, with its node's id; `null` for a key more than one carries. */
function onlyByKey(nodes: readonly AutomationStudioFlowNode[]): Map<string, string | null> {
  const ids = new Map<string, string | null>();
  for (const node of nodes) {
    const key = node.metadata?.[SYMBOLIC_KEY_METADATA];
    if (typeof key === "string" && key) ids.set(key, ids.has(key) ? null : node.id);
  }
  return ids;
}

/** One record read through its layers, the first that holds a key answering for it: what spreading them into one object, last layer first, would read. */
function layered(layers: readonly (Readonly<Record<string, JsonValue>> | ReadonlyMap<string, JsonValue>)[]): Record<string, JsonValue> {
  const read = (key: string): { value: JsonValue | undefined } | undefined => {
    for (const layer of layers) {
      const has = layer instanceof Map ? layer.has(key) : Object.hasOwn(layer, key);
      if (has) return { value: layer instanceof Map ? layer.get(key) : (layer as Readonly<Record<string, JsonValue>>)[key] };
    }
    return undefined;
  };
  return new Proxy<Record<string, JsonValue>>({}, {
    get: (_target, key) => typeof key === "string" ? read(key)?.value : undefined,
    has: (_target, key) => typeof key === "string" && read(key) !== undefined,
    getOwnPropertyDescriptor: (_target, key) => {
      const found = typeof key === "string" ? read(key) : undefined;
      return found && { value: found.value, configurable: true, enumerable: true, writable: true };
    }
  });
}
