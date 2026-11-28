import type { JsonObject, JsonValue } from "../../../core/index.ts";

/** A host validates captured target identity and remaining references between ordered actions. */
export type AutomationStudioLlmActionContinuation = (input: {
  projectId: string;
  flowId: string;
  remaining: readonly { toolId: string; input: JsonObject }[];
  before: JsonValue;
  after: JsonValue;
}) => { ok: true } | { ok: false; reason: "target_changed" | "target_unavailable" | "source_unavailable" };
