import type { ComputeCredentialDeps } from "../credentials/index.ts";
import type { ComputeHostEvent } from "../protocol/index.ts";

/** One line of what the channel did; never a token, credential, ticket or key. */
export type ComputeChannelLogEntry = { hostId: string | null; kind: string; detail: string };

/** What the fleet side tells the channel; the channel trusts a host's words only within these answers. */
export type ComputeChannelPlacements = {
  /** Whether this environment is placed on this host now, at this epoch when one is given (B4). */
  ownsEnvironment(hostId: string, environmentId: string, epoch?: number): Promise<boolean>;
};

export type ComputeChannelOptions = {
  credentials: ComputeCredentialDeps;
  placements: ComputeChannelPlacements;
  /** Mints one runner enrolment ticket for an environment placed on the host (`EnvironmentEnrolment`). */
  enrolmentTicket(hostId: string, environmentId: string, epoch: number): Promise<string>;
  /** A host's events, already limited to its own environments. */
  onEvent?(hostId: string, event: ComputeHostEvent): void;
  /** Ends the gateway trust of every environment on a revoked host and marks its placements lost (M1). */
  onHostRevoked?(hostId: string): Promise<void>;
  /** Liveness: how often Core pings; two missed pongs end the connection. 15 s by default. */
  pingEveryMs?: number;
  log?(entry: ComputeChannelLogEntry): void;
};
