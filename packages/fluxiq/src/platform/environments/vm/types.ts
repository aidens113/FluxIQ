import type { EnvironmentDriver, EnvironmentDriverSpec, EnvironmentEnrolmentTickets } from "../runtime/index.ts";

/**
 * A machine's lifecycle in words no provider owns. `starting` and `stopping`
 * are on their way; `terminating` and `terminated` are gone for good, so the
 * driver never counts them as resources.
 */
export type VmInstanceState = "starting" | "running" | "stopping" | "stopped" | "terminating" | "terminated";

/** One machine as the provider describes it. */
export type VmInstance = {
  instanceId: string;
  state: VmInstanceState;
  /** The provider's own size name (an instance type on AWS). */
  size: string;
  tags: Readonly<Record<string, string>>;
  /** The machine's address inside the provider's private network. A public address is never carried. */
  privateAddress: string | undefined;
  /** The token the machine was created under, when the provider reports one. */
  clientToken: string | undefined;
};

export type VmCreateRequest = {
  /**
   * Makes the create idempotent: the same token with the same request answers
   * the machine it made the first time, whatever its state now; the same
   * token with another request is `token-conflict`.
   */
  clientToken: string;
  size: string;
  /** Applied with the machine where the provider can; the driver adds any it finds missing. */
  tags: Readonly<Record<string, string>>;
};

/**
 * The provider-neutral port the `vm` driver drives. Every call is one request
 * to the provider; failures are `VmProviderError`s. Describes answer live and
 * departed machines alike, and may lag behind what was just done (eventual
 * consistency): the driver waits for a change to show before it relies on it.
 */
export interface VmProvider {
  /** A short name for messages, such as `aws`. */
  readonly name: string;
  create(request: VmCreateRequest): Promise<VmInstance>;
  /** `not-found` when the provider does not (yet) know one of the ids. */
  describeByIds(instanceIds: readonly string[]): Promise<VmInstance[]>;
  /** Every machine carrying all of `tags`. */
  describeByTags(tags: Readonly<Record<string, string>>): Promise<VmInstance[]>;
  /** Every machine created under `clientToken`, tagged or not. */
  describeByClientToken(clientToken: string): Promise<VmInstance[]>;
  start(instanceId: string): Promise<void>;
  /** `force` ends a machine that did not shut down by itself, as pulling its power would. */
  stop(instanceId: string, options: { force: boolean }): Promise<void>;
  /** Only while the machine is stopped; `incorrect-state` otherwise. */
  resize(instanceId: string, size: string): Promise<void>;
  terminate(instanceIds: readonly string[]): Promise<void>;
  /** Adds or overwrites `tags` on the machine. */
  tag(instanceId: string, tags: Readonly<Record<string, string>>): Promise<void>;
}

/**
 * How a started machine's agent gets its client's enrolment ticket: over the
 * outbound channel the agent opens to the control plane with its machine
 * identity, in memory only. The ticket never goes to the provider (not in
 * user data, a tag, a launch argument or a describe), so nothing the
 * provider records or shows can hold it.
 */
export interface VmEnrolmentRelay {
  /** Answers the agent's asks from `tickets`; resolves once its client is connected and rejects otherwise. */
  enrol(target: VmEnrolmentTarget, tickets: EnvironmentEnrolmentTickets): Promise<void>;
}

export type VmEnrolmentTarget = {
  environmentId: string;
  instanceId: string;
};

/** Where the panel reaches an environment's display socket: the machine's private address, never a public one. */
export type VmViewerAddress = {
  host: string;
  port: number;
};

/** A managed machine no environment record names. */
export type VmOrphan = {
  instanceId: string;
  /** The environment its tags name; undefined when it carries none. */
  environmentId: string | undefined;
  state: VmInstanceState;
};

/** Time, injected so a test can run waits without waiting. */
export type VmClock = {
  now(): number;
  sleep(milliseconds: number): Promise<void>;
};

export type VmEnvironmentDriverOptions = {
  provider: VmProvider;
  /** The deployment's name: the value of every machine's `fluxiq:managed-by` tag, and part of its client tokens. */
  deployment: string;
  /** The size a new machine is created at. */
  size: string;
  relay: VmEnrolmentRelay;
  /** The port the machine's display socket listens on, inside the private network. */
  viewerPort: number;
  /**
   * How long one step may take to show at the provider (a machine becoming
   * visible, starting, a forced stop finishing, a termination showing, a
   * throttled call being let through) before the operation fails with what
   * it last saw. The controller records that observation and a later
   * reconcile carries on from it.
   */
  settleMs: number;
  /** How long a stop waits for the machine to shut down by itself before it forces it. */
  stopGraceMs: number;
  /** The first wait between two looks at the provider; a throttled call doubles it each time. 1000 by default. */
  pollMs?: number;
  clock?: VmClock;
};

/** The `vm` driver: the port, plus the calls only a machine has. */
export interface VmEnvironmentDriver extends EnvironmentDriver {
  readonly kind: "vm";
  /** Changes a stopped environment's machine size; the same size again does nothing. */
  resize(spec: EnvironmentDriverSpec, size: string): Promise<void>;
  /**
   * Every live machine tagged as this deployment's whose environment is not in
   * `knownEnvironmentIds`, or which names no environment. A machine with no
   * tags at all is found only through its environment's client tokens, by
   * that environment's `inspect` and `release`.
   */
  findOrphans(knownEnvironmentIds: Iterable<string>): Promise<VmOrphan[]>;
  /** The running environment's display socket inside the private network, or undefined when it is not running. */
  viewerAddress(environmentId: string): Promise<VmViewerAddress | undefined>;
}
