import { parseComputeEnvironmentReport } from "./environment-report.ts";
import { computeFrameFields as f } from "./frame-fields.ts";
import type { ComputeHostEventName, ComputeHostEvents } from "./types.ts";

/** One event a host sent, with its data read strictly. */
export type ComputeHostEvent = { [N in ComputeHostEventName]: { event: N; data: ComputeHostEvents[N] } }[ComputeHostEventName];

/** Reads an event a host sent; an unknown event or any extra field is refused. */
export function parseComputeHostEvent(event: string, data: unknown): ComputeHostEvent {
  switch (event) {
    case "inventory": {
      const bag = f.record(data, ["full", "environments"], event);
      return { event, data: { full: f.flag(bag, "full", event), environments: f.list(bag, "environments", event).map((entry, index) => parseComputeEnvironmentReport(entry, `${event}.environments[${index}]`)) } };
    }
    case "capacity": {
      const bag = f.record(data, ["reported", "inUse"], event);
      return { event, data: { reported: f.resources(bag["reported"], `${event}.reported`), inUse: f.resources(bag["inUse"], `${event}.inUse`) } };
    }
    case "health": {
      const bag = f.record(data, ["ok", "detail"], event);
      return { event, data: { ok: f.flag(bag, "ok", event), detail: f.text(bag, "detail", event) } };
    }
    default:
      throw f.refuse("event", `"${event}" is not an event a host may send`);
  }
}
