import type { JsonValue } from "../../../core.ts";
import type { EnvironmentNode } from "../../node/index.ts";
import type { EnvironmentRecordingEvent } from "./event.ts";

/** Turns a person's recorded act into an action call, or null when it maps to none. */
export type EnvironmentRecordingMapper = (
  event: EnvironmentRecordingEvent
) => { action: string; params: Record<string, JsonValue | EnvironmentNode> } | null;
