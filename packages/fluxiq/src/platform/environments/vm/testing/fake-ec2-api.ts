import { Ec2ApiError } from "../aws/index.ts";
import type {
  Ec2Api,
  Ec2DescribeInstancesInput,
  Ec2DescribeInstancesOutput,
  Ec2Instance,
  Ec2InstanceStateName,
  Ec2RunInstancesInput,
  Ec2RunInstancesOutput,
  Ec2Tag
} from "../aws/index.ts";

export type FakeEc2Operation = keyof Ec2Api;

/** How the fake's machines answer a stop: `normal` stops them; `until-forced` keeps them stopping until a forced stop; `never` keeps them stopping for good. */
export type FakeEc2StopBehaviour = "normal" | "until-forced" | "never";

type Machine = {
  id: string;
  type: string;
  state: Ec2InstanceStateName;
  tags: Map<string, string>;
  clientToken: string;
  privateIp: string;
  /** Describes the machine stays invisible to, as EC2 lags behind a create. */
  hiddenFor: number;
  /** A stop that is not finishing. */
  stuck: boolean;
};

/**
 * Amazon EC2 in memory, for proving the `vm` driver's AWS adapter without a
 * cloud: machines with EC2's states, tags, client tokens and private
 * addresses, and the calls the adapter makes, every one recorded. Each
 * DescribeInstances answers, then moves every machine one step on
 * (`pending` to `running`, `stopping` to `stopped`, `shutting-down` to
 * `terminated`), so a waiter sees the passing state once. A request it does
 * not model fails, so an adapter change that needs more is loud.
 *
 * Fault injection: a create that makes its machine and fails before its tags
 * are applied (EC2 applies tag specifications with the launch, so this
 * stands for a lost answer, and for any provider that tags in a second
 * step); throttling of the next calls of an operation; describes lagging
 * behind a create; stops that finish only when forced, or never; and public
 * addresses on running machines, to prove they never reach the driver.
 */
export class FakeEc2Api implements Ec2Api {
  /** Every request, in order, as it was given. */
  readonly calls: Array<{ operation: FakeEc2Operation; input: unknown }> = [];
  /** How many describes a newly created machine stays invisible to. */
  describeLag = 0;
  stopBehaviour: FakeEc2StopBehaviour = "normal";
  /** Gives running machines a public address too, as a misconfigured subnet would. */
  publicAddresses = false;
  /** Machines per DescribeInstances page, so a test can prove paging; every match on one page when unset. */
  pageSize: number | undefined = undefined;
  private readonly machines = new Map<string, Machine>();
  private readonly tokens = new Map<string, { id: string; request: string }>();
  private readonly throttled = new Map<FakeEc2Operation, number>();
  private createFault: string | null = null;
  private count = 0;

  /** The next RunInstances makes its machine without tags, then fails with `code`. */
  failNextCreateBeforeTagging(code: string): void {
    this.createFault = code;
  }

  /** The next `times` calls of `operation` fail with `RequestLimitExceeded`. */
  throttleNext(operation: FakeEc2Operation, times: number): void {
    this.throttled.set(operation, times);
  }

  /** A machine made outside the driver (by hand, or by an older deployment), already running. */
  seed(tags: Readonly<Record<string, string>>, clientToken = ""): string {
    const machine = this.make("t3.medium", clientToken, new Map(Object.entries(tags)));
    machine.state = "running";
    machine.hiddenFor = 0;
    return machine.id;
  }

  /** What EC2 would describe for the machine now, without advancing anything; undefined when it does not exist. */
  machine(instanceId: string): Ec2Instance | undefined {
    const machine = this.machines.get(instanceId);
    return machine === undefined ? undefined : this.view(machine);
  }

  /** Every machine, in creation order, described as EC2 would. */
  all(): Ec2Instance[] {
    return [...this.machines.values()].map((machine) => this.view(machine));
  }

  /** Every request and every machine as EC2 would show them: what the provider could ever record or reveal. */
  recordedText(): string {
    return [...this.calls.map((call) => JSON.stringify(call)), ...this.all().map((instance) => JSON.stringify(instance))].join("\n");
  }

  async runInstances(input: Ec2RunInstancesInput): Promise<Ec2RunInstancesOutput> {
    this.enter("runInstances", input);
    const { ClientToken: token, ...rest } = input;
    const request = JSON.stringify(rest);
    const earlier = this.tokens.get(token);
    if (earlier !== undefined) {
      if (earlier.request !== request) throw new Ec2ApiError("IdempotentParameterMismatch", `The client token ${token} was used with different parameters.`);
      return { Instances: [this.view(this.machines.get(earlier.id)!)] };
    }
    const fault = this.createFault;
    this.createFault = null;
    const instanceTags = input.TagSpecifications.find((specification) => specification.ResourceType === "instance")?.Tags ?? [];
    const machine = this.make(input.InstanceType, token, fault === null ? new Map(instanceTags.map((tag) => [tag.Key, tag.Value])) : new Map());
    this.tokens.set(token, { id: machine.id, request });
    if (fault !== null) throw new Ec2ApiError(fault, "The request failed after the instance was launched.");
    return { Instances: [this.view(machine)] };
  }

  async describeInstances(input: Ec2DescribeInstancesInput): Promise<Ec2DescribeInstancesOutput> {
    this.enter("describeInstances", input);
    try {
      return this.answer(input);
    } finally {
      // Time passes for every describe the fake answered, a NotFound one included.
      this.advance();
    }
  }

