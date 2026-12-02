"use client";

import { useMemo } from "react";
import type { ProgramCommandTransport } from "../data/program-transport";
import { useProgramTransport } from "../data/use-program-transport";
import { exportRuntimeRunAudit, followRuntimeRun, handBackRuntimeRun, startRuntimeRun, stopRuntimeRun, takeOverRuntimeRun } from "./run-commands";
import { getRuntimeFlowReadiness, getRuntimeRunActionDetail, getRuntimeRunDetail, getRuntimeRunEventDetail, listRuntimeRunActions, listRuntimeRunEvents, listRuntimeRuns } from "./run-queries";
import { authorFlowByRun, type FlowAuthoringAnswer, type FlowAuthoringRequest } from "../fluxnode-runs";
import type { ApiResponse } from "../../programs/program-api";
import { currentProgramDomainId, deleteRunDatasets, exportRunDataset, getRunDatasetPage, listRunDatasets, runDatasetDownloadHref, type RunDatasetCommands } from "../datasets";
export type RuntimeViewHostModel = {
  projectId: string | null;
  flow?: any;
  pipelineArtifacts: any;
  selectedTimeline: any | null;
  models: any[];
  policies: any[];
  runtimeSessions: any[];
};

export type RuntimeViewHostCommands = {
  onOpenAdaptation?(flowId: string | undefined, adaptationId: string): void;
  onOpenReadinessTarget?(target: "instructions" | "router" | "nodes" | "subflows"): void;
};
export type RuntimeHistoryViewHostModel = {
  projectId: string | null;
  pipelineArtifacts: any;
  runtimeSessions: any[];
};

export type RuntimeHistoryViewHostCommands = Record<string, never>;

export type RuntimeHistoryCommands = {
  listRuns(payload: Record<string, any>): ReturnType<typeof listRuntimeRuns>;
};

export type RuntimeDetailCommands = {
  loadDetail(payload: { projectId: string; runId: string; compact: true }, signal?: AbortSignal): ReturnType<typeof getRuntimeRunDetail>;
  listActions(payload: { projectId: string; runId: string; limit: number; offset?: number; cursor?: string | null }, signal?: AbortSignal): ReturnType<typeof listRuntimeRunActions>;
  loadActionDetail?(payload: { projectId: string; runId: string; attemptId: string }, signal?: AbortSignal): ReturnType<typeof getRuntimeRunActionDetail>;
  listEvents(payload: { projectId: string; runId: string; afterSequence?: number; cursor?: string | null; limit: number }, signal?: AbortSignal): ReturnType<typeof listRuntimeRunEvents>;
  loadEventDetail?(payload: { projectId: string; runId: string; sequence: number }, signal?: AbortSignal): ReturnType<typeof getRuntimeRunEventDetail>;
  exportAudit(payload: { projectId: string; runId: string }): ReturnType<typeof exportRuntimeRunAudit>;
  /**
   * Reads, exports, and deletes the datasets the run stored (K9). Optional
   * because several suites build this command set as a literal; the host hook
   * always binds it, and the panel is mounted only when it is present.
   */
  datasets?: RunDatasetCommands;
};

export type RuntimeExecutionCommands = {
  taskInstructions?: Pick<ProgramCommandTransport, "post">;
  loadReadiness(payload: { projectId: string; flowId: string }): ReturnType<typeof getRuntimeFlowReadiness>;
  /** Starts the Flow's FluxNode and answers at once with the run. */
  startRun(payload: Parameters<typeof startRuntimeRun>[0]): ReturnType<typeof startRuntimeRun>;
  /** Follows a started run to its end, passing on its events and asking the person where it needs them. */
  followRun(runId: string, options?: Parameters<typeof followRuntimeRun>[1]): ReturnType<typeof followRuntimeRun>;
  buildByRun(payload: FlowAuthoringRequest): Promise<FlowAuthoringAnswer>;
  saveGenerationInstruction(payload: { projectId: string; flowId: string; instruction: string; instructionId?: string; linkedRecordingIds?: string[] }): Promise<ApiResponse<{ instruction?: { instructionId?: string; status?: string } }>>;
  exploreByRun(payload: FlowAuthoringRequest): Promise<FlowAuthoringAnswer>;
  stop(runId: string): ReturnType<typeof stopRuntimeRun>;
  /**
   * Take control and hand it back. Optional for the same reason `datasets` is: suites build this set as a
   * literal, and the run controls are shown only when the host binds them.
   */
  takeOver?(runId: string): ReturnType<typeof takeOverRuntimeRun>;
  handBack?(runId: string): ReturnType<typeof handBackRuntimeRun>;
};

export function useRuntimeHistoryCommands(): RuntimeHistoryCommands {
  const transport = useProgramTransport("automation-studio");
  return useMemo(() => ({ listRuns: (payload) => listRuntimeRuns(transport, payload) }), [transport]);
}

export function useRuntimeDetailCommands(): RuntimeDetailCommands {
  const transport = useProgramTransport("automation-studio");
  return useMemo(() => ({
    loadDetail: (payload, signal) => getRuntimeRunDetail(transport, payload, signal),
    listActions: (payload, signal) => listRuntimeRunActions(transport, payload, signal),
    loadActionDetail: (payload, signal) => getRuntimeRunActionDetail(transport, payload, signal),
    listEvents: (payload, signal) => listRuntimeRunEvents(transport, payload, signal),
    loadEventDetail: (payload, signal) => getRuntimeRunEventDetail(transport, payload, signal),
    exportAudit: (payload) => exportRuntimeRunAudit(transport, payload),
    datasets: {
      list: (payload, signal) => listRunDatasets(transport, payload, signal),
      page: (payload, signal) => getRunDatasetPage(transport, payload, signal),
      export: (payload) => exportRunDataset(transport, payload),
      remove: (payload) => deleteRunDatasets(transport, payload),
      downloadHref: (input) => runDatasetDownloadHref({
        projectId: input.projectId,
        runId: input.runId,
        datasetId: input.datasetId,
        format: input.format,
        domainId: currentProgramDomainId()
      })
    }
  }), [transport]);
}

export function useRuntimeExecutionCommands(): RuntimeExecutionCommands {
  const transport = useProgramTransport("automation-studio");
  return useMemo(() => ({
    taskInstructions: transport,
    loadReadiness: (payload) => getRuntimeFlowReadiness(transport, payload),
    startRun: (payload) => startRuntimeRun(payload),
    followRun: (runId, options) => followRuntimeRun(runId, options),
    buildByRun: (payload) => authorFlowByRun("build", payload),
    saveGenerationInstruction: (payload) => transport.post("save-flow-generation-instruction", payload),
    exploreByRun: (payload) => authorFlowByRun("explore", payload),
    stop: (runId) => stopRuntimeRun(runId),
    takeOver: (runId) => takeOverRuntimeRun(runId),
    handBack: (runId) => handBackRuntimeRun(runId)
  }), [transport]);
}
