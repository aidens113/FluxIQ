import type { Environment } from "@fluxiq/contracts/environment-nodes";
import type { RecordingDomainDefinition } from "../../../flows/authoring/model/index.ts";

/**
 * The recording domain: one event type per recording mapper the environment
 * declares, so the gateway accepts exactly the events it can map. An
 * environment that records nothing has none, and Core registers none for it.
 */
export function environmentRecordingDomain(environment: Environment): RecordingDomainDefinition | undefined {
  const eventTypes = Object.keys(environment.recording);
  if (eventTypes.length === 0) return undefined;
  return {
    domainId: environment.id,
    label: environment.title,
    schemaVersion: "1",
    description: `Recorded acts in ${environment.title}, each mapped to one of its actions.`,
    events: eventTypes.map((eventType) => ({ eventType, label: eventType }))
  };
}
