import { Duplex, PassThrough, type Readable } from "node:stream";
import { DOCKER_ENVIRONMENT_LABELS, DockerEnvironmentDriver, dockerEnvironmentNames } from "../../../environments/index.ts";
import type { DockerCommandRunner, EnvironmentDriverSpec } from "../../../environments/index.ts";
import { verifyComputeSignedImage } from "../../credentials/index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import type { ComputeResources } from "../../model/index.ts";
import { COMPUTE_MIN_DOCKER_MAJOR, parseComputeHostCallArgs } from "../../protocol/index.ts";
import type { ComputeHostEnvironmentReport } from "../../protocol/index.ts";
import type { DockerStreamRunner, HostProfileTransfer } from "../profile/index.ts";
import { computeEnvironmentNetwork } from "./environment-network.ts";
import { readComputeExecutorCall } from "./read-executor-call.ts";
import type {
  ComputeAgentReplacer,
  ComputeExecutorCallName,
  ComputeExecutorCalls,
  ComputeExecutorConfiguration,
  ComputeExecutorEnvironment,
  ComputeExecutorPort,
  ComputeExecutorRecordStore,
  ComputeExecutorSettings,
  ComputeTransferArgs
} from "./types.ts";

export type ComputeHostExecutorOptions = {
  docker: DockerCommandRunner;
  streams: DockerStreamRunner;
  profiles: HostProfileTransfer;
  settings: ComputeExecutorSettings;
  store: ComputeExecutorRecordStore;
  replaceAgent: ComputeAgentReplacer;
};

const VIEWER_RELAY = Object.freeze(["fluxiq-runner", "viewer-relay"]);
const NO_ROOM: ComputeResources = Object.freeze({ memoryBytes: 0, cpus: 0, diskBytes: 0 });

/**
 * The compute host's executor (M5): the only process that holds the Docker socket, reached only by
 * the agent over a Unix socket. It accepts only the typed operations, reads each one's arguments
 * again, and drives environments through the `docker` driver with its fixed hardening, each on its
 * own network (M3, M4), from a runner image whose signature verifies against the release keys pinned
 * at join (H1). The epoch an environment was allocated for is kept in its record; a call for another
 * epoch is refused (fencing).
 */
export class ComputeHostExecutor implements ComputeExecutorPort {
  private constructor(private readonly options: ComputeHostExecutorOptions, private configuration: ComputeExecutorConfiguration | null) {}

  /** Opens the executor once Docker answers with an Engine of at least `COMPUTE_MIN_DOCKER_MAJOR` (L4). */
  static async open(options: ComputeHostExecutorOptions): Promise<ComputeHostExecutor> {
    const version = await options.docker.run(["version", "--format", "{{.Server.Version}}"]);
    const major = Number.parseInt(version.stdout.trim().split(".")[0] ?? "", 10);
    if (version.code !== 0 || !Number.isSafeInteger(major)) throw new ComputeRefusal("not-allowed", "Docker did not answer on this host. Start Docker and run the compute host again.");
    if (major < COMPUTE_MIN_DOCKER_MAJOR) throw new ComputeRefusal("not-allowed", `This host runs Docker Engine ${version.stdout.trim()}; compute hosts need ${COMPUTE_MIN_DOCKER_MAJOR}.0 or newer.`);
    return new ComputeHostExecutor(options, (await options.store.read()).configuration);
  }

