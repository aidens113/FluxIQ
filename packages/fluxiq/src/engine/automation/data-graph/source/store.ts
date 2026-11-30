import type { AutomationStudioRecordSchema } from "@fluxiq/contracts/records";
import type { ResultDataGraphSourceBinding } from "../../../../flows/executable/result-data-graph/index.ts";
import type { AutomationStudioDatasetCaptureDataValue } from "../../records/source/index.ts";
import type { ResultDataGraphSourceCapability } from "../contracts/index.ts";

type Occurrence = { occurrenceId: string; data: AutomationStudioDatasetCaptureDataValue; schema?: AutomationStudioRecordSchema };
type Source = { binding: Readonly<ResultDataGraphSourceBinding>; occurrences: readonly Occurrence[] };
const held = new WeakMap<object, Source>();

/** Internal token storage; JSON, clones and lookalike branded objects have no entry. */
export const resultDataGraphSourceStore = {
  issue(value: Source): ResultDataGraphSourceCapability {
    const token = Object.freeze({});
    held.set(token, value);
    return token as ResultDataGraphSourceCapability;
  },
  read(value: unknown): Source | undefined {
    return value && typeof value === "object" ? held.get(value) : undefined;
  }
};
