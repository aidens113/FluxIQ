// The vm driver over the AWS adapter and an in-memory EC2: every machine
// tagged and private, idempotent replays of every call, the enrolment ticket
// only ever on the relay, and each injected partial failure (a create that
// failed before tagging, duplicates, throttling, describes lagging behind a
// create, a stop that never finishes) reconciled.

import { describe, expect, it } from "vitest";
import { awsVmProvider, FakeEc2Api, vmClientToken, vmEnvironmentDriver } from "../index.ts";
import type { AwsVmLaunch, Ec2RunInstancesInput, VmClock, VmEnrolmentRelay, VmEnrolmentTarget, VmEnvironmentDriverOptions } from "../index.ts";

const spec = { environmentId: "env-1", accountId: "account-a", workspaceId: "workspace-a" };
const LAUNCH: AwsVmLaunch = {
  imageId: "ami-0123456789abcdef0",
  subnetId: "subnet-0123456789abcdef0",
  securityGroupIds: ["sg-0123456789abcdef0"],
  instanceProfileArn: "arn:aws:iam::123456789012:instance-profile/fluxiq-runner"
};
const TAGS = { "fluxiq:environment": "env-1", "fluxiq:account": "account-a", "fluxiq:workspace": "workspace-a", "fluxiq:managed-by": "fluxiq-prod" };

/** Time that passes only when the driver waits. */
function testClock(): VmClock & { sleeps: number[] } {
  let now = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    now: () => now,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      now += milliseconds;
    }
  };
}

/** A machine agent's relay: takes one ticket per enrolment, as a real agent's ask would, and reports connected unless told to fail. */
function testRelay(): VmEnrolmentRelay & { received: string[]; enrolled: VmEnrolmentTarget[]; failNext: Error | null } {
  const relay = {
    received: [] as string[],
    enrolled: [] as VmEnrolmentTarget[],
    failNext: null as Error | null,
    async enrol(target: VmEnrolmentTarget, tickets: { takeEnrolmentTicket(): string }): Promise<void> {
      relay.received.push(tickets.takeEnrolmentTicket());
      const failure = relay.failNext;
      relay.failNext = null;
      if (failure !== null) throw failure;
      relay.enrolled.push(target);
    }
  };
  return relay;
}

/** A ticket source that mints a fresh ticket per call, as the tenant's gateway does. */
function tickets(): { takeEnrolmentTicket(): string; minted: string[] } {
  const minted: string[] = [];
  return {
    minted,
    takeEnrolmentTicket: () => {
      const ticket = `fxet_secret_${minted.length + 1}_${"q".repeat(30)}`;
      minted.push(ticket);
      return ticket;
    }
  };
}

function world(overrides: Partial<VmEnvironmentDriverOptions> = {}) {
  const ec2 = new FakeEc2Api();
  const clock = testClock();
  const relay = testRelay();
  const driver = vmEnvironmentDriver({
    provider: awsVmProvider(ec2, LAUNCH),
    deployment: "fluxiq-prod",
    size: "t3.medium",
    relay,
    viewerPort: 5900,
    settleMs: 120_000,
    stopGraceMs: 30_000,
    pollMs: 1_000,
    clock,
    ...overrides
  });
  const count = (operation: string) => ec2.calls.filter((call) => call.operation === operation).length;
  const runs = () => ec2.calls.filter((call) => call.operation === "runInstances").map((call) => call.input as Ec2RunInstancesInput);
  return { ec2, clock, relay, driver, count, runs };
}