  async call<N extends ComputeExecutorCallName>(call: N, args: ComputeExecutorCalls[N]["args"]): Promise<ComputeExecutorCalls[N]["result"]> {
    const request = readComputeExecutorCall(call, args);
    switch (request.call) {
      case "host.configure": return this.configure(request.args) as Promise<ComputeExecutorCalls[N]["result"]>;
      case "environment.allocate": return this.allocate(request.args) as Promise<ComputeExecutorCalls[N]["result"]>;
      case "environment.start": return this.start(request.args) as Promise<ComputeExecutorCalls[N]["result"]>;
      case "environment.stop": return this.stop(request.args) as Promise<ComputeExecutorCalls[N]["result"]>;
      case "environment.release": return this.release(request.args) as Promise<ComputeExecutorCalls[N]["result"]>;
      case "environment.inspect": return this.inspect(request.args.environmentId).then((report) => ({ report })) as Promise<ComputeExecutorCalls[N]["result"]>;
      case "host.revoked": return this.revoked() as Promise<ComputeExecutorCalls[N]["result"]>;
      case "agent.update": return this.update(request.args) as Promise<ComputeExecutorCalls[N]["result"]>;
      case "host.inventory": return this.inventory() as Promise<ComputeExecutorCalls[N]["result"]>;
      case "host.capacity": return this.capacity() as Promise<ComputeExecutorCalls[N]["result"]>;
    }
  }

  exportProfile(args: ComputeTransferArgs): Readable {
    const out = new PassThrough();
    this.transferTarget(args).then((container) => {
      const exported = this.options.profiles.export({ container, exclude: this.configuration?.exclude ?? [], maxBytes: args.maxBytes });
      exported.on("error", (error) => out.destroy(error));
      exported.pipe(out);
    }, (error: unknown) => out.destroy(error instanceof Error ? error : new Error(String(error))));
    return out;
  }

  async importProfile(args: ComputeTransferArgs, source: Readable): Promise<{ bytes: number }> {
    const container = await this.transferTarget(args);
    return this.options.profiles.import({ container, source, maxBytes: args.maxBytes });
  }

  openViewer(args: { environmentId: string; epoch: number }): Duplex {
    const input = new PassThrough();
    const output = new PassThrough();
    this.held(parseComputeHostCallArgs("environment.start", args)).then(async (environment) => {
      if (await this.driver(environment).inspect(this.spec(environment.environmentId)) !== "running") throw new ComputeRefusal("not-allowed", "The environment is not running.");
      const { container } = dockerEnvironmentNames(this.options.settings.project, environment.environmentId);
      const relay = this.options.streams.stream(["exec", "--interactive", container, ...VIEWER_RELAY], input);
      relay.stdout.pipe(output);
      relay.done.then((result) => {
        if (result.code !== 0) output.destroy(new Error(`The viewer relay ended (exit ${result.code}).`));
      }, (error: unknown) => output.destroy(error instanceof Error ? error : new Error(String(error))));
    }).catch((error: unknown) => output.destroy(error instanceof Error ? error : new Error(String(error))));
    return Duplex.from({ readable: output, writable: input });
  }

  private async configure(args: ComputeExecutorConfiguration): Promise<{ ok: true }> {
    const { settings } = this.options;
    verifyComputeSignedImage(args.runnerImage, { repository: settings.imageRepository, keys: settings.releaseKeys });
    await this.must(["pull", args.runnerImage.reference], "Pulling the runner image");
    const record = await this.options.store.read();
    await this.options.store.write({ ...record, configuration: args });
    this.configuration = args;
    return { ok: true };
  }

  private async allocate(args: ComputeExecutorCalls["environment.allocate"]["args"]): Promise<{ ok: true }> {
    if (this.configuration === null) throw new ComputeRefusal("not-allowed", "This host has not been configured yet.");
    const { totals } = this.options.settings;
    if (args.limits.memoryBytes > totals.memoryBytes || args.limits.cpus > totals.cpus || args.limits.diskBytes > totals.diskBytes) {
      throw new ComputeRefusal("not-allowed", "The environment's limits do not fit this host.");
    }
    const record = await this.options.store.read();
    const existing = record.environments.find((environment) => environment.environmentId === args.environmentId);
    if (existing !== undefined && existing.epoch !== args.epoch) throw new ComputeRefusal("not-allowed", `Environment ${args.environmentId} is held here for another start; release it first.`);
    const environment: ComputeExecutorEnvironment = { environmentId: args.environmentId, epoch: args.epoch, limits: args.limits };
    if (existing === undefined) await this.options.store.write({ ...record, environments: [...record.environments, environment] });
    await this.ensureNetwork(args.environmentId);
    await this.driver(environment).allocate(this.spec(args.environmentId));
    return { ok: true };
  }

