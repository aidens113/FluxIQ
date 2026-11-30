import type { ResultDataGraphSourceBinding } from "../../../../../flows/executable/result-data-graph/index.ts";
import type { ResultDataGraphSourceCapability } from "./capability.ts";

/** The host supplies the complete ordered occurrence sequence for this actual invocation/binding. */
export type ResultDataGraphSourceResolver = (binding: Readonly<ResultDataGraphSourceBinding>, context: { sourceId: string; signal?: AbortSignal }) => Promise<ResultDataGraphSourceCapability>;
