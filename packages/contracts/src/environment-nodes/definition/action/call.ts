import type { JsonObject } from "../../../core.ts";
import type { EnvironmentNodeAttributeMap } from "../../node/index.ts";

/** One action call as environment code sees it. `nodes` holds each node-id parameter's full non-secret attributes; the model never sees them. */
export type EnvironmentActionCall = {
  action: string;
  params: JsonObject;
  nodes: Record<string, EnvironmentNodeAttributeMap>;
};
