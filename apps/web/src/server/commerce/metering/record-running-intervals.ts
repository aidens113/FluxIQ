import type { CommerceDeploymentMode, CommerceUsageLedger, CommerceUsageRunningPlacement, CommerceUsageRunningTransitions } from "fluxiq/platform";
import type { OpenRunningInterval, RunningRecorderState } from "./running-recorder-state";

type Options = {
  transitions: CommerceUsageRunningTransitions;
  ledger: CommerceUsageLedger;
  placement: CommerceUsageRunningPlacement | undefined;
  deployment: CommerceDeploymentMode;
  priceVersion: string;
  state: { load(): Promise<RunningRecorderState>; save(state: RunningRecorderState): Promise<void> };
};

/**
 * Turns running and stopped changes into `dedicated-environment` events. An
 * interval opens on a running change and closes on the next stopped one; its
 * event id is the opening change's id, so a change reported twice, a retried
 * start or stop, a pass repeated after a crash or a restart never bills twice:
 * a running change with an interval already open, or already recorded, opens
 * nothing, and a stopped change with nothing open closes nothing. The pool
 * comes from `placement` when the interval opens, asked again when it closes
 * if it was not known then. Only install compute on a `service` deployment is
 * chargeable; everything else is recorded and never charged.
 */
export function createRunningRecorder(options: Options) {
  const { transitions, ledger, placement, deployment, priceVersion } = options;

  function poolOf(environmentId: string): Pick<OpenRunningInterval, "poolId" | "poolOwner"> {
    const found = placement?.(environmentId);
    return found === undefined ? { poolId: null, poolOwner: "unknown" } : { poolId: found.poolId, poolOwner: found.poolOwner };
  }

  return {
    /** Reads the changes after the cursor, appends each interval one closes, and keeps the cursor and what is still open. */
    async record(): Promise<void> {
      const state = await options.state.load();
      const page = await transitions.list({ afterCursor: state.cursor });
      let failure: unknown;
      for (const change of page.transitions) {
        try {
          if (change.state === "running") {
            if (state.open[change.environmentId] !== undefined || await ledger.get(change.transitionId) !== null) continue;
            state.open[change.environmentId] = { transitionId: change.transitionId, environmentId: change.environmentId, accountId: change.accountId, workspaceId: change.workspaceId, startMs: change.atMs, ...poolOf(change.environmentId) };
            continue;
          }
          const open = state.open[change.environmentId];
          if (open === undefined) continue;
          const pool = open.poolOwner === "unknown" ? poolOf(change.environmentId) : open;
          const endMs = Math.max(open.startMs, change.atMs);
          await ledger.append({
            eventId: open.transitionId,
            accountId: open.accountId,
            workspaceId: open.workspaceId,
            environmentId: open.environmentId,
            runId: null,
            meter: "dedicated-environment",
            unit: "ms",
            quantity: endMs - open.startMs,
            intervalStartMs: open.startMs,
            intervalEndMs: endMs,
            priceVersion,
            source: "transitions",
            poolId: pool.poolId,
            poolOwner: pool.poolOwner,
            chargeable: pool.poolOwner === "install" && deployment === "service"
          });
          delete state.open[change.environmentId];
        } catch (error) {
          failure = error;
          break;
        }
      }
      // The cursor moves only when every change was taken in; a repeat of one that was is harmless.
      await options.state.save({ cursor: failure === undefined ? page.cursor : state.cursor, open: state.open });
      if (failure !== undefined) throw failure;
    },
    /** The intervals still open, each up to `nowMs`, with the pool known now. */
    async open(nowMs: number): Promise<Array<OpenRunningInterval & { quantity: number; chargeable: boolean }>> {
      const { open } = await options.state.load();
      return Object.values(open).map((interval) => {
        const pool = interval.poolOwner === "unknown" ? poolOf(interval.environmentId) : interval;
        return { ...interval, ...pool, quantity: Math.max(0, nowMs - interval.startMs), chargeable: pool.poolOwner === "install" && deployment === "service" };
      });
    }
  };
}
