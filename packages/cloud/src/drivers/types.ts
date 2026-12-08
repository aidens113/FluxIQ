import type { CommandRunner } from "../command/index.ts";
import type { CloudConfig, CloudDriverName } from "../config/index.ts";
import type { CloudPlan } from "../plan/index.ts";
import type { CloudState } from "../state/index.ts";

/** What a driver works with: the command runner, a line logger, a sleep, and the platform it runs on. */
export type DriverContext = {
  runner: CommandRunner;
  log(line: string): void;
  sleep(ms: number): Promise<void>;
  platform: NodeJS.Platform;
};

/** `up --build` rebuilds Core's image even when it exists. */
export type UpOptions = { build: boolean };

/**
 * `keepData` keeps the volumes, the generated secrets that seal them and the
 * state (a restart that keeps accounts); `keepImages` keeps the built and
 * pulled images (so the next `up` does not rebuild).
 */
export type DownOptions = { keepData: boolean; keepImages: boolean };

/** What `down` removed, by kind, and anything it left with the reason. */
export type DownReport = {
  removed: { containers: number; networks: number; volumes: number; images: number; files: number };
  kept: string[];
};

/** One service as `status` shows it. */
export type ServiceStatus = {
  service: string;
  state: string;
  health: string | null;
  ports: string;
};

/** A deployment's status: where its engine is, each service, the URLs, and how many labelled resources exist. */
export type CloudStatus = {
  project: string;
  phase: CloudState["phase"];
  /** Where the deployment's Docker engine is: "this machine", or the remote account and host. */
  engine: string;
  /** Whether that engine answered; null when it did, else what went wrong. */
  unreachable: string | null;
  services: ServiceStatus[];
  urls: { panel: string; mail: string | null };
  labelled: { containers: number; networks: number; volumes: number; images: number };
};

/**
 * The engine a Compose deployment runs on, as the shared up, down and status
 * see it: this machine's Docker (local-docker), or a remote host's over SSH.
 * Images are always built on this machine; a host that is elsewhere receives
 * them (`deliverImages`), and the bundle written here is placed where Compose
 * runs it (`placeBundle`).
 */
export type DeploymentHost = {
  /** "this machine", or user@host:port. */
  readonly description: string;
  /** Whether images are built on the deployment's own engine (so a build's pulled base images are that engine's). */
  readonly buildsOnEngine: boolean;
  /** Runs `docker` on the deployment's engine. */
  readonly engine: CommandRunner;
  /** Null when the engine answers, else what is wrong, in a sentence. */
  unreachable(): Promise<string | null>;
  /** Puts the bundle written at plan.bundleDir where Compose runs it (plan.composeDir). */
  placeBundle(plan: CloudPlan): Promise<void>;
  /** Whether a bundle is where Compose ran it, so down can stop the services gracefully first. */
  hasBundle(state: CloudState): Promise<boolean>;
  /** Removes the bundle where Compose ran it, when that is not this machine's bundle folder; answers how many folders it removed. */
  removeBundle(state: CloudState): Promise<number>;
  /** Makes images built on this machine present, with the same id, on the deployment's engine. */
  deliverImages(plan: CloudPlan, references: readonly string[]): Promise<void>;
};

/**
 * Where a deployment runs. `plan` decides everything from the config; `up`
 * makes the plan real and answers the recorded state; `down` removes what a
 * state records plus everything carrying the project label; `status` reports.
 * All are idempotent: a second `up` changes nothing, `down` on nothing succeeds.
 */
export type PlatformDriver = {
  readonly name: CloudDriverName;
  /** Runs `docker` against the engine the deployment runs on (the smoke's one-shot containers and checks go through it). */
  readonly engine: CommandRunner;
  plan(config: CloudConfig): CloudPlan;
  up(plan: CloudPlan, options: UpOptions): Promise<CloudState>;
  down(state: CloudState, options: DownOptions): Promise<DownReport>;
  status(state: CloudState): Promise<CloudStatus>;
};
