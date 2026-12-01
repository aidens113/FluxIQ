import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../runtime/native-nodes/index.ts";
import { AUTOMATION_STUDIO_IMPORTER_SDK_VERSION, type AutomationNodeExecutionResult, type AutomationStudioNativeNodeImplementation } from "../../automation-service/nodes/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentRecordingMapper } from "../recording/index.ts";
import { environmentNodeDefinition } from "./definition.ts";
import { environmentNodeMatcher } from "./matcher.ts";

/**
 * The native node runtime for one environment: one node per action, each
 * implemented as a dispatch of its own output with the step's saved
 * parameters (the dispatcher finds every target by identity when it runs), the
 * identity engine as the domain's matcher, and, when the environment records,
 * its recording mapper.
 */
export function environmentNodeRuntime(environment: Environment, rules: EnvironmentNodeRules, names: EnvironmentNames): AutomationStudioNativeNodeRuntime {
  const actions = Object.entries(environment.actions);
  const records = Object.keys(environment.recording).length > 0;
  const nodes = actions.map(([name, action]) => environmentNodeDefinition(names, name, action));
  const implementations: Record<string, AutomationStudioNativeNodeImplementation> = Object.fromEntries(actions.map(([name]) => [names.action(name), dispatching(names.action(name))]));
  return new AutomationStudioNativeNodeRuntime({ runtimeCapabilities: [names.capability] }).register(
    {
      schemaVersion: "0.1",
      sdkVersion: AUTOMATION_STUDIO_IMPORTER_SDK_VERSION,
      packageId: names.packageId,
      packageVersion: names.packageVersion,
      domainId: names.domainId,
      nodes,
      ...(records ? { recordingMappers: [{ id: names.mapperId, version: "1.0.0", description: `Maps a person's recorded acts in ${environment.title} to its actions.`, outputIds: actions.map(([name]) => names.action(name)) }] } : {})
    },
    {
      packageId: names.packageId,
      packageVersion: names.packageVersion,
      implementations,
      elementMatcher: environmentNodeMatcher(rules),
      ...(records ? { recordingMappers: { [names.mapperId]: environmentRecordingMapper(environment, rules, names) } } : {})
    }
  );
}

function dispatching(outputId: string): AutomationStudioNativeNodeImplementation {
  return (context): AutomationNodeExecutionResult => {
    const parameters = Object.fromEntries(Object.entries(context.parameters).filter(([, value]) => value !== undefined)) as Record<string, JsonValue>;
    return { status: "success", route: "success", outputs: { success: true }, effects: [{ type: "policy.output.dispatch", payload: { outputId, parameters: parameters as JsonObject } }] };
  };
}
