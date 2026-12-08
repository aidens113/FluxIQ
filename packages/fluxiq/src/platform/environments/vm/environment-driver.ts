import { ENVIRONMENT_ID_PATTERN } from "../model/index.ts";
import type { EnvironmentDriverObservation } from "../model/index.ts";
import type { EnvironmentDriverSpec, EnvironmentEnrolmentTickets } from "../runtime/index.ts";
import { vmClientToken } from "./client-token.ts";
import { VmProviderCalls } from "./provider-calls.ts";
import { VmProviderError } from "./provider-error.ts";
import { VM_ENVIRONMENT_TAGS } from "./tags.ts";
import type { VmClock, VmEnvironmentDriver, VmEnvironmentDriverOptions, VmInstance, VmInstanceState, VmOrphan, VmViewerAddress } from "./types.ts";

/** States of a machine that is gone for good: never a resource, never released again. */
const GONE: ReadonlySet<VmInstanceState> = new Set(["terminating", "terminated"]);
const NAME = /^[a-z0-9][a-z0-9_.-]{0,62}$/u;
const SIZE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/u;

const SYSTEM_CLOCK: VmClock = {
  now: () => Date.now(),
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
};

/**
 * The `vm` driver (HC7), production's: one isolated machine per environment
 * at a provider behind the `VmProvider` port, found again from the
 * environment id alone, so no handle is stored and a restarted engine can
 * always ask. A machine carries the `fluxiq:` deployment, environment,
 * account and workspace tags and is created under a client token derived
 * from the deployment, the environment id and a generation, so a repeated
 * create replays the first and an untagged machine is still found through
 * its token.
 *
 * `allocate` creates the machine, adds any tag the provider did not apply,
 * waits until a describe lists it under its tags, and stops it, since a
 * provider starts what it creates; `start` starts it and relays the
 * enrolment ticket through the injected relay, in memory only, never to the
 * provider; a machine whose client did not enrol is stopped again, so it
 * never looks converged. More than one live machine, or one whose tags are
 * incomplete or another environment's, is `partial`, and `release`
 * terminates them all. A machine on its way to running or stopped is
 * `crashed`: allocated and not as asked, so the controller's next call
 * (`start` or `stop`) finishes the change.
 */
export function vmEnvironmentDriver(options: VmEnvironmentDriverOptions): VmEnvironmentDriver {
  return new VmDriver(options);
}

class VmDriver implements VmEnvironmentDriver {
  readonly kind = "vm" as const;
  private readonly options: VmEnvironmentDriverOptions;
  private readonly calls: VmProviderCalls;

