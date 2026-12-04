// A run in the middle of executing, for a test that calls what an attempt calls without running a graph around it.
import { AutomationStudioHostRun, automationStudioRootInvocation, type AutomationStudioInvocationOptions } from "../index.ts";

export function runningInvocation(): AutomationStudioInvocationOptions {
  const invocation = automationStudioRootInvocation({ flowId: "running", nodes: [], edges: [] }, {});
  AutomationStudioHostRun.begins(invocation.run, invocation.frame);
  return invocation;
}
