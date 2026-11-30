import type { AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { JsonValue } from "../../../../core/index.ts";
import type { ProcessingRecord } from "../../../../components/automation/data/processing/index.ts";
import type { ResultDataGraphSourceCapability } from "./source/index.ts";

export type ResultDataGraphDataValue = { output: { kind: "records"; records: readonly ProcessingRecord[] } | { kind: "value"; value: JsonValue }; sources: readonly ResultDataGraphSourceCapability[]; source: AutomationStudioRecordSourceLineage };
