import type { JsonValue } from "../../core.ts";
import type { EnvironmentDataNode } from "./node.ts";

/** One row, its values by column key. A value absent or null is one the item did not show. */
export type EnvironmentDataRow = Readonly<Record<string, JsonValue | EnvironmentDataNode>>;
