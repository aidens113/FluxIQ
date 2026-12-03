import type { JsonObject } from "../../../core.ts";
import type { EnvironmentNodeAttributeMap } from "../../node/index.ts";

/** One action call as environment code sees it. `nodes` holds each node-id parameter's full non-secret attributes by its path (`target`, `columns.0.node`); a target a row gives only when the Flow runs is left out until then. The model never sees them. */
export type EnvironmentActionCall = {
  action: string;
  params: JsonObject;
  nodes: Record<string, EnvironmentNodeAttributeMap>;
};
