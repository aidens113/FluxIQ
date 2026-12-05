import { ENVIRONMENT_RECORD_OUTPUT_PARAMETER, environmentActionInputSchema, environmentActionNodeParams, type EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import type { AutomationNodeParameter, AutomationNodeValueType, AutomationStudioNodeDefinition } from "../../automation-service/nodes/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { ENVIRONMENT_RECORDS_PATH } from "../data/index.ts";
import { environmentActConsequences } from "../permission/index.ts";

/** Where a dispatched read's answer holds its rows (`../dispatch/dispatcher.ts`). */
const ENVIRONMENT_ROWS_RESULT_PATH = "data";

/** Where a read's rows are saved, as Core's own nodes declare it. No binding may replace it, and with it the columns it keeps. */
const RECORD_OUTPUT: AutomationNodeParameter = { id: ENVIRONMENT_RECORD_OUTPUT_PARAMETER, label: "Save rows", description: "Where the rows this reads are saved. Core writes it.", valueType: "json", allowStateBinding: false, ui: { control: "record-output" } };

/**
 * One action as a native node, `<environment>.<action>`: the node a saved step
 * names and a Flow replays. Its parameters are the action's, a node parameter
 * taking the target's saved identity record (any value, and a target field
 * Core's refresh may write). Its effect follows the action: a lasting one
 * commits with the consequences of its class, one that returns data only
 * observes, hands its rows on at the port `rows`, which a repeat walks, and saves
 * them where its record output says (a parameter of Core's, which the step of a
 * read that ran is written with), and the rest change state. A per-call lasting act (`lastingAct`)
 * cannot be stated here; the step declares it, from the call that drafted it.
 */
export function environmentNodeDefinition(names: EnvironmentNames, name: string, action: EnvironmentAction): AutomationStudioNodeDefinition {
  const id = names.action(name);
  return {
    schemaVersion: "0.1",
    id,
    version: "1.0.0",
    label: name,
    description: descriptionOf(action),
    category: "action",
    source: { kind: "importer", domainId: names.domainId, packageId: names.packageId, implementationKey: id },
    availability: { kind: "domain", domainId: names.domainId },
    capabilities: { executable: true, stateAware: true, recordable: true },
    requiredRuntimeCapabilities: [names.capability],
    safety: { privileged: false, requiresOperatorApproval: false },
    actionEffect: action.lasting !== undefined
      ? { effectClass: "commit", permissionConsequences: environmentActConsequences([action.lasting]) }
      : { effectClass: action.returns === "data" ? "observe" : "state" },
    outputAction: { fixedOutputId: id },
    inputs: [{ id: "in", label: "In", valueType: "signal", role: "control" }],
    outputs: [
      { id: "success", label: "Success", valueType: "any", role: "success" },
      { id: "failed", label: "Failed", valueType: "any", role: "failure" },
      ...(action.returns === "data" ? [{ id: "rows", label: "Rows", valueType: "array" as const, role: "data" as const, resultPath: ENVIRONMENT_ROWS_RESULT_PATH }] : [])
    ],
    parameters: [...parametersOf(action), ...(action.returns === "data" ? [RECORD_OUTPUT] : [])],
    metadata: { domainId: names.domainId, outputId: id, ...(action.returns === "data" ? { recordsPath: ENVIRONMENT_RECORDS_PATH } : {}) }
  };
}

function descriptionOf(action: EnvironmentAction): string {
  const base = action.description.trim();
  const sentence = base.length === 0 ? "" : /[.!?]$/u.test(base) ? `${base} ` : `${base}. `;
  if (action.lasting !== undefined) {
    const consequences = environmentActConsequences([action.lasting]).map((each) => JSON.stringify(each)).join(", ");
    return `${sentence}Lasting (${action.lasting}; consequences: [${consequences}]).`;
  }
  if (action.consequences === "declared") {
    return `${sentence}Consequences vary by target (declare consequences, or [] when non-lasting).`;
  }
  if (action.consequences !== undefined) {
    return `${sentence}Consequences vary when ${action.consequences.declaredWhen} is true (declare consequences, or [] when non-lasting).`;
  }
  return `${sentence}Non-lasting (consequences: []).`;
}

function parametersOf(action: EnvironmentAction): AutomationNodeParameter[] {
  const schema = environmentActionInputSchema(action);
  const properties = (schema.properties ?? {}) as Record<string, JsonObject>;
  const required = new Set((schema.required ?? []) as string[]);
  const nodes = new Set(environmentActionNodeParams(action));
  return Object.entries(properties).map(([id, property]) => ({
    id,
    label: id,
    ...(typeof property.description === "string" ? { description: property.description } : {}),
    valueType: nodes.has(id) ? "object" : valueTypeOf(property),
    ...(required.has(id) ? { required: true } : {}),
    ...(nodes.has(id) ? { targetRefresh: true as const } : {})
  }));
}

function valueTypeOf(property: JsonObject): AutomationNodeValueType {
  switch (property.type) {
    case "string": return "string";
    case "number":
    case "integer": return "number";
    case "boolean": return "boolean";
    case "array": return "array";
    case "object": return "object";
    default: return "any";
  }
}
