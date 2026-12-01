// How a run the chat started ended, once it has: what the thread's closing line is written from, and what a
// press on a task holds its claim through. The port answers a run's state, not its ending, so this reads it again
// while it is `running`; nothing is cut short, since a run ends only with its result, its budget, a Stop or a
// person's turn (`FLUXNODE_RUN_STATUSES`). A read the service refuses ends the wait with what it said.

import type { FluxNodeRunStateBody } from "@fluxiq/contracts/fluxnode";
import type { AutomationStudioConversationCommandFluxNodes } from "./port.ts";

const READ_AGAIN_MS = 1_000;

export async function automationStudioConversationRunSettled(fluxNodes: Pick<AutomationStudioConversationCommandFluxNodes, "get">, runId: string, readAgainMs = READ_AGAIN_MS): Promise<{ state: FluxNodeRunStateBody } | { unread: string }> {
  for (;;) {
    const read = await fluxNodes.get(runId);
    if (!read.ok) return { unread: read.refusal.message };
    if (read.value.state !== "running") return { state: read.value };
    await new Promise((resolve) => setTimeout(resolve, readAgainMs));
  }
}
