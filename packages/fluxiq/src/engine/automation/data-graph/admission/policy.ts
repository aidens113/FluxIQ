import { isJsonValue } from "@fluxiq/contracts/fluxnode";
import type { JsonObject } from "../../../../core/index.ts";
import { validResultGraphParameters, type ResultDataGraphTraceMarker } from "../../../../components/automation/data/result-graph/index.ts";
import type { ResultDataGraphV1 } from "../../../../flows/executable/result-data-graph/index.ts";
import type { AutomationStudioGraphExecutionOptions } from "../../contracts.ts";
import { automationStudioDatasetCaptureProvenance as provenance } from "../../records/source/index.ts";
import { resultDataGraphHash } from "../execution/hash.ts";
import { resultDataGraphRegistry } from "./registry.ts";

/** Bind this exact cloned declaration and source snapshot to actual canonical callbacks. */
export function resultDataGraphExecutionPolicy(value: ResultDataGraphV1, identity: { runId: string; graphDigest: string; sourceSnapshotId: string }): NonNullable<AutomationStudioGraphExecutionOptions["nodeExecutionPolicy"]> {
  const nodes = new Map(value.graph.nodes.map(node => [node.id, node]));
  const parameters = new Map(value.graph.nodes.map(node => [node.id, resultDataGraphHash(node.parameterValues ?? {})]));
  return {
    before(input) {
      const node = nodes.get(input.node.id);
      if (!node || input.consumer !== "builtin" || input.node.definitionId !== node.definitionId || input.node.definitionVersion !== node.definitionVersion
        || !resultDataGraphRegistry.accepts(input.definition, input.execute)
        || !validResultGraphParameters(node.definitionId, input.parameters as JsonObject, node.id)
        || resultDataGraphHash(input.parameters) !== parameters.get(node.id)) throw new Error("data_graph.execution_forbidden");
      if (node.definitionId === "builtin.control.branch" && typeof input.inputs.condition !== "boolean") throw new Error("data_graph.condition_not_boolean");
    },
    after({ node, result, records }) {
      if (result.effects?.length) throw new Error("data_graph.effects_forbidden");
      for (const [portId, item] of Object.entries(result.outputs ?? {})) {
        if (!isJsonValue(item)) throw new Error("data_graph.output_invalid");
        if (!(portId === "records" && ["builtin.data.result-source", "builtin.data.result-step"].includes(node.definitionId)
          || portId === "value" && node.definitionId === "builtin.data.result-expression")) continue;
        const marker: ResultDataGraphTraceMarker = { $dataGraph: { ...identity, nodeId: node.id, portId, path: "" } };
        records.include(provenance.computed(result.outputs!, portId, item, marker));
      }
    }
  };
}
