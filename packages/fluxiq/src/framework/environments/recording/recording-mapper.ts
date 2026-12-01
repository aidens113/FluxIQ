import type { Environment, EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../core/index.ts";
import type { EnvironmentNodeRules } from "../../../runtime/environment-nodes/index.ts";
import type { AutomationStudioRecordingMapperImplementation, AutomationStudioRecordingMapperObservation } from "../../automation-service/nodes/index.ts";
import type { EnvironmentNames } from "../names/index.ts";
import { environmentRecordedAct } from "./recorded-act.ts";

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

/** A timeline observation as the event the client sent: Core keeps a domain event's target and payload under its entry's `payload`. */
function recordedEvent(observation: AutomationStudioRecordingMapperObservation): EnvironmentRecordingEvent | undefined {
  if (observation.type !== "domain_event") return undefined;
  const eventType = observation.payload.eventType;
  if (typeof eventType !== "string") return undefined;
  const inner = objectOf(observation.payload.payload);
  const payload = objectOf(inner?.payload);
  const target = objectOf(inner?.target);
  return {
    eventType,
    timestamp: observation.timestamp,
    ...(payload === undefined ? {} : { payload }),
    ...(target === undefined ? {} : { target }),
    metadata: observation.metadata
  };
}

function objectOf(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : undefined;
}
