// A run's ending as the "Last Run" summary reads it: the run, its Flow, how it ended, how it got there and what it cost.

import type { PanelRunResult } from "./run-types";

export type FlowRunSummary = {
  runtimeSession: { runId: string; flowId: string; status: string };
  runSummary: { flowId: string };
  runDetailLink: { runId: string };
  path: PanelRunResult["path"];
  costUsd: number;
  waitingFor?: string | undefined;
  terminalReason: string;
  createdAdaptationIds: string[];
  interventionCount: number;
};

export function flowRunSummary(result: PanelRunResult): FlowRunSummary {
  return {
    runtimeSession: { runId: result.runId, flowId: result.flowId, status: result.status },
    runSummary: { flowId: result.flowId },
    runDetailLink: { runId: result.runId },
    path: result.path,
    costUsd: result.cost.usd,
    waitingFor: result.waitingFor,
    terminalReason: result.waitingFor ?? result.status,
    createdAdaptationIds: [],
    interventionCount: 0
  };
}
