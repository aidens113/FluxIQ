import { computeFrameFields as f } from "./frame-fields.ts";
import { parseComputeSignedImage } from "./signed-image.ts";
import type { ComputeHostCallName, ComputeHostCalls, ComputeRunnerReach } from "./types.ts";

type ArgsOf = { [N in ComputeHostCallName]: (value: unknown, where: string) => ComputeHostCalls[N]["args"] };

function reach(value: unknown, where: string): ComputeRunnerReach {
  const bag = f.record(value, ["publicOrigin", "gatewayUrl", "resolveOriginTo", "authority"], where);
  return {
    publicOrigin: f.text(bag, "publicOrigin", where),
    gatewayUrl: f.text(bag, "gatewayUrl", where),
    resolveOriginTo: f.nullableText(bag, "resolveOriginTo", where),
    authority: f.nullableText(bag, "authority", where)
  };
}

function environmentEpoch(value: unknown, where: string): { environmentId: string; epoch: number } {
  const bag = f.record(value, ["environmentId", "epoch"], where);
  return { environmentId: f.environmentId(bag, "environmentId", where), epoch: f.count(bag, "epoch", where) };
}

function transfer(value: unknown, where: string): { environmentId: string; epoch: number; streamId: string; maxBytes: number } {
  const bag = f.record(value, ["environmentId", "epoch", "streamId", "maxBytes"], where);
  return {
    environmentId: f.environmentId(bag, "environmentId", where),
    epoch: f.count(bag, "epoch", where),
    streamId: f.token(bag, "streamId", where),
    maxBytes: f.count(bag, "maxBytes", where)
  };
}

const ARGS: ArgsOf = {
  "host.configure": (value, where) => {
    const bag = f.record(value, ["runnerImage", "reach", "stopTimeoutSeconds", "exclude"], where);
    const stopTimeoutSeconds = f.count(bag, "stopTimeoutSeconds", where);
    if (stopTimeoutSeconds < 1) throw f.refuse(where, "\"stopTimeoutSeconds\" must be at least 1");
    const exclude = f.list(bag, "exclude", where).map((entry, index) => {
      if (typeof entry !== "string" || entry === "" || !entry.startsWith("/") || entry.split("/").includes("..")) throw f.refuse(where, `"exclude[${index}]" must be an absolute path inside the profile`);
      return entry;
    });
    return { runnerImage: parseComputeSignedImage(bag["runnerImage"], `${where}.runnerImage`), reach: reach(bag["reach"], `${where}.reach`), stopTimeoutSeconds, exclude };
  },
  "environment.allocate": (value, where) => {
    const bag = f.record(value, ["environmentId", "epoch", "limits"], where);
    return { environmentId: f.environmentId(bag, "environmentId", where), epoch: f.count(bag, "epoch", where), limits: f.resources(bag["limits"], `${where}.limits`) };
  },
  "environment.start": environmentEpoch,
  "environment.stop": environmentEpoch,
  "environment.release": (value, where) => {
    const bag = f.record(value, ["environmentId", "epoch"], where);
    return { environmentId: f.environmentId(bag, "environmentId", where), epoch: f.nullableCount(bag, "epoch", where) };
  },
  "environment.inspect": (value, where) => {
    const bag = f.record(value, ["environmentId"], where);
    return { environmentId: f.environmentId(bag, "environmentId", where) };
  },
  "profile.export": transfer,
  "profile.import": transfer,
  "viewer.open": (value, where) => {
    const bag = f.record(value, ["environmentId", "epoch", "streamId"], where);
    return { environmentId: f.environmentId(bag, "environmentId", where), epoch: f.count(bag, "epoch", where), streamId: f.token(bag, "streamId", where) };
  },
  "host.drain": (value, where) => ({ draining: f.flag(f.record(value, ["draining"], where), "draining", where) }),
  "host.revoked": (value, where) => ({ reason: f.text(f.record(value, ["reason"], where), "reason", where) }),
  "agent.update": (value, where) => ({ image: parseComputeSignedImage(f.record(value, ["image"], where)["image"], `${where}.image`) })
};

/** The names of the calls Core may make on a host: the allow-list. Every other name is refused. */
export const COMPUTE_HOST_CALL_NAMES: readonly ComputeHostCallName[] = Object.freeze(Object.keys(ARGS) as ComputeHostCallName[]);

/** Whether `name` is one of the calls a host accepts. */
export function isComputeHostCallName(name: string): name is ComputeHostCallName {
  return Object.hasOwn(ARGS, name);
}

/** Reads one call's arguments strictly; an unknown call name or any extra field is refused. */
export function parseComputeHostCallArgs<N extends ComputeHostCallName>(call: N, args: unknown): ComputeHostCalls[N]["args"] {
  if (!isComputeHostCallName(call)) throw f.refuse("call", `"${String(call)}" is not a call a host accepts`);
  return ARGS[call](args, call) as ComputeHostCalls[N]["args"];
}
