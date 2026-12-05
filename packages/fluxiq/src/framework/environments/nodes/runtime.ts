import { ENVIRONMENT_RECORD_OUTPUT_PARAMETER, type Environment, type EnvironmentAction } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject, JsonValue } from "../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import { AutomationStudioNativeNodeRuntime } from "../../../runtime/native-nodes/index.ts";
import { AUTOMATION_STUDIO_IMPORTER_SDK_VERSION, type AutomationNodeExecutionResult, type AutomationStudioNativeNodeImplementation } from "../../automation-service/nodes/index.ts";
import { ENVIRONMENT_RECORDS_PATH, environmentParametersWithoutRecordOutput } from "../data/index.ts";
import { environmentStepMetadata } from "../dispatch/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentRecordedStepReader, environmentRecordingMapper } from "../recording/index.ts";
import { environmentNodeDefinition } from "./definition.ts";
import { environmentNodeMatcher } from "./matcher.ts";

/**
 * The native node runtime for one environment: one node per action, each
 * implemented as a dispatch of its own output with the step's saved
 * parameters (the dispatcher finds every target by identity when it runs) and
 * the consequences the step was saved with, where it says them, the
 * identity engine as the domain's matcher, and, when the environment records,
 * its recording mapper and the reading of a recorded step a build model is
 * shown (`environmentRecordedStepReader`).
 */
export function environmentNodeRuntime(environment: Environment, rules: EnvironmentNodeRules, names: EnvironmentNames): AutomationStudioNativeNodeRuntime {
  const actions = Object.entries(environment.actions);
  const records = Object.keys(environment.recording).length > 0;
  const nodes = actions.map(([name, action]) => environmentNodeDefinition(names, name, action));
  const implementations: Record<string, AutomationStudioNativeNodeImplementation> = Object.fromEntries(actions.map(([name, action]) => [names.action(name), dispatching(names.action(name), action)]));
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
      ...(records ? { recordingMappers: { [names.mapperId]: environmentRecordingMapper(environment, rules, names) }, recordedStepReader: environmentRecordedStepReader(environment) } : {})
    }
  );
}

/** A step's dispatch. A read's record output goes beside its parameters, where Core's capture saves the rows by it, and never to the client. */
function dispatching(outputId: string, action: EnvironmentAction): AutomationStudioNativeNodeImplementation {
  return (context): AutomationNodeExecutionResult => {
    const given = Object.fromEntries(Object.entries(context.parameters).filter(([, value]) => value !== undefined)) as JsonObject;
    const parameters = environmentParametersWithoutRecordOutput(action, given);
    const recordOutput = action.returns === "data" ? recordOutputOf(given[ENVIRONMENT_RECORD_OUTPUT_PARAMETER]) : undefined;
    const metadata = environmentStepMetadata(context.host?.declaredConsequences);
    return { status: "success", route: "success", outputs: { success: true }, effects: [{ type: "policy.output.dispatch", payload: { outputId, parameters, ...(recordOutput === undefined ? {} : { recordOutput }), ...(metadata ? { metadata } : {}) } }] };
  };
}

/** The record output as it is dispatched: where the rows are is the environment's own, never an author's. Anything that is no object is left for Core's capture to refuse. */
function recordOutputOf(written: JsonValue | undefined): JsonValue | undefined {
  if (written === undefined || written === null) return undefined;
  return typeof written === "object" && !Array.isArray(written) ? { ...written, recordsPath: ENVIRONMENT_RECORDS_PATH } : written;
}