  private async start(args: ComputeExecutorCalls["environment.start"]["args"]): Promise<{ ok: true }> {
    const environment = await this.held(args);
    let given = false;
    await this.driver(environment).start(this.spec(environment.environmentId), {
      takeEnrolmentTicket: () => {
        // One ticket per start: a second ask means the runner restarted its enrolment, which needs a fresh start.
        if (given) throw new ComputeRefusal("not-allowed", "The runner asked for a second enrolment ticket.");
        given = true;
        return args.ticket;
      }
    });
    return { ok: true };
  }

  private async stop(args: { environmentId: string; epoch: number }): Promise<{ ok: true }> {
    const environment = await this.held(args);
    await this.driver(environment).stop(this.spec(environment.environmentId));
    return { ok: true };
  }

  private async release(args: { environmentId: string; epoch: number | null }): Promise<{ ok: true }> {
    const record = await this.options.store.read();
    const existing = record.environments.find((environment) => environment.environmentId === args.environmentId);
    if (args.epoch !== null && existing !== undefined && existing.epoch !== args.epoch) throw new ComputeRefusal("not-allowed", `Environment ${args.environmentId} is held here for another start.`);
    await this.driver(existing ?? { environmentId: args.environmentId, epoch: 0, limits: NO_ROOM }).release(this.spec(args.environmentId));
    const network = computeEnvironmentNetwork.name(this.options.settings.project, args.environmentId);
    if ((await this.options.docker.run(["network", "inspect", network])).code === 0) await this.must(["network", "rm", network], "Removing the environment's network");
    await this.options.store.write({ ...record, environments: record.environments.filter((environment) => environment.environmentId !== args.environmentId) });
    return { ok: true };
  }

  private async inspect(environmentId: string): Promise<ComputeHostEnvironmentReport | null> {
    const record = await this.options.store.read();
    const existing = record.environments.find((environment) => environment.environmentId === environmentId);
    const observation = await this.driver(existing ?? { environmentId, epoch: 0, limits: NO_ROOM }).inspect(this.spec(environmentId));
    if (existing === undefined && observation === "absent") return null;
    return { environmentId, epoch: existing?.epoch ?? 0, observation };
  }

  private async inventory(): Promise<{ environments: ComputeHostEnvironmentReport[] }> {
    const record = await this.options.store.read();
    const environments: ComputeHostEnvironmentReport[] = [];
    for (const environment of record.environments) {
      const report = await this.inspect(environment.environmentId);
      if (report !== null) environments.push(report);
    }
    return { environments };
  }

  private async capacity(): Promise<{ reported: ComputeResources; inUse: ComputeResources }> {
    const record = await this.options.store.read();
    const inUse = record.environments.reduce((sum, environment) => ({
      memoryBytes: sum.memoryBytes + environment.limits.memoryBytes,
      cpus: sum.cpus + environment.limits.cpus,
      diskBytes: sum.diskBytes + environment.limits.diskBytes
    }), NO_ROOM);
    return { reported: this.options.settings.totals, inUse };
  }

  /** Removes every container, volume and network of this install's project, and forgets them (a courtesy on revocation). */
  private async revoked(): Promise<{ ok: true }> {
    const project = `label=${DOCKER_ENVIRONMENT_LABELS.project}=${this.options.settings.project}`;
    const containers = lines((await this.must(["ps", "--all", "--no-trunc", "--filter", project, "--format", "{{.ID}} {{.State}}"], "Listing containers")).split(/\r?\n/u).map((line) => line.split(/\s+/u)[0] ?? "").join("\n"));
    if (containers.length > 0) await this.must(["rm", "--force", ...containers], "Removing containers");
    const volumes = lines(await this.must(["volume", "ls", "--quiet", "--filter", project], "Listing volumes"));
    if (volumes.length > 0) await this.must(["volume", "rm", "--force", ...volumes], "Removing volumes");
    const networks = lines(await this.must(["network", "ls", "--quiet", "--filter", project], "Listing networks"));
    if (networks.length > 0) await this.must(["network", "rm", ...networks], "Removing networks");
    await this.options.store.write({ configuration: null, environments: [] });
    return { ok: true };
  }

