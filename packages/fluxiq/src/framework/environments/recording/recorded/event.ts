import type { EnvironmentRecordingEvent } from "@fluxiq/contracts/environment-nodes";
import type { JsonObject } from "../../../../core/index.ts";

/**
 * A recorded domain event as the client sent it. Core keeps the event's target
 * and payload under its timeline entry's own `payload`, so both a timeline entry
 * and a mapper's observation of one (which carries the entry as its payload)
 * read back the same event here. Undefined when it names no event type.
 */
export function environmentRecordedEvent(entry: { eventType?: unknown; payload?: unknown; timestamp: number; metadata?: JsonObject | undefined }): EnvironmentRecordingEvent | undefined {
  if (typeof entry.eventType !== "string") return undefined;
  const held = objectOf(entry.payload);
  const payload = objectOf(held?.payload);
  const target = objectOf(held?.target);
  return {
    eventType: entry.eventType,
    timestamp: entry.timestamp,
    ...(payload === undefined ? {} : { payload }),
    ...(target === undefined ? {} : { target }),
    ...(entry.metadata === undefined ? {} : { metadata: entry.metadata })
  };
}

function objectOf(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : undefined;
}
