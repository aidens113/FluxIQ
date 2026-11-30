import type { JsonObject, JsonValue } from "../../../../core/index.ts";
import type { AutomationNodeDefinition } from "../../../../components/automation/index.ts";
import { validResultGraphParameters } from "../../../../components/automation/data/result-graph/index.ts";
import type { ResultDataGraphIssue, ResultDataGraphV1 } from "../../../../flows/executable/result-data-graph/index.ts";
import { resultDataGraphRegistry } from "./registry.ts";

const controlPort = (definitionId: string, port: string) => definitionId === "builtin.control.start" ? port === "next" || port === "success"
  : definitionId === "builtin.control.branch" ? port === "true" || port === "false" : port === "success";

function stateBinding(value: JsonValue): boolean {
  const pending = [value];
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== "object") continue;
    if (Object.hasOwn(current, "$state")) return true;
    for (const child of Object.values(current)) pending.push(child);
  }
  return false;
}

/** Check every node before source loading, then prove the explicit control/data schedule. */
export function admitResultDataGraph(value: ResultDataGraphV1): ResultDataGraphIssue[] {
  const issues: ResultDataGraphIssue[] = [];
  const issue = (code: string, path: Array<string | number>) => { issues.push({ code: "data_graph." + code, path }); };
  const nodes = new Map(value.graph.nodes.map(node => [node.id, node]));
  const definitions = new Map<string, AutomationNodeDefinition>();
  const referenced = new Set<string>();
  for (const [index, node] of value.graph.nodes.entries()) {
    const definition = resultDataGraphRegistry.get(node.definitionId);
    if (!definition || node.definitionVersion !== "1.0.0") { issue("implementation_forbidden", ["graph", "nodes", index]);
      continue; }
    definitions.set(node.id, definition);
    const parameters = node.parameterValues ?? {};
    if (stateBinding(parameters) || !validResultGraphParameters(node.definitionId, parameters, node.id)) issue("parameters_invalid", ["graph", "nodes", index, "parameterValues"]);
    if (node.definitionId === "builtin.data.result-source") {
      const sourceId = parameters.source;
      if (typeof sourceId !== "string" || !Object.hasOwn(value.sources, sourceId)) issue("source_binding_missing", ["graph", "nodes", index]);
      else referenced.add(sourceId);
    }
  }
  for (const id of Object.keys(value.sources)) if (!referenced.has(id)) issue("source_binding_unused", ["sources", id]);
  const starts = value.graph.nodes.filter(node => node.definitionId === "builtin.control.start");
  if (starts.length !== 1) issue("start_invalid", ["graph", "nodes"]);
  // Shape-dependent topology checks can run only after every node's closed parameters passed.
  if (issues.length) return issues;
  const incoming = new Map<string, Map<string, string>>();
  const controls = new Map<string, string[]>();
  const parents = new Map<string, string[]>();
  const outgoingRoutes = new Set<string>();
  for (const [index, edge] of value.graph.edges.entries()) {
    const source = nodes.get(edge.sourceNodeId), target = nodes.get(edge.targetNodeId);
    const from = definitions.get(edge.sourceNodeId), to = definitions.get(edge.targetNodeId);
    if (!source || !target || !from || !to || !from.outputs.some(port => port.id === edge.sourcePortId) || !to.inputs.some(port => port.id === edge.targetPortId)) {
      issue("edge_port_invalid", ["graph", "edges", index]);
      continue;
    }
    if (edge.targetPortId === "in") {
      const key = edge.sourceNodeId + "/" + edge.sourcePortId;
      if (!controlPort(source.definitionId, edge.sourcePortId!) || outgoingRoutes.has(key)) issue("control_route_invalid", ["graph", "edges", index]);
      outgoingRoutes.add(key);
      controls.set(source.id, [...(controls.get(source.id) ?? []), target.id]);
      parents.set(target.id, [...(parents.get(target.id) ?? []), source.id]);
    } else {
      const ports = incoming.get(target.id) ?? new Map<string, string>();
      if (ports.has(edge.targetPortId!)) issue("data_input_ambiguous", ["graph", "edges", index]);
      const records = edge.sourcePortId === "records" && ["records", "right"].includes(edge.targetPortId!);
      const condition = source.definitionId === "builtin.data.result-expression" && edge.sourcePortId === "value" && target.definitionId === "builtin.control.branch" && edge.targetPortId === "condition";
      if (!records && !condition) issue("data_route_invalid", ["graph", "edges", index]);
      ports.set(edge.targetPortId!, source.id);
      incoming.set(target.id, ports);
    }
  }
  const indegree = new Map(value.graph.nodes.map(node => [node.id, parents.get(node.id)?.length ?? 0]));
  const ready = value.graph.nodes.filter(node => !indegree.get(node.id)).map(node => node.id);
  const order: string[] = [];
  for (let index = 0; index < ready.length; index += 1) {
    const id = ready[index]!;
    order.push(id);
    for (const child of controls.get(id) ?? []) {
      indegree.set(child, indegree.get(child)! - 1);
      if (!indegree.get(child)) ready.push(child);
    }
  }
  if (order.length !== nodes.size) issue("control_cycle", ["graph", "edges"]);
  const dominant = new Map<string, Set<string>>();
  const start = starts[0]?.id;
  for (const id of order) {
    const predecessors = parents.get(id) ?? [];
    const paths = predecessors.map(parent => dominant.get(parent));
    if (id !== start && (!paths.length || paths.some(path => !path))) { issue("node_unreachable", ["graph", "nodes", id]);
      continue; }
    const intersection = new Set(paths[0] ?? []);
    for (const path of paths.slice(1)) for (const candidate of intersection) if (!path!.has(candidate)) intersection.delete(candidate);
    intersection.add(id);
    dominant.set(id, intersection);
  }
  for (const node of value.graph.nodes) {
    const ports = incoming.get(node.id) ?? new Map();
    const definition = definitions.get(node.id);
    for (const input of definition?.inputs ?? []) if (input.required && input.id !== "in" && !ports.has(input.id)) issue("data_input_missing", ["graph", "nodes", node.id, input.id]);
    for (const [port, source] of ports) if (source === node.id || !dominant.get(node.id)?.has(source)) issue("data_producer_not_prior", ["graph", "nodes", node.id, port]);
    const step = node.parameterValues?.step as JsonObject | undefined;
    if (node.definitionId === "builtin.data.result-step") {
      const right = ports.get("right");
      if (step?.kind === "join" ? !right || (step.with as JsonObject).step !== right : right !== undefined) issue("join_input_invalid", ["graph", "nodes", node.id]);
    }
    const routes = value.graph.edges.filter(edge => edge.sourceNodeId === node.id && edge.targetPortId === "in").map(edge => edge.sourcePortId);
    const wanted = node.definitionId === "builtin.control.end" ? 0 : node.definitionId === "builtin.control.branch" ? 2 : 1;
    if (routes.length !== wanted || node.definitionId === "builtin.control.branch" && (!routes.includes("true") || !routes.includes("false"))) issue("control_termination_invalid", ["graph", "nodes", node.id]);
  }
  const output = nodes.get(value.output.nodeId);
  if (!output || !(value.output.portId === "records" && ["builtin.data.result-source", "builtin.data.result-step"].includes(output.definitionId)
    || value.output.portId === "value" && output.definitionId === "builtin.data.result-expression")) issue("output_port_invalid", ["output"]);
  return issues;
}
