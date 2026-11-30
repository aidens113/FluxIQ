import { getAutomationNodeDefinition, type AutomationNodeDefinition, type AutomationNodeExecutor } from "../../../../components/automation/index.ts";
import { controlFlowNodes } from "../../../../components/automation/control-flow/index.ts";
import { resultGraphSourceNode, resultGraphStepNode, resultGraphExpressionNode } from "../../../../components/automation/data/result-graph/index.ts";
import { resultDataGraphHash } from "../execution/hash.ts";

const signature = (definition: AutomationNodeDefinition) => resultDataGraphHash({ id: definition.id, inputs: definition.inputs, outputs: definition.outputs, parameters: definition.parameters });
const controls = controlFlowNodes.filter(node => ["builtin.control.start", "builtin.control.end", "builtin.control.branch"].includes(node.id));
const pinned = new Map([...controls, resultGraphSourceNode, resultGraphStepNode, resultGraphExpressionNode].map(definition => [definition.id, { definition, execute: definition.execute!, signature: signature(definition) }]));

/** Implementation identity and descriptor shape, never a data/effect/purity annotation. */
export const resultDataGraphRegistry = {
  get(id: string): AutomationNodeDefinition | undefined {
    const entry = pinned.get(id);
    return entry && this.accepts(entry.definition, entry.execute) ? entry.definition : undefined;
  },
  accepts(definition: AutomationNodeDefinition | undefined, execute: AutomationNodeExecutor | undefined): boolean {
    const entry = definition && pinned.get(definition.id);
    return !!entry && entry.definition === definition && getAutomationNodeDefinition(definition.id) === definition
      && entry.execute === execute && definition.execute === execute && signature(definition) === entry.signature;
  }
};
