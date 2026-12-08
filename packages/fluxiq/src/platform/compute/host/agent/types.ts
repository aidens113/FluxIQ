import type { ComputeSocket } from "../../channel/index.ts";
import type { ComputeHostKey, ComputeReleaseKey } from "../../credentials/index.ts";
import type { ComputeHostFacts } from "../../model/index.ts";
import type { ComputeExecutorPort } from "../executor/index.ts";

/** What a host keeps in its state volume besides its key: nothing in it is a secret (L1, M4). */
export type ComputeAgentState = {
  hostId: string;
  /** The install this host joined and the origin it dialled; a challenge naming another is refused. */
  installId: string;
  origin: string;
  /** A company's own public root (`--ca`), or null. */
  authority: string | null;
  /** The last credential counter Core gave; returned on each renewal (M6). */
  counter: number;
  imageRepository: string;
  project: string;
  releaseKeys: ComputeReleaseKey[];
  updates: "automatic" | "manual";
};

/** One JSON answer from the panel's compute API. */
export type ComputeHttpAnswer = { status: number; body: unknown };

/** The agent's HTTPS calls to its origin (the challenge and the credential routes). */
export type ComputeAgentHttp = {
  get(path: string, bearer?: string): Promise<ComputeHttpAnswer>;
  post(path: string, body: unknown): Promise<ComputeHttpAnswer>;
};

/** Why the agent stopped for good: removed, suspect (it must join again), or asked to stop. */
export type ComputeAgentEnding = "revoked" | "suspect" | "stopped";

export type ComputeHostAgentOptions = {
  state: ComputeAgentState;
  key: ComputeHostKey;
  executor: ComputeExecutorPort;
  facts(): Promise<ComputeHostFacts>;
  http: ComputeAgentHttp;
  /** Opens a WebSocket to the origin at `path` with these headers. */
  dial(path: string, headers: Readonly<Record<string, string>>): Promise<ComputeSocket>;
  /** Persists the newest credential counter in the state volume. */
  saveCounter(counter: number): Promise<void>;
  /** Deletes the host key after revocation (a courtesy; security never depends on it). */
  forgetKey(): Promise<void>;
  /** The protocol version this agent speaks; the current one by default. */
  protocol?: number;
  random?(): number;
  sleep?(ms: number, signal: AbortSignal): Promise<void>;
  now?(): number;
  /** Plain lines for the operator; never a token, credential, ticket or key. */
  log?(line: string): void;
};
