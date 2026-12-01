import { defineBuiltinNode, emptyResult } from "../../../shared/index.ts";
import { resultGraphNodeContext } from "../context.ts";

export const resultGraphSourceNode = defineBuiltinNode({
  id: "builtin.data.result-source", label: "Read Output", description: "Complete private records of one host-bound read output, in occurrence order.", class: "data", scope: "both", icon: "database", inputs: [],
  outputs: [{ id: "records", label: "Records", valueType: "array", role: "data" }],
  parameters: [{ id: "source", label: "Source", description: "The captured read output whose records this step starts from.", valueType: "string", required: true, allowStateBinding: false, ui: { control: "text", placeholder: "Read output name" } }],
  execute(context) {
    const { scope } = resultGraphNodeContext.read(context.resultGraph);
    const sourceId = context.parameters.source;
    if (typeof sourceId !== "string" || !Object.hasOwn(scope.sources, sourceId)) throw new Error("data_graph.source_unavailable");
    return emptyResult({ records: scope.sources[sourceId] });
  }
});
