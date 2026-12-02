// A service's Flow recordings: over the per-project database pool the service opened (the one its
// gateway traces use, `runtime/recording/gateway-trace/wiring/service-pools.ts`), sealed with its
// project content protection; in memory for a service with no project storage. One per service.

import { AutomationStudioGatewayTraceServicePools } from "../../../../runtime/recording/gateway-trace/wiring/index.ts";
import { AutomationStudioMemoryFlowRecordings } from "./memory-store.ts";
import type { AutomationStudioFlowRecordings } from "./offline-input.ts";
import { AutomationStudioProjectFlowRecordings } from "./project-store.ts";

const OF = new WeakMap<object, AutomationStudioFlowRecordings>();

/** The recordings of `owner`'s Flows. */
export function automationStudioFlowRecordingsOf(owner: object): AutomationStudioFlowRecordings {
  const known = OF.get(owner);
  if (known !== undefined) return known;
  const pool = AutomationStudioGatewayTraceServicePools.of(owner);
  const made = pool === undefined ? new AutomationStudioMemoryFlowRecordings() : new AutomationStudioProjectFlowRecordings({ pool, protection: AutomationStudioGatewayTraceServicePools.protectionOf(pool) });
  OF.set(owner, made);
  return made;
}
