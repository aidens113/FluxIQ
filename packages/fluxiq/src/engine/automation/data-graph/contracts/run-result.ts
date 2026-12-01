import type { AutomationStudioRecordSourceLineage } from "@fluxiq/contracts/records";
import type { ResultDataGraphIssue } from "../../../../flows/executable/result-data-graph/index.ts";
import type { AutomationStudioGraphExecutionTrace } from "../../contracts.ts";
import type { ResultDataGraphSourceSummary } from "./source/index.ts";
import type { ResultDataGraphOutput } from "./output.ts";

export type ResultDataGraphRunResult =
  | { status: "succeeded"; graphDigest: string; revision: number; sourceSnapshotId: string; sources: Record<string, ResultDataGraphSourceSummary>; source: AutomationStudioRecordSourceLineage; trace: AutomationStudioGraphExecutionTrace; output: ResultDataGraphOutput; issues: [] }
  | { status: "failed" | "cancelled"; revision: number; graphDigest?: string; sourceSnapshotId?: string; sources: Record<string, ResultDataGraphSourceSummary>; source?: AutomationStudioRecordSourceLineage; trace?: AutomationStudioGraphExecutionTrace; issues: ResultDataGraphIssue[] };
