import type { AutomationNodeExecutionResult } from "../../contracts.ts";
import { PipelineError } from "../processing/errors/index.ts";

/** Kernel exceptions may describe source values. Only their closed stable code crosses the graph boundary. */
export function resultGraphOperation(execute: () => AutomationNodeExecutionResult): AutomationNodeExecutionResult {
  try { return execute(); }
  catch (error) {
    const code = error instanceof PipelineError && /^pipeline\.[a-z_]+$/u.test(error.code) ? error.code : "data_graph.operation_failed";
    throw new Error(code);
  }
}
