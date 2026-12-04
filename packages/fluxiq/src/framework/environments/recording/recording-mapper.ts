import type { Environment, EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioRecordingMapperImplementation, AutomationStudioRecordingMapperObservation } from "../../automation-service/nodes/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentRecordedAct, environmentRecordedEvent } from "./recorded/index.ts";

/**
 * Core's recording mapper for the environment: a recorded domain event becomes
 * a proposed step of the action the environment's mapper names, with each node
 * saved as its identity record. Its source input is the action's recorded
 * input, which is action-role as Core requires of a proposal's source.
 */
export function environmentRecordingMapper(environment: Environment, rules: EnvironmentNodeRules, names: EnvironmentNames): AutomationStudioRecordingMapperImplementation {
  return (observation) => {
    const event = recordedEvent(observation);
    if (!event) return null;
    const act = environmentRecordedAct(environment, rules, event);
    if (!act) return null;
    const action = environment.actions[act.action]!;
    return { outputId: names.action(act.action), parameters: act.parameters, sourceInputIds: [names.recorded(act.action)], confidence: 0.9, label: act.action, description: action.description };
  };
}

/** A timeline observation as the event the client sent: the observation carries its entry as its payload. */
function recordedEvent(observation: AutomationStudioRecordingMapperObservation): EnvironmentRecordingEvent | undefined {
  if (observation.type !== "domain_event") return undefined;
  return environmentRecordedEvent({ eventType: observation.payload.eventType, payload: observation.payload.payload, timestamp: observation.timestamp, metadata: observation.metadata });
}
