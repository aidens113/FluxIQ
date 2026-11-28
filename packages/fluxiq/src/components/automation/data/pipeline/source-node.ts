import { dataFieldPathSteps, dataPipelineSourceSchema, formatJsonPointer, isJsonObject } from "@fluxiq/contracts/fluxnode";
import { PipelineError, readField } from "../processing/index.ts";
import { defineBuiltinNode, emptyResult, failedResult } from "../../shared/index.ts";
import { pipelineNodeContext } from "./node-context.ts";

/** The first records of a compiled data pipeline (`PIPELINE_NODE_TYPES.source`): its source, read as the direct runner reads it. */
export const pipelineSourceNode = defineBuiltinNode({
  id: "builtin.data.pipeline-source",
  label: "Load Records",
  description: "The first records of a data pipeline: a dataset, an input list, or the records a Flow gives.",
  class: "data",
  scope: "both",
  inputs: [],
  outputs: [{ id: "records", label: "Records", valueType: "array", role: "data" }],
  parameters: [{ id: "source", label: "Source", description: "Where the records come from, as the pipeline declared it.", valueType: "json", required: true, allowStateBinding: false }],
  icon: "database",
  tags: ["pipeline"],
  execute: async (context) => {
    const source = dataPipelineSourceSchema.safeParse(context.parameters.source);
    if (!source.success) return { ...failedResult(), message: `The pipeline source is not valid: ${source.error.issues[0]?.message ?? ""}` };
    try {
      if (source.data.kind === "dataset") throw new PipelineError("pipeline.no_readDataset", "The source is a dataset, and no dataset reader was given.", "source");
      if (source.data.kind === "flow") throw new PipelineError("pipeline.no_callFlow", "The source calls a Flow, and no caller was given.", "source");
      const scope = pipelineNodeContext(context.inputs, context.signal);
      const rows = readField(scope.inputs, source.data.field);
      if (!Array.isArray(rows) || !rows.every(isJsonObject)) throw new PipelineError("pipeline.source_not_records", "The input the source names is not a list of records.", "source");
      const steps = dataFieldPathSteps(source.data.field);
      const records = rows.map((data, index) => ({ data, lineage: [{ pointer: "", runId: scope.runId, stepId: "source", source: { kind: "input" as const, pointer: formatJsonPointer([...steps, index]) } }] }));
      return emptyResult({ records });
    } catch (error) {
      if (error instanceof PipelineError) return { ...failedResult(), message: error.message };
      throw error;
    }
  }
});