  constructor(options: VmEnvironmentDriverOptions) {
    if (!NAME.test(options.deployment)) throw new TypeError("Invalid deployment name");
    if (!SIZE.test(options.size)) throw new TypeError("Invalid machine size");
    if (!Number.isSafeInteger(options.viewerPort) || options.viewerPort < 1 || options.viewerPort > 65_535) throw new TypeError("Invalid viewer port");
    for (const [name, value] of [["settle", options.settleMs], ["stop grace", options.stopGraceMs], ["poll", options.pollMs ?? 1_000]] as const) {
      if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`Invalid ${name} time`);
    }
    this.options = options;
    this.calls = new VmProviderCalls(options.clock ?? SYSTEM_CLOCK, options.settleMs, options.pollMs ?? 1_000);
  }

  async inspect(spec: EnvironmentDriverSpec): Promise<EnvironmentDriverObservation> {
    const machines = await this.live(spec.environmentId);
    if (machines.length === 0) return "absent";
    const machine = this.single(machines, spec);
    if (machine === undefined) return "partial";
    if (machine.state === "running") return "running";
    if (machine.state === "stopped") return "stopped";
    // starting or stopping: allocated, and not yet as it was asked to be.
    return "crashed";
  }

  async allocate(spec: EnvironmentDriverSpec): Promise<void> {
    const existing = await this.live(spec.environmentId);
    if (existing.length > 0) {
      if (this.single(existing, spec) === undefined) throw new Error(`Environment ${spec.environmentId} has partial machines; release them before allocating.`);
      return;
    }
    const tags = this.tagsFor(spec);
    const created = await this.create(spec, tags);
    if (!carries(created, tags)) {
      await this.calls.call(`Tagging environment ${spec.environmentId}'s machine`, () => this.options.provider.tag(created.instanceId, tags));
    }
    let seen = "it is not listed under its tags yet";
    const listed = await this.calls.settle(`Environment ${spec.environmentId}'s new machine showing at ${this.options.provider.name}`, async () => {
      const machine = (await this.byTags(spec.environmentId)).find((candidate) => candidate.instanceId === created.instanceId);
      if (machine !== undefined) seen = `it is listed with tags ${JSON.stringify(machine.tags)}`;
      return machine !== undefined && carries(machine, tags) ? machine : undefined;
    }, () => seen);
    await this.stopMachine(spec, listed);
  }

  async start(spec: EnvironmentDriverSpec, enrolment?: EnvironmentEnrolmentTickets): Promise<void> {
    if (enrolment === undefined) throw new Error(`Environment ${spec.environmentId} cannot start a machine without an enrolment ticket source.`);
    let machine = await this.only(spec, "start");
    if (machine.state === "stopping") machine = await this.stopMachine(spec, machine);
    if (machine.state === "stopped") {
      const { instanceId } = machine;
      await this.calls.call(`Starting environment ${spec.environmentId}'s machine`, () => this.options.provider.start(instanceId));
    }
    const running = await this.awaitMachine(spec, machine.instanceId, (candidate) => candidate.state === "running", "start");
    try {
      await this.options.relay.enrol({ environmentId: spec.environmentId, instanceId: running.instanceId }, enrolment);
    } catch (error) {
      // A machine whose client never enrolled must not look converged: stopped, a later start or reconcile enrols it afresh.
      try {
        await this.stopMachine(spec, running);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], `Environment ${spec.environmentId}'s machine did not enrol at its gateway and could not be stopped again.`);
      }
      throw error;
    }
  }

  async stop(spec: EnvironmentDriverSpec): Promise<void> {
    for (const machine of await this.live(spec.environmentId)) {
      if (machine.state !== "stopped") await this.stopMachine(spec, machine);
    }
  }

  async release(spec: EnvironmentDriverSpec): Promise<void> {
    const machines = await this.live(spec.environmentId);
    if (machines.length === 0) return;
    const instanceIds = machines.map((machine) => machine.instanceId);
    await this.calls.call(`Terminating environment ${spec.environmentId}'s machines`, () => this.options.provider.terminate(instanceIds));
    let left: VmInstance[] = machines;
    await this.calls.settle(`Environment ${spec.environmentId}'s machines terminating`, async () => {
      left = await this.live(spec.environmentId);
      return left.length === 0 ? true : undefined;
    }, () => `the provider still lists ${left.map((machine) => `${machine.instanceId} as ${machine.state}`).join(", ")}`);
  }

  async resize(spec: EnvironmentDriverSpec, size: string): Promise<void> {
    if (typeof size !== "string" || !SIZE.test(size)) throw new TypeError("Invalid machine size");
    const machine = await this.only(spec, "resize");
    if (machine.size === size) return;
    if (machine.state !== "stopped") throw new Error(`Environment ${spec.environmentId}'s machine must be stopped to change its size; it is ${machine.state}.`);
    await this.calls.call(`Resizing environment ${spec.environmentId}'s machine`, () => this.options.provider.resize(machine.instanceId, size));
    await this.awaitMachine(spec, machine.instanceId, (candidate) => candidate.size === size, `change to size ${size}`);
  }

  async findOrphans(knownEnvironmentIds: Iterable<string>): Promise<VmOrphan[]> {
    const known = new Set(knownEnvironmentIds);
    const managed = await this.calls.call(`Listing ${this.options.deployment}'s machines`, () =>
      this.options.provider.describeByTags({ [VM_ENVIRONMENT_TAGS.managedBy]: this.options.deployment }));
    return managed
      .filter((machine) => !GONE.has(machine.state))
      .filter((machine) => {
        const environmentId = machine.tags[VM_ENVIRONMENT_TAGS.environment];
        return environmentId === undefined || !known.has(environmentId);
      })
      .map((machine) => ({ instanceId: machine.instanceId, environmentId: machine.tags[VM_ENVIRONMENT_TAGS.environment], state: machine.state }));
  }

  async viewerAddress(environmentId: string): Promise<VmViewerAddress | undefined> {
    const machines = await this.live(environmentId);
    if (machines.length !== 1) return undefined;
    const [machine] = machines;
    if (machine === undefined || machine.state !== "running" || machine.privateAddress === undefined) return undefined;
    if (machine.tags[VM_ENVIRONMENT_TAGS.environment] !== environmentId || machine.tags[VM_ENVIRONMENT_TAGS.managedBy] !== this.options.deployment) return undefined;
    return { host: machine.privateAddress, port: this.options.viewerPort };
  }

  /**
   * Creates the environment's machine, walking the generations of its client
   * token past those whose machine was terminated: each such token replays
   * its departed machine, so the walk is the same on every repeat and ends at
   * the live machine a repeat made, or at a new one.
   */
  private async create(spec: EnvironmentDriverSpec, tags: Readonly<Record<string, string>>): Promise<VmInstance> {
    for (let generation = 0; ; generation += 1) {
      const clientToken = vmClientToken(this.options.deployment, spec.environmentId, generation);
      const machine = await this.calls.call(`Creating environment ${spec.environmentId}'s machine`, () =>
        this.options.provider.create({ clientToken, size: this.options.size, tags }));
      if (!GONE.has(machine.state)) return machine;
    }
  }

  /**
   * Stops a machine and waits until it is stopped: a machine still starting
   * first finishes starting, and one that has not shut down by itself after
   * the stop grace is forced, as Docker kills a container after its timeout.
   */
  private async stopMachine(spec: EnvironmentDriverSpec, machine: VmInstance): Promise<VmInstance> {
    let current = machine;
    if (current.state === "starting") current = await this.awaitMachine(spec, current.instanceId, (candidate) => candidate.state !== "starting", "finish starting");
    if (current.state === "stopped") return current;
    const { instanceId } = current;
    if (current.state === "running") {
      await this.calls.call(`Stopping environment ${spec.environmentId}'s machine`, () => this.options.provider.stop(instanceId, { force: false }));
    }
    const stopped = await this.calls.poll(async () => {
      const seen = await this.describeOne(spec, instanceId);
      return seen?.state === "stopped" ? seen : undefined;
    }, this.options.stopGraceMs);
    if (stopped !== undefined) return stopped;
    await this.calls.call(`Forcing environment ${spec.environmentId}'s machine to stop`, () => this.options.provider.stop(instanceId, { force: true }));
    return await this.awaitMachine(spec, instanceId, (candidate) => candidate.state === "stopped", "stop after it was forced");
  }

  /** Waits until a describe of the machine satisfies `done`; a machine terminated meanwhile fails the wait at once. */
  private async awaitMachine(spec: EnvironmentDriverSpec, instanceId: string, done: (machine: VmInstance) => boolean, change: string): Promise<VmInstance> {
    let seen = "not listed yet";
    return await this.calls.settle(`Environment ${spec.environmentId}'s machine ${instanceId} to ${change}`, async () => {
      const machine = await this.describeOne(spec, instanceId);
      if (machine === undefined) return undefined;
      seen = `${machine.state} at size ${machine.size}`;
      if (GONE.has(machine.state)) throw new Error(`Environment ${spec.environmentId}'s machine ${instanceId} was terminated while waiting for it to ${change}.`);
      return done(machine) ? machine : undefined;
    }, () => `the provider last reported it ${seen}`);
  }

  /** The machine as the provider describes it now, or undefined while the provider does not show it yet. */
  private async describeOne(spec: EnvironmentDriverSpec, instanceId: string): Promise<VmInstance | undefined> {
    try {
      const machines = await this.calls.call(`Describing environment ${spec.environmentId}'s machine`, () => this.options.provider.describeByIds([instanceId]));
      return machines.find((machine) => machine.instanceId === instanceId);
    } catch (error) {
      // A machine the provider does not list yet (eventual consistency) is the one failure that means "not shown".
      if (error instanceof VmProviderError && error.code === "not-found") return undefined;
      throw error;
    }
  }

  /** The environment's one complete machine, or a failure naming why there is none. */
  private async only(spec: EnvironmentDriverSpec, verb: string): Promise<VmInstance> {
    const machines = await this.live(spec.environmentId);
    if (machines.length === 0) throw new Error(`Environment ${spec.environmentId} has no machine to ${verb}.`);
    const machine = this.single(machines, spec);
    if (machine === undefined) throw new Error(`Environment ${spec.environmentId} has partial machines; release them before trying to ${verb} it.`);
    return machine;
  }

  private single(machines: readonly VmInstance[], spec: EnvironmentDriverSpec): VmInstance | undefined {
    if (machines.length !== 1) return undefined;
    const [machine] = machines;
    return machine !== undefined && carries(machine, this.tagsFor(spec)) ? machine : undefined;
  }

  /**
   * Every live machine of the environment: those listed under its tags, and
   * those created under any generation of its client token (an untagged
   * machine among them). The token walk ends at the first generation the
   * provider lists no machine for.
   */
  private async live(environmentId: string): Promise<VmInstance[]> {
    if (typeof environmentId !== "string" || !ENVIRONMENT_ID_PATTERN.test(environmentId)) throw new TypeError("Invalid environment id");
    const found = new Map<string, VmInstance>();
    for (const machine of await this.byTags(environmentId)) found.set(machine.instanceId, machine);
    for (let generation = 0; ; generation += 1) {
      const clientToken = vmClientToken(this.options.deployment, environmentId, generation);
      const machines = await this.calls.call(`Listing environment ${environmentId}'s machines`, () => this.options.provider.describeByClientToken(clientToken));
      if (machines.length === 0) break;
      for (const machine of machines) if (!found.has(machine.instanceId)) found.set(machine.instanceId, machine);
    }
    return [...found.values()].filter((machine) => !GONE.has(machine.state));
  }

  private async byTags(environmentId: string): Promise<VmInstance[]> {
    return await this.calls.call(`Listing environment ${environmentId}'s machines`, () => this.options.provider.describeByTags({
      [VM_ENVIRONMENT_TAGS.managedBy]: this.options.deployment,
      [VM_ENVIRONMENT_TAGS.environment]: environmentId
    }));
  }

  private tagsFor(spec: EnvironmentDriverSpec): Readonly<Record<string, string>> {
    return {
      [VM_ENVIRONMENT_TAGS.environment]: spec.environmentId,
      [VM_ENVIRONMENT_TAGS.account]: spec.accountId,
      [VM_ENVIRONMENT_TAGS.workspace]: spec.workspaceId,
      [VM_ENVIRONMENT_TAGS.managedBy]: this.options.deployment
    };
  }
}

function carries(machine: VmInstance, tags: Readonly<Record<string, string>>): boolean {
  return Object.entries(tags).every(([key, value]) => machine.tags[key] === value);
}
