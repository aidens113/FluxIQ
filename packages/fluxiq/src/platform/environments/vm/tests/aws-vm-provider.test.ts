// The AWS adapter of the vm provider port: EC2's states and error codes in
// the port's words, a launch with no public address and no user data, and
// the client token as EC2's idempotency key.

import { describe, expect, it } from "vitest";
import { awsVmProvider, Ec2ApiError, FakeEc2Api, VmProviderError } from "../index.ts";
import type { AwsVmLaunch, Ec2Api } from "../index.ts";

const LAUNCH: AwsVmLaunch = {
  imageId: "ami-0123456789abcdef0",
  subnetId: "subnet-0123456789abcdef0",
  securityGroupIds: ["sg-0123456789abcdef0"],
  instanceProfileArn: "arn:aws:iam::123456789012:instance-profile/fluxiq-runner"
};
const REQUEST = { clientToken: "fxvm-token-1", size: "t3.medium", tags: { "fluxiq:environment": "env-1" } };

describe("the AWS vm provider", () => {
  it("creates under the client token, and the same token with the same request answers the same machine", async () => {
    const ec2 = new FakeEc2Api();
    const provider = awsVmProvider(ec2, LAUNCH);
    const first = await provider.create(REQUEST);
    expect(first).toMatchObject({ state: "starting", size: "t3.medium", tags: { "fluxiq:environment": "env-1" }, clientToken: "fxvm-token-1" });
    expect(first.privateAddress).toMatch(/^10\./u);
    expect((await provider.create(REQUEST)).instanceId).toBe(first.instanceId);
    expect(ec2.all()).toHaveLength(1);
    await expect(provider.create({ ...REQUEST, size: "t3.large" })).rejects.toMatchObject({ code: "token-conflict", providerCode: "IdempotentParameterMismatch" });
  });

  it("describes by id, by tags and by client token in the port's states", async () => {
    const ec2 = new FakeEc2Api();
    const provider = awsVmProvider(ec2, LAUNCH);
    const { instanceId } = await provider.create(REQUEST);
    expect((await provider.describeByIds([instanceId])).map((machine) => machine.state)).toEqual(["starting"]);
    expect((await provider.describeByTags({ "fluxiq:environment": "env-1" })).map((machine) => machine.state)).toEqual(["running"]);
    await provider.stop(instanceId, { force: false });
    expect((await provider.describeByClientToken("fxvm-token-1")).map((machine) => machine.state)).toEqual(["stopping"]);
    expect((await provider.describeByIds([instanceId])).map((machine) => machine.state)).toEqual(["stopped"]);
    await provider.terminate([instanceId]);
    expect((await provider.describeByIds([instanceId])).map((machine) => machine.state)).toEqual(["terminating"]);
    expect((await provider.describeByIds([instanceId])).map((machine) => machine.state)).toEqual(["terminated"]);
    expect(await provider.describeByTags({ "fluxiq:environment": "env-2" })).toEqual([]);
  });

  it("answers EC2's error codes as the port's", async () => {
    const failing = (code: string): Ec2Api => {
      const ec2 = new FakeEc2Api();
      ec2.startInstances = async () => {
        throw new Ec2ApiError(code, "refused");
      };
      return ec2;
    };
    const codes: Array<[string, string]> = [
      ["RequestLimitExceeded", "throttled"],
      ["InternalError", "transient"],
      ["InvalidInstanceID.NotFound", "not-found"],
      ["IncorrectInstanceState", "incorrect-state"],
      ["IdempotentParameterMismatch", "token-conflict"],
      ["UnauthorizedOperation", "refused"]
    ];
    for (const [ec2Code, code] of codes) {
      const failure = await awsVmProvider(failing(ec2Code), LAUNCH).start("i-1").catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(VmProviderError);
      expect(failure).toMatchObject({ code, providerCode: ec2Code });
    }
    const ec2 = new FakeEc2Api();
    const transport = new Error("socket hang up");
    ec2.startInstances = async () => {
      throw transport;
    };
    await expect(awsVmProvider(ec2, LAUNCH).start("i-1")).rejects.toBe(transport);
  });

  it("refuses a launch configuration that is not one", () => {
    const ec2 = new FakeEc2Api();
    expect(() => awsVmProvider(ec2, { ...LAUNCH, imageId: "image" })).toThrow(TypeError);
    expect(() => awsVmProvider(ec2, { ...LAUNCH, securityGroupIds: [] })).toThrow(TypeError);
    expect(() => awsVmProvider(ec2, { ...LAUNCH, instanceProfileArn: "role" })).toThrow(TypeError);
  });
});
