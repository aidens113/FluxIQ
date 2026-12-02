"use client";

import { useMemo } from "react";
import { useProgramTransport } from "../data/use-program-transport";
import { authorFlowByRun, saveFlowImprovementInstruction, type FlowAuthoringAnswer, type FlowAuthoringRequest } from "./authoring-commands";

/** What the improvement panel calls, and nothing else. */
export type FlowImprovementCommands = {
  saveImprovementInstruction(payload: { projectId: string; flowId: string; instruction: string; instructionId?: string }): Promise<any>;
  /** Runs the Flow's FluxNode so it takes in what was just saved, and waits for the run to end. */
  improveByRun(payload: FlowAuthoringRequest): Promise<FlowAuthoringAnswer>;
};

/** The improvement commands, bound to the Automation Studio transport. */
export function useFlowImprovementCommands(): FlowImprovementCommands {
  const transport = useProgramTransport("automation-studio");
  return useMemo(() => ({
    saveImprovementInstruction: (payload) => saveFlowImprovementInstruction(transport, payload),
    improveByRun: (payload) => authorFlowByRun("improve", payload)
  }), [transport]);
}
