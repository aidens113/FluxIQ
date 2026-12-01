import { dataExpressionSchema } from "@fluxiq/contracts/fluxnode";
import { defineBuiltinNode, emptyResult } from "../../../shared/index.ts";
import { evaluateExpression, type ProcessingRecord } from "../../processing/index.ts";
import { resultGraphNodeContext } from "../context.ts";
import { resultGraphOperation } from "../operation.ts";

export const resultGraphExpressionNode = defineBuiltinNode({
  id: "builtin.data.result-expression", label: "Compute Value", description: "Evaluate a declared expression over records and explicit caller inputs.", class: "data", scope: "both", icon: "calculator",
  inputs: [{ id: "records", label: "Records", valueType: "array", required: true }], outputs: [{ id: "value", label: "Value", valueType: "any", role: "data" }],
  parameters: [{ id: "expression", label: "Expression", description: "The calculation to evaluate over the records and the inputs you give it.", valueType: "json", required: true, allowStateBinding: false }],
  execute(context) {
    return resultGraphOperation(() => {
    const { scope } = resultGraphNodeContext.read(context.resultGraph);
    if (!Array.isArray(context.inputs.records)) throw new Error("data_graph.records_input_missing");
    const records = context.inputs.records as unknown as ProcessingRecord[];
    const value = evaluateExpression(dataExpressionSchema.parse(context.parameters.expression), { record: { records: records.map(record => record.data) }, inputs: scope.inputs });
    return emptyResult({ value });
    });
  }
});
