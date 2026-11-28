import type { ClientGatewayActivityPhase, ClientGatewayActivityStatus } from "@fluxiq/contracts/client-gateway";
import { emitAutomationStudioActivity } from "../emit.ts";
import { automationStudioActivityStorage } from "../storage.ts";

/**
 * Says what the current unit of work waits on now (`status`), or that the wait
 * is over (`status: null`), as a status-only event: no `detail`, so it adds no
 * chat message and a client only updates its live status line (t1099, the
 * "Live Statuses" section of the downstream `docs/working/ui-unification-plan.md`).
 *
 * `label` is Core's own sentence for the moment, for a client that does not
 * read `status`. `phase` defaults to the phase of the unit's last event, so a
 * wait announced deep in a step does not change what the work is doing; with
 * no event yet and no `phase`, nothing is said. Outside a unit of work it does
 * nothing, and it never throws.
 */
export function emitAutomationStudioActivityStatus(input: { label: string; status: ClientGatewayActivityStatus | null; phase?: ClientGatewayActivityPhase }): void {
  const frame = automationStudioActivityStorage.getStore();
  const phase = input.phase ?? frame?.lastPhase;
  if (!frame || frame.pending || !phase) return;
  emitAutomationStudioActivity({ phase, label: input.label, ...(input.status ? { status: input.status } : {}) });
}
