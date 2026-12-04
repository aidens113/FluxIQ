import type { ProgramCommandTransport } from "../data/program-transport";
import { readEveryPage } from "../data/read-every-page";
export function getInstructionScopeRouter(api: ProgramCommandTransport, payload: Record<string, any>) { return api.post<{ router?: any }>("get-flow-router-summary", payload); }
export function listInstructionScopeSubflows(api: ProgramCommandTransport, payload: Record<string, any>) { return readEveryPage(api, "list-flow-subflows", payload, "subflows", 100); }
export function getFlowInstructionSet(api: ProgramCommandTransport, payload: Record<string, any>) { return api.post<{ instructions?: any[] }>("get-flow-instruction-set", payload); }
export function listFlowInstructions(api: ProgramCommandTransport, payload: Record<string, any>) { return api.post<{ instructions?: any[]; page?: { instructions?: any[]; total?: number; limit?: number; offset?: number } }>("list-flow-instructions", payload); }
export function getFlowInstruction(api: ProgramCommandTransport, payload: Record<string, any>) { return api.post<{ instruction?: any }>("get-flow-instruction", payload); }
