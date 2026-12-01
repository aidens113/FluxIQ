import { copyAutomationStudioRecordJson } from "@fluxiq/contracts/records";
import type { JsonObject } from "../../../core/index.ts";
import type { AutomationStudioFlowNode, AutomationStudioFlowEdge } from "../graph/index.ts";
import type { ResultDataGraphV1 } from "./graph.ts";
import type { ResultDataGraphIssue } from "./issue.ts";

const identifier = /^[a-z][a-z0-9_-]{0,63}$/u;
const object = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.trim() === value;
const shape = (value: unknown, required: readonly string[], optional: readonly string[] = []): value is JsonObject => object(value)
  && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));

/** Parse syntax only. Closed implementation/parameter/topology admission runs before resolving any source. */
export function parseResultDataGraphV1(input: unknown): { ok: true; value: ResultDataGraphV1 } | { ok: false; issues: ResultDataGraphIssue[] } {
  const issues: ResultDataGraphIssue[] = [];
  const issue = (code: string, path: Array<string | number>) => { issues.push({ code: "data_graph." + code, path }); };
  let value: ReturnType<typeof copyAutomationStudioRecordJson>;
  try { value = copyAutomationStudioRecordJson(input); }
  catch {
    issue("invalid_declaration", []);
    return { ok: false, issues };
  }
  if (!shape(value, ["version", "graph", "sources", "output"]) || value.version !== 1) {
    issue("invalid_declaration", []);
    return { ok: false, issues };
  }
  const graph = value.graph;
  if (!shape(graph, ["flowId", "nodes", "edges"]) || !text(graph.flowId) || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    issue("invalid_graph", ["graph"]);
    return { ok: false, issues };
  }
  const nodes: AutomationStudioFlowNode[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of graph.nodes.entries()) {
    const path: Array<string | number> = ["graph", "nodes", index];
    if (!shape(raw, ["id", "definitionId", "definitionVersion"], ["parameterValues", "label", "description", "position"])
      || !text(raw.id) || !identifier.test(raw.id) || !text(raw.definitionId) || !text(raw.definitionVersion)
      || raw.parameterValues !== undefined && !object(raw.parameterValues)
      || raw.label !== undefined && typeof raw.label !== "string" || raw.description !== undefined && typeof raw.description !== "string"
      || raw.position !== undefined && (!shape(raw.position, ["x", "y"]) || typeof raw.position.x !== "number" || typeof raw.position.y !== "number")) {
      issue("invalid_node", path);
      continue;
    }
    if (ids.has(raw.id)) issue("duplicate_node", [...path, "id"]);
    ids.add(raw.id);
    const node: AutomationStudioFlowNode = { id: raw.id, definitionId: raw.definitionId, definitionVersion: raw.definitionVersion };
    if (raw.parameterValues !== undefined) node.parameterValues = raw.parameterValues as JsonObject;
    if (typeof raw.label === "string") node.label = raw.label;
    if (typeof raw.description === "string") node.description = raw.description;
    if (raw.position !== undefined) node.position = raw.position as { x: number; y: number };
    nodes.push(node);
  }
  const edges: AutomationStudioFlowEdge[] = [];
  const edgeIds = new Set<string>();
  for (const [index, raw] of graph.edges.entries()) {
    const path: Array<string | number> = ["graph", "edges", index];
    if (!shape(raw, ["id", "sourceNodeId", "sourcePortId", "targetNodeId", "targetPortId"], ["label"])
      || ![raw.id, raw.sourceNodeId, raw.sourcePortId, raw.targetNodeId, raw.targetPortId].every(text)
      || raw.label !== undefined && typeof raw.label !== "string") {
      issue("invalid_edge", path);
      continue;
    }
    if (edgeIds.has(raw.id as string)) issue("duplicate_edge", [...path, "id"]);
    edgeIds.add(raw.id as string);
    const edge: AutomationStudioFlowEdge = { id: raw.id as string, sourceNodeId: raw.sourceNodeId as string, sourcePortId: raw.sourcePortId as string, targetNodeId: raw.targetNodeId as string, targetPortId: raw.targetPortId as string };
    if (typeof raw.label === "string") edge.label = raw.label;
    edges.push(edge);
  }
  if (!object(value.sources)) issue("invalid_sources", ["sources"]);
  const sources: ResultDataGraphV1["sources"] = Object.create(null) as ResultDataGraphV1["sources"];
  for (const [key, binding] of Object.entries(object(value.sources) ? value.sources : {})) {
    if (!identifier.test(key) || !shape(binding, ["stepKey", "outputId"]) || !text(binding.stepKey) || !text(binding.outputId)) {
      issue("invalid_source_binding", ["sources", key]);
      continue;
    }
    Object.defineProperty(sources, key, { value: { stepKey: binding.stepKey, outputId: binding.outputId }, enumerable: true, configurable: true, writable: true });
  }
  if (!shape(value.output, ["nodeId", "portId"]) || !text(value.output.nodeId) || !text(value.output.portId)) issue("invalid_output", ["output"]);
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: { version: 1, graph: { flowId: graph.flowId, nodes, edges }, sources, output: value.output as ResultDataGraphV1["output"] } };
}
