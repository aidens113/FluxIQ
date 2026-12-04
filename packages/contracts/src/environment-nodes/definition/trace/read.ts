import type { JsonObject, JsonValue } from "../../../core.ts";

/** One recorded data read, as an environment computes another read's answer from it: the parameters it was made with, and the data it answered. */
export type EnvironmentRecordedRead = { params: JsonObject; data: JsonValue };