describe("the vm driver", () => {
  it("allocates one tagged, private machine and leaves it stopped; a repeat makes nothing", async () => {
    const w = world();
    expect(await w.driver.inspect(spec)).toBe("absent");
    await w.driver.allocate(spec);
    expect(await w.driver.inspect(spec)).toBe("stopped");
    const [machine, ...others] = w.ec2.all();
    expect(others).toEqual([]);
    expect(Object.fromEntries((machine!.Tags ?? []).map((tag) => [tag.Key, tag.Value]))).toEqual(TAGS);
    const [run] = w.runs();
    expect(run!.ClientToken).toBe(vmClientToken("fluxiq-prod", "env-1", 0));
    expect(run!.NetworkInterfaces).toEqual([{ DeviceIndex: 0, SubnetId: LAUNCH.subnetId, Groups: LAUNCH.securityGroupIds, AssociatePublicIpAddress: false, DeleteOnTermination: true }]);
    expect(run!.TagSpecifications.map((specification) => specification.ResourceType)).toEqual(["instance", "volume", "network-interface"]);
    expect(run!.MetadataOptions).toEqual({ HttpTokens: "required", HttpEndpoint: "enabled" });
    expect(Object.keys(run!)).not.toContain("UserData");

    await w.driver.allocate(spec);
    expect(w.count("runInstances")).toBe(1);
    expect(await w.driver.inspect(spec)).toBe("stopped");
  });

  it("starts the machine and hands each ticket to the relay only, never to the provider", async () => {
    const w = world();
    const source = tickets();
    await w.driver.allocate(spec);
    await w.driver.start(spec, source);
    expect(await w.driver.inspect(spec)).toBe("running");
    expect(w.relay.received).toEqual(source.minted);
    expect(w.relay.enrolled).toEqual([{ environmentId: "env-1", instanceId: w.ec2.all()[0]!.InstanceId }]);
    await w.driver.stop(spec);
    await w.driver.start(spec, source);
    expect(source.minted).toHaveLength(2);
    const recorded = w.ec2.recordedText();
    for (const ticket of source.minted) expect(recorded).not.toContain(ticket);
    expect(recorded).not.toContain("fxet_");
  });

  it("replays stop, start and release without repeating what is done", async () => {
    const w = world();
    const source = tickets();
    await w.driver.allocate(spec);
    await w.driver.start(spec, source);
    await w.driver.stop(spec);
    const stops = w.count("stopInstances");
    await w.driver.stop(spec);
    expect(w.count("stopInstances")).toBe(stops);
    expect(await w.driver.inspect(spec)).toBe("stopped");
    await w.driver.release(spec);
    expect(await w.driver.inspect(spec)).toBe("absent");
    await w.driver.release(spec);
    expect(w.count("terminateInstances")).toBe(1);
    expect(w.ec2.all().map((machine) => machine.State.Name)).toEqual(["terminated"]);
  });

  it("stops a machine whose client did not enrol, so it never looks converged, and reports why without the ticket", async () => {
    const w = world();
    const source = tickets();
    await w.driver.allocate(spec);
    w.relay.failNext = new Error("agent: the gateway refused the enrolment (enrolment.unknown)");
    const failure = await w.driver.start(spec, source).catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain("enrolment.unknown");
    expect((failure as Error).message).not.toContain(source.minted[0]!);
    expect(await w.driver.inspect(spec)).toBe("stopped");
  });

  it("refuses to start without a ticket source", async () => {
    const w = world();
    await w.driver.allocate(spec);
    await expect(w.driver.start(spec)).rejects.toThrow(/without an enrolment ticket source/u);
  });

  it("resizes only a stopped machine, and the same size again changes nothing", async () => {
    const w = world();
    await expect(w.driver.resize(spec, "t3.large")).rejects.toThrow(/no machine to resize/u);
    await w.driver.allocate(spec);
    await w.driver.resize(spec, "t3.large");
    expect(w.ec2.all()[0]!.InstanceType).toBe("t3.large");
    await w.driver.resize(spec, "t3.large");
    expect(w.count("modifyInstanceAttribute")).toBe(1);
    await w.driver.start(spec, tickets());
    await expect(w.driver.resize(spec, "t3.xlarge")).rejects.toThrow(/must be stopped to change its size; it is running/u);
    expect(w.ec2.all()[0]!.InstanceType).toBe("t3.large");
  });

  it("creates an environment deleted earlier again under the next generation of its client token", async () => {
    const w = world();
    await w.driver.allocate(spec);
    await w.driver.release(spec);
    await w.driver.allocate(spec);
    expect(await w.driver.inspect(spec)).toBe("stopped");
    const tokens = w.runs().map((run) => run.ClientToken);
    expect(tokens).toEqual([vmClientToken("fluxiq-prod", "env-1", 0), vmClientToken("fluxiq-prod", "env-1", 0), vmClientToken("fluxiq-prod", "env-1", 1)]);
    expect(w.ec2.all().map((machine) => machine.State.Name)).toEqual(["terminated", "stopped"]);
  });

  it("answers the running machine's private address for the viewer, never a public one", async () => {
    const w = world();
    w.ec2.publicAddresses = true;
    expect(await w.driver.viewerAddress("env-1")).toBeUndefined();
    await w.driver.allocate(spec);
    expect(await w.driver.viewerAddress("env-1")).toBeUndefined();
    await w.driver.start(spec, tickets());
    const machine = w.ec2.all()[0]!;
    expect(machine.PublicIpAddress).toBeDefined();
    expect(await w.driver.viewerAddress("env-1")).toEqual({ host: machine.PrivateIpAddress, port: 5900 });
    w.ec2.seed(TAGS);
    expect(await w.driver.viewerAddress("env-1")).toBeUndefined();
  });

  it("refuses an environment id that is not one, before calling the provider", async () => {
    const w = world();
    await expect(w.driver.allocate({ ...spec, environmentId: "../escape" })).rejects.toThrow(TypeError);
    await expect(w.driver.viewerAddress("a b")).rejects.toThrow(TypeError);
    expect(w.ec2.calls).toEqual([]);
  });
});

