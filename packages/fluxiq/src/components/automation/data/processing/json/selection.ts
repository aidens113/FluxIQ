import type { JsonValue } from "../../../../../core/index.ts";

/** An actual own value. A missing path has no selection; an explicit null does. */
export type JsonSelection = { value: JsonValue; pointer: string };
