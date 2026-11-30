import type { JsonObject } from "../../../../core/index.ts";
import { declaration, node, edge } from "./support.ts";

export function expressionGraph(expression: JsonObject) {
  const value = declaration();
  value.graph.nodes.splice(2, 0, node("computed", "builtin.data.result-expression", { expression }));
  value.graph.edges = [edge("start", "start", "next", "source", "in"), edge("compute", "source", "success", "computed", "in"), edge("finish", "computed", "success", "end", "in"), edge("records", "source", "records", "computed", "records")];
  value.output = { nodeId: "computed", portId: "value" };
  return value;
}

export function branchGraph() {
  const value = declaration([{ id: "selected", kind: "limit", count: 1 }]);
  value.graph.nodes.splice(2, 0, node("computed", "builtin.data.result-expression", { expression: { op: "gt", args: [{ op: "length", args: [{ field: "records" }] }, { input: "threshold" }] } }), node("branch", "builtin.control.branch"));
  value.graph.edges = [edge("start", "start", "next", "source", "in"), edge("compute", "source", "success", "computed", "in"), edge("route", "computed", "success", "branch", "in"), edge("yes", "branch", "true", "selected", "in"), edge("no", "branch", "false", "end", "in"), edge("finish", "selected", "success", "end", "in"), edge("compute_records", "source", "records", "computed", "records"), edge("condition", "computed", "value", "branch", "condition"), edge("selected_records", "source", "records", "selected", "records")];
  return value;
}
