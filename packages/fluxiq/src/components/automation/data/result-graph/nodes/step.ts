import { dataStepSchema } from "@fluxiq/contracts/fluxnode";
import { defineBuiltinNode, emptyResult } from "../../../shared/index.ts";
import { executePureDataStep, type PureDataStep, type ProcessingRecord } from "../../processing/index.ts";
import { resultGraphNodeContext } from "../context.ts";
import { resultGraphOperation } from "../operation.ts";

export const resultGraphStepNode = defineBuiltinNode({
  id: "builtin.data.result-step", label: "Process Records", description: "One closed pure operation on complete private records.", class: "data", scope: "both", icon: "list-filter",
  inputs: [{ id: "records", label: "Records", valueType: "array", required: true }, { id: "right", label: "Right Records", valueType: "array" }],
  outputs: [{ id: "records", label: "Records", valueType: "array", role: "data" }],
  parameters: [{ id: "step", label: "Operation", description: "The single processing operation to apply to the records, such as a filter, sort or grouping.", valueType: "json", required: true, allowStateBinding: false }],
  execute(context) {
    return resultGraphOperation(() => {
    const { scope } = resultGraphNodeContext.read(context.resultGraph);
    if (!Array.isArray(context.inputs.records)) throw new Error("data_graph.records_input_missing");
    const step = dataStepSchema.parse(context.parameters.step) as PureDataStep;
    const right = Array.isArray(context.inputs.right) ? context.inputs.right as unknown as ProcessingRecord[] : undefined;
    const records = executePureDataStep(step, context.inputs.records as unknown as ProcessingRecord[], { runId: scope.runId, inputs: scope.inputs, signal: context.signal }, right);
    return emptyResult({ records });
    });
  }
});