  private answer(input: Ec2DescribeInstancesInput): Ec2DescribeInstancesOutput {
    const visible = [...this.machines.values()].filter((machine) => machine.hiddenFor === 0);
    let matching: Machine[];
    if (input.InstanceIds !== undefined) {
      matching = input.InstanceIds.map((id) => {
        const machine = visible.find((candidate) => candidate.id === id);
        if (machine === undefined) throw new Ec2ApiError("InvalidInstanceID.NotFound", `The instance ID '${id}' does not exist`);
        return machine;
      });
    } else {
      matching = visible.filter((machine) => (input.Filters ?? []).every((filter) => filter.Values.includes(this.filterValue(machine, filter.Name) ?? "\u0000")));
    }
    const start = input.NextToken === undefined ? 0 : Number(input.NextToken);
    const end = this.pageSize === undefined ? matching.length : start + this.pageSize;
    const page = matching.slice(start, end);
    const output: Ec2DescribeInstancesOutput = { Reservations: page.map((machine) => ({ Instances: [this.view(machine)] })) };
    if (end < matching.length) output.NextToken = String(end);
    return output;
  }

  async startInstances(input: { InstanceIds: string[] }): Promise<unknown> {
    this.enter("startInstances", input);
    for (const machine of this.find(input.InstanceIds)) {
      if (machine.state === "stopped") machine.state = "pending";
      else if (machine.state !== "pending" && machine.state !== "running") throw incorrect(machine);
    }
    return {};
  }

  async stopInstances(input: { InstanceIds: string[]; Force: boolean }): Promise<unknown> {
    this.enter("stopInstances", input);
    for (const machine of this.find(input.InstanceIds)) {
      if (machine.state === "running") {
        machine.state = "stopping";
        machine.stuck = this.stopBehaviour !== "normal";
      } else if (machine.state !== "stopping" && machine.state !== "stopped") {
        throw incorrect(machine);
      }
      if (input.Force && machine.state === "stopping" && this.stopBehaviour === "until-forced") machine.stuck = false;
    }
    return {};
  }

  async modifyInstanceAttribute(input: { InstanceId: string; InstanceType: { Value: string } }): Promise<unknown> {
    this.enter("modifyInstanceAttribute", input);
    const [machine] = this.find([input.InstanceId]);
    if (machine!.state !== "stopped") throw incorrect(machine!);
    machine!.type = input.InstanceType.Value;
    return {};
  }

  async terminateInstances(input: { InstanceIds: string[] }): Promise<unknown> {
    this.enter("terminateInstances", input);
    for (const machine of this.find(input.InstanceIds)) {
      if (machine.state === "terminated") continue;
      machine.state = "shutting-down";
      machine.stuck = false;
    }
    return {};
  }

  async createTags(input: { Resources: string[]; Tags: Ec2Tag[] }): Promise<unknown> {
    this.enter("createTags", input);
    for (const machine of this.find(input.Resources)) for (const tag of input.Tags) machine.tags.set(tag.Key, tag.Value);
    return {};
  }

  private enter(operation: FakeEc2Operation, input: unknown): void {
    this.calls.push({ operation, input: structuredClone(input) });
    const left = this.throttled.get(operation) ?? 0;
    if (left === 0) return;
    this.throttled.set(operation, left - 1);
    throw new Ec2ApiError("RequestLimitExceeded", "Request limit exceeded.");
  }

  private make(type: string, clientToken: string, tags: Map<string, string>): Machine {
    this.count += 1;
    const machine: Machine = {
      id: `i-${this.count.toString(16).padStart(17, "0")}`,
      type,
      state: "pending",
      tags,
      clientToken,
      privateIp: `10.20.${Math.floor(this.count / 250)}.${(this.count % 250) + 4}`,
      hiddenFor: this.describeLag,
      stuck: false
    };
    this.machines.set(machine.id, machine);
    return machine;
  }

  private find(instanceIds: readonly string[]): Machine[] {
    return instanceIds.map((id) => {
      const machine = this.machines.get(id);
      if (machine === undefined) throw new Ec2ApiError("InvalidInstanceID.NotFound", `The instance ID '${id}' does not exist`);
      return machine;
    });
  }

  private filterValue(machine: Machine, name: string): string | undefined {
    if (name.startsWith("tag:")) return machine.tags.get(name.slice("tag:".length));
    if (name === "client-token") return machine.clientToken;
    if (name === "instance-state-name") return machine.state;
    throw new Error(`fake EC2 does not filter by ${name}`);
  }

  /** One step of time, as seen by the next describe. */
  private advance(): void {
    for (const machine of this.machines.values()) {
      if (machine.hiddenFor > 0) {
        machine.hiddenFor -= 1;
        continue;
      }
      if (machine.state === "pending") machine.state = "running";
      else if (machine.state === "stopping" && !machine.stuck) machine.state = "stopped";
      else if (machine.state === "shutting-down") machine.state = "terminated";
    }
  }

  private view(machine: Machine): Ec2Instance {
    const instance: Ec2Instance = {
      InstanceId: machine.id,
      InstanceType: machine.type,
      State: { Name: machine.state },
      Tags: [...machine.tags].map(([Key, Value]) => ({ Key, Value })),
      PrivateIpAddress: machine.privateIp,
      ClientToken: machine.clientToken
    };
    if (this.publicAddresses && machine.state === "running") instance.PublicIpAddress = `203.0.113.${machine.privateIp.split(".")[3] ?? "1"}`;
    return instance;
  }
}

function incorrect(machine: Machine): Ec2ApiError {
  return new Ec2ApiError("IncorrectInstanceState", `The instance '${machine.id}' is not in a state from which it can be changed (${machine.state}).`);
}
