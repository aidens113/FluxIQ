import { computeFrameFields as f, isComputeHostCallName, parseComputeHostCallArgs } from "../../protocol/index.ts";
import type { ComputeExecutorCallName, ComputeExecutorCalls } from "./types.ts";

/** One executor operation with its arguments read. */
export type ComputeExecutorRequest = { [N in ComputeExecutorCallName]: { call: N; args: ComputeExecutorCalls[N]["args"] } }[ComputeExecutorCallName];

const OWN = ["host.inventory", "host.capacity"] as const;

/**
 * Reads an operation the agent asked for, as strictly as Core's frames are read: the executor does
 * not trust the network-facing agent (M5). Calls outside the executor's list are refused, so a
 * compromised agent can ask for nothing Core itself could not.
 */
export function readComputeExecutorCall(call: string, args: unknown): ComputeExecutorRequest {
  if (call === "environment.start") {
    const bag = f.record(args, ["environmentId", "epoch", "ticket"], call);
    return { call, args: { environmentId: f.environmentId(bag, "environmentId", call), epoch: f.count(bag, "epoch", call), ticket: f.text(bag, "ticket", call) } };
  }
  if ((OWN as readonly string[]).includes(call)) {
    f.record(args, [], call);
    return { call: call as (typeof OWN)[number], args: {} };
  }
  const executes = ["host.configure", "environment.allocate", "environment.stop", "environment.release", "environment.inspect", "host.revoked", "agent.update"] as const;
  if (!isComputeHostCallName(call) || !(executes as readonly string[]).includes(call)) throw f.refuse("executor", `"${call}" is not an operation the executor performs`);
  return { call, args: parseComputeHostCallArgs(call, args) } as ComputeExecutorRequest;
}
