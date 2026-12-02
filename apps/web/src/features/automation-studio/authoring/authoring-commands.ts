import type { ProgramCommandTransport } from "../data/program-transport";
import { saveFlowInstruction } from "../instructions/instruction-commands";
import { improvementInstruction } from "./existing-flow-improvement";

export { saveTaskInstruction as saveFlowGenerationInstruction } from "./save-task-instruction";

export { authorFlowByRun, type FlowAuthoringAnswer, type FlowAuthoringKind, type FlowAuthoringRequest } from "../fluxnode-runs";

/**
 * Saves what a person said should change as a standing, required instruction on the Flow, tagged for running
 * rather than for generation: a generation instruction is the task's own words, and a second one would name
 * another task. An improvement is one more thing the Flow is asked to do, beside what it was already asked, and
 * the Flow's FluxNode is then run so it takes it in.
 */
export function saveFlowImprovementInstruction(api: ProgramCommandTransport, payload: { projectId: string; flowId: string; instruction: string; instructionId?: string }) {
  return saveFlowInstruction(api, {
    projectId: payload.projectId,
    flowId: payload.flowId,
    // Given, the person reworded an improvement they already asked for, so the
    // same instruction is updated rather than a second one left beside it.
    ...(payload.instructionId ? { instructionId: payload.instructionId } : {}),
    ...improvementInstruction(payload.instruction)
  });
}
