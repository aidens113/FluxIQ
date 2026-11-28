import { AsyncLocalStorage } from "node:async_hooks";
import type { AutomationStudioLlmEvidenceTool } from "../evidence-loop/index.ts";
import { automationStudioLlmActionBatchAdmits } from "./admission.ts";

const admitted = new AsyncLocalStorage<ReadonlySet<string>>();

/** Trusted registry capability for this decision's preflight, never part of its JSON packet. */
export const automationStudioLlmActionBatchAdmissionContext = {
  run<T>(offered: readonly AutomationStudioLlmEvidenceTool[], registry: readonly AutomationStudioLlmEvidenceTool[], work: () => T): T {
    const ids = new Set(offered.filter((tool) => registry.some((host) => host.toolId === tool.toolId && host.batchable === true && automationStudioLlmActionBatchAdmits(host))).map((tool) => tool.toolId));
    return admitted.run(ids, work);
  },
  tools(offered: readonly AutomationStudioLlmEvidenceTool[]): AutomationStudioLlmEvidenceTool[] {
    const ids = admitted.getStore();
    return offered.map((tool) => ids?.has(tool.toolId) ? { ...tool, batchable: true } : tool);
  }
};