  private async update(args: ComputeExecutorCalls["agent.update"]["args"]): Promise<{ ok: true }> {
    const { settings } = this.options;
    if (settings.updates === "manual") throw new ComputeRefusal("not-allowed", "Updates on this host wait for its operator (--updates manual).");
    verifyComputeSignedImage(args.image, { repository: settings.imageRepository, keys: settings.releaseKeys });
    await this.must(["pull", args.image.reference], "Pulling the agent image");
    await this.options.replaceAgent(args.image.reference);
    return { ok: true };
  }

  private async transferTarget(args: ComputeTransferArgs): Promise<string> {
    const environment = await this.held(parseComputeHostCallArgs("environment.stop", { environmentId: args.environmentId, epoch: args.epoch }));
    if (await this.driver(environment).inspect(this.spec(environment.environmentId)) !== "stopped") throw new ComputeRefusal("not-allowed", "A profile moves only while its environment is stopped.");
    return dockerEnvironmentNames(this.options.settings.project, environment.environmentId).container;
  }

  private async held(args: { environmentId: string; epoch: number }): Promise<ComputeExecutorEnvironment> {
    const record = await this.options.store.read();
    const environment = record.environments.find((candidate) => candidate.environmentId === args.environmentId);
    if (environment === undefined) throw new ComputeRefusal("not-found", `Environment ${args.environmentId} is not on this host.`);
    if (environment.epoch !== args.epoch) throw new ComputeRefusal("not-allowed", `Environment ${args.environmentId} is held here for another start.`);
    return environment;
  }

  private async ensureNetwork(environmentId: string): Promise<void> {
    const { project } = this.options.settings;
    const network = computeEnvironmentNetwork.name(project, environmentId);
    computeEnvironmentNetwork.assertOwn(project, network);
    if ((await this.options.docker.run(["network", "inspect", network])).code === 0) return;
    await this.must([
      "network", "create", "--driver", "bridge",
      "--label", `${DOCKER_ENVIRONMENT_LABELS.project}=${project}`,
      "--label", `${DOCKER_ENVIRONMENT_LABELS.environment}=${environmentId}`,
      "--opt", "com.docker.network.bridge.enable_icc=false",
      network
    ], "Creating the environment's network");
  }

  private driver(environment: ComputeExecutorEnvironment): DockerEnvironmentDriver {
    const { settings } = this.options;
    const { configuration } = this;
    const network = computeEnvironmentNetwork.name(settings.project, environment.environmentId);
    computeEnvironmentNetwork.assertOwn(settings.project, network);
    const authority = configuration?.reach.authority ?? null;
    return new DockerEnvironmentDriver({
      docker: this.options.docker,
      project: settings.project,
      // Inspect, stop and release find resources by label; only allocate creates from the image, after configure.
      image: configuration?.runnerImage.reference ?? "unconfigured",
      network,
      reach: {
        publicOrigin: configuration?.reach.publicOrigin ?? "",
        gatewayUrl: configuration?.reach.gatewayUrl ?? "",
        resolveOriginTo: configuration?.reach.resolveOriginTo ?? null,
        readAuthority: authority === null ? null : async () => authority
      },
      limits: { memory: String(environment.limits.memoryBytes), cpus: String(environment.limits.cpus), pids: settings.pidsPerEnvironment },
      stopTimeoutSeconds: configuration?.stopTimeoutSeconds ?? 1
    });
  }

  private spec(environmentId: string): EnvironmentDriverSpec {
    // The driver keys every call by environment id alone; tenancy is Core's, never the host's.
    return { environmentId, accountId: "host", workspaceId: "host" };
  }

  private async must(args: readonly string[], step: string): Promise<string> {
    const result = await this.options.docker.run(args);
    if (result.code !== 0) throw new ComputeRefusal("not-allowed", `${step} failed (docker exited ${result.code}).`);
    return result.stdout;
  }
}

function lines(text: string): string[] {
  return text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
}