describe("the vm driver's partial failures", () => {
  it("finishes a create that failed after launching, before tagging: the replay answers the same machine and the driver tags it", async () => {
    const w = world();
    w.ec2.failNextCreateBeforeTagging("InternalError");
    await w.driver.allocate(spec);
    expect(w.ec2.all()).toHaveLength(1);
    expect(w.count("runInstances")).toBe(2);
    expect(w.count("createTags")).toBe(1);
    expect(await w.driver.inspect(spec)).toBe("stopped");
  });

  it("finds an untagged machine a refused create left by its client token, as partial, and release removes it", async () => {
    const w = world();
    w.ec2.failNextCreateBeforeTagging("Blocked");
    await expect(w.driver.allocate(spec)).rejects.toThrow(/Blocked/u);
    expect(w.ec2.all()[0]!.Tags).toEqual([]);
    expect(await w.driver.inspect(spec)).toBe("partial");
    await expect(w.driver.allocate(spec)).rejects.toThrow(/partial machines/u);
    await w.driver.release(spec);
    expect(await w.driver.inspect(spec)).toBe("absent");
    expect(w.ec2.all().map((machine) => machine.State.Name)).toEqual(["terminated"]);
  });

  it("reports duplicate machines and machines tagged for another owner as partial, and release removes every one", async () => {
    const w = world();
    await w.driver.allocate(spec);
    w.ec2.seed(TAGS);
    expect(await w.driver.inspect(spec)).toBe("partial");
    await w.driver.release(spec);
    expect(await w.driver.inspect(spec)).toBe("absent");

    const other = world();
    other.ec2.seed({ ...TAGS, "fluxiq:account": "account-b" });
    expect(await other.driver.inspect(spec)).toBe("partial");
    await other.driver.release(spec);
    expect(await other.driver.inspect(spec)).toBe("absent");
  });

  it("waits out throttling with growing waits, and fails plainly when it outlasts the step", async () => {
    const w = world();
    w.ec2.throttleNext("runInstances", 2);
    w.ec2.throttleNext("describeInstances", 3);
    await w.driver.allocate(spec);
    expect(await w.driver.inspect(spec)).toBe("stopped");
    expect(w.clock.sleeps.slice(0, 3)).toEqual([1_000, 2_000, 4_000]);

    const tight = world({ settleMs: 10_000 });
    tight.ec2.throttleNext("describeInstances", 1_000);
    await expect(tight.driver.inspect(spec)).rejects.toThrow(/kept answering RequestLimitExceeded/u);
  });

  it("waits until a describe lists a new machine before relying on it", async () => {
    const w = world();
    w.ec2.describeLag = 4;
    await w.driver.allocate(spec);
    expect(w.count("runInstances")).toBe(1);
    expect(await w.driver.inspect(spec)).toBe("stopped");
    expect(w.clock.sleeps.length).toBeGreaterThan(0);
  });

  it("forces a stop that does not finish by itself", async () => {
    const w = world();
    w.ec2.stopBehaviour = "until-forced";
    await w.driver.allocate(spec);
    expect(await w.driver.inspect(spec)).toBe("stopped");
    const stops = w.ec2.calls.filter((call) => call.operation === "stopInstances").map((call) => (call.input as { Force: boolean }).Force);
    expect(stops).toEqual([false, true]);
  });

  it("fails a stop that never finishes with what it saw, and a later stop finishes it", async () => {
    const w = world();
    await w.driver.allocate(spec);
    await w.driver.start(spec, tickets());
    w.ec2.stopBehaviour = "never";
    await expect(w.driver.stop(spec)).rejects.toThrow(/stop after it was forced did not happen within 120 s; the provider last reported it stopping/u);
    expect(await w.driver.inspect(spec)).toBe("crashed");
    w.ec2.stopBehaviour = "until-forced";
    await w.driver.stop(spec);
    expect(await w.driver.inspect(spec)).toBe("stopped");
  });

  it("finds managed machines no record names, across pages, and only this deployment's", async () => {
    const w = world();
    w.ec2.pageSize = 1;
    await w.driver.allocate(spec);
    await w.driver.allocate({ ...spec, environmentId: "env-2" });
    const nameless = w.ec2.seed({ "fluxiq:managed-by": "fluxiq-prod" });
    w.ec2.seed({ ...TAGS, "fluxiq:managed-by": "another-deployment", "fluxiq:environment": "env-9" });
    const env2 = w.ec2.all().find((machine) => machine.Tags?.some((tag) => tag.Value === "env-2"))!.InstanceId;
    const orphans = await w.driver.findOrphans(["env-1"]);
    expect(orphans.sort((a, b) => a.instanceId.localeCompare(b.instanceId))).toEqual([
      { instanceId: env2, environmentId: "env-2", state: "stopped" },
      { instanceId: nameless, environmentId: undefined, state: "running" }
    ].sort((a, b) => a.instanceId.localeCompare(b.instanceId)));
    await w.driver.release({ ...spec, environmentId: "env-2" });
    expect((await w.driver.findOrphans(["env-1"])).map((orphan) => orphan.instanceId)).toEqual([nameless]);
  });
});
