import type { Duplex, Readable } from "node:stream";
import type { ComputeReleaseKey } from "../../credentials/index.ts";
import type { ComputeResources } from "../../model/index.ts";
import type { ComputeHostCalls, ComputeHostEnvironmentReport, ComputeRunnerReach, ComputeSignedImage } from "../../protocol/index.ts";

/** What the executor does for the agent: the host calls that touch Docker, plus the host's own reports. */
export type ComputeExecutorCalls = {
  "host.configure": ComputeHostCalls["host.configure"];
  "environment.allocate": ComputeHostCalls["environment.allocate"];
  /** The ticket the agent fetched from Core for this start; handed to the runner on standard input only. */
  "environment.start": { args: { environmentId: string; epoch: number; ticket: string }; result: { ok: true } };
  "environment.stop": ComputeHostCalls["environment.stop"];
  "environment.release": ComputeHostCalls["environment.release"];
  "environment.inspect": ComputeHostCalls["environment.inspect"];
  "host.revoked": ComputeHostCalls["host.revoked"];
  "agent.update": ComputeHostCalls["agent.update"];
  "host.inventory": { args: Record<string, never>; result: { environments: ComputeHostEnvironmentReport[] } };
  "host.capacity": { args: Record<string, never>; result: { reported: ComputeResources; inUse: ComputeResources } };
};

export type ComputeExecutorCallName = keyof ComputeExecutorCalls;

export type ComputeTransferArgs = { environmentId: string; epoch: number; maxBytes: number };

/**
 * The executor as the agent reaches it: over a Unix socket in production (M5), in process in tests.
 * The executor reads every argument again itself: the network-facing agent is not trusted.
 */
export interface ComputeExecutorPort {
  call<N extends ComputeExecutorCallName>(call: N, args: ComputeExecutorCalls[N]["args"]): Promise<ComputeExecutorCalls[N]["result"]>;
  exportProfile(args: ComputeTransferArgs): Readable;
  importProfile(args: ComputeTransferArgs, source: Readable): Promise<{ bytes: number }>;
  openViewer(args: { environmentId: string; epoch: number }): Duplex;
}

/** Fixed at join and kept in the state volume (M4): never changed by anything Core sends. */
export type ComputeExecutorSettings = {
  /** The Docker project every resource of this install carries; its networks are `<project>-net-<environmentId>`. */
  project: string;
  /** Images run here come from this repository or below it (`<repository>/<name>@sha256:...`). */
  imageRepository: string;
  releaseKeys: ComputeReleaseKey[];
  /** `manual`: an `agent.update` waits for a local operator. */
  updates: "automatic" | "manual";
  /** The machine's totals as measured at start; an environment's limits must fit them. */
  totals: ComputeResources;
  /** Process limit of each environment's container. */
  pidsPerEnvironment: number;
};

/** One environment this executor holds, by the epoch it was allocated for. */
export type ComputeExecutorEnvironment = { environmentId: string; epoch: number; limits: ComputeResources };

/** What `host.configure` set: the verified runner image and how runners reach their gateway. */
export type ComputeExecutorConfiguration = { runnerImage: ComputeSignedImage; reach: ComputeRunnerReach; stopTimeoutSeconds: number; exclude: string[] };

/** The executor's durable record, in the state volume. */
export type ComputeExecutorRecord = { configuration: ComputeExecutorConfiguration | null; environments: ComputeExecutorEnvironment[] };

/** Reads and writes the executor's record; a JSON file in production, memory in tests. */
export interface ComputeExecutorRecordStore {
  read(): Promise<ComputeExecutorRecord>;
  write(record: ComputeExecutorRecord): Promise<void>;
}

/** Starts the replacement of the agent and executor with a verified, pulled image (`agent.update`). */
export type ComputeAgentReplacer = (image: string) => Promise<void>;
