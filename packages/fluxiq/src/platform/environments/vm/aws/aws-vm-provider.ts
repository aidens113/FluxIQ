import { VmProviderError } from "../provider-error.ts";
import type { VmProviderErrorCode } from "../provider-error.ts";
import type { VmCreateRequest, VmInstance, VmInstanceState, VmProvider } from "../types.ts";
import { Ec2ApiError } from "./ec2-api-error.ts";
import type { AwsVmLaunch, Ec2Api, Ec2DescribeInstancesInput, Ec2Filter, Ec2Instance, Ec2InstanceStateName, Ec2Tag } from "./types.ts";

const STATES: Readonly<Record<Ec2InstanceStateName, VmInstanceState>> = {
  pending: "starting",
  running: "running",
  stopping: "stopping",
  stopped: "stopped",
  "shutting-down": "terminating",
  terminated: "terminated"
};

/** EC2's error codes the driver acts on; every other code is `refused`. */
const ERROR_CODES: Readonly<Record<string, VmProviderErrorCode>> = {
  RequestLimitExceeded: "throttled",
  Throttling: "throttled",
  ThrottlingException: "throttled",
  RequestThrottled: "throttled",
  InternalError: "transient",
  InternalFailure: "transient",
  ServiceUnavailable: "transient",
  Unavailable: "transient",
  "InvalidInstanceID.NotFound": "not-found",
  IncorrectInstanceState: "incorrect-state",
  IncorrectState: "incorrect-state",
  IdempotentParameterMismatch: "token-conflict"
};

/**
 * The AWS adapter of the `VmProvider` port, over an injected `Ec2Api`
 * transport: `create` is RunInstances with the client token, the machine's
 * tags applied to the instance, its disk and its network interface at
 * creation, one private network interface in the launch subnet with no
 * public address, and metadata only by session token. No user data is ever
 * sent, so nothing secret can reach the machine through EC2. Describes are
 * DescribeInstances by id, by `tag:` filters or by the `client-token`
 * filter, every page of them; start, stop, resize, terminate and tag are
 * StartInstances, StopInstances (with `Force`), ModifyInstanceAttribute
 * (InstanceType), TerminateInstances and CreateTags.
 */
export function awsVmProvider(api: Ec2Api, launch: AwsVmLaunch): VmProvider {
  if (!/^ami-[0-9a-f]{8,17}$/u.test(launch.imageId)) throw new TypeError("Invalid machine image id");
  if (!/^subnet-[0-9a-f]{8,17}$/u.test(launch.subnetId)) throw new TypeError("Invalid subnet id");
  if (launch.securityGroupIds.length === 0 || !launch.securityGroupIds.every((group) => /^sg-[0-9a-f]{8,17}$/u.test(group))) throw new TypeError("Invalid security group ids");
  if (!/^arn:aws[a-z-]*:iam::\d{12}:instance-profile\/[\w+=,.@/-]{1,128}$/u.test(launch.instanceProfileArn)) throw new TypeError("Invalid instance profile");

  const describe = async (input: Ec2DescribeInstancesInput): Promise<VmInstance[]> => {
    const instances: VmInstance[] = [];
    let nextToken: string | undefined;
    do {
      const page = await mapped(() => api.describeInstances(nextToken === undefined ? input : { ...input, NextToken: nextToken }));
      for (const reservation of page.Reservations ?? []) for (const instance of reservation.Instances ?? []) instances.push(toInstance(instance));
      nextToken = page.NextToken === "" ? undefined : page.NextToken;
    } while (nextToken !== undefined);
    return instances;
  };

  return {
    name: "aws",
    async create(request: VmCreateRequest): Promise<VmInstance> {
      const tags = toTags(request.tags);
      const output = await mapped(() => api.runInstances({
        ImageId: launch.imageId,
        InstanceType: request.size,
        MinCount: 1,
        MaxCount: 1,
        ClientToken: request.clientToken,
        NetworkInterfaces: [{ DeviceIndex: 0, SubnetId: launch.subnetId, Groups: [...launch.securityGroupIds], AssociatePublicIpAddress: false, DeleteOnTermination: true }],
        IamInstanceProfile: { Arn: launch.instanceProfileArn },
        MetadataOptions: { HttpTokens: "required", HttpEndpoint: "enabled" },
        InstanceInitiatedShutdownBehavior: "stop",
        TagSpecifications: (["instance", "volume", "network-interface"] as const).map((ResourceType) => ({ ResourceType, Tags: tags }))
      }));
      const [instance, ...more] = output.Instances ?? [];
      if (instance === undefined || more.length > 0) throw new VmProviderError("refused", "UnexpectedResponse", `RunInstances answered ${output.Instances?.length ?? 0} instances for one machine.`);
      return toInstance(instance);
    },
    describeByIds: async (instanceIds) => await describe({ InstanceIds: [...instanceIds] }),
    describeByTags: async (tags) => await describe({ Filters: Object.entries(tags).map(([key, value]): Ec2Filter => ({ Name: `tag:${key}`, Values: [value] })) }),
    describeByClientToken: async (clientToken) => await describe({ Filters: [{ Name: "client-token", Values: [clientToken] }] }),
    async start(instanceId) {
      await mapped(() => api.startInstances({ InstanceIds: [instanceId] }));
    },
    async stop(instanceId, options) {
      await mapped(() => api.stopInstances({ InstanceIds: [instanceId], Force: options.force }));
    },
    async resize(instanceId, size) {
      await mapped(() => api.modifyInstanceAttribute({ InstanceId: instanceId, InstanceType: { Value: size } }));
    },
    async terminate(instanceIds) {
      await mapped(() => api.terminateInstances({ InstanceIds: [...instanceIds] }));
    },
    async tag(instanceId, tags) {
      await mapped(() => api.createTags({ Resources: [instanceId], Tags: toTags(tags) }));
    }
  };
}

/** Runs one EC2 request, answering its failure as a `VmProviderError`; anything but an `Ec2ApiError` passes unchanged. */
async function mapped<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof Ec2ApiError)) throw error;
    throw new VmProviderError(ERROR_CODES[error.code] ?? "refused", error.code, `EC2 answered ${error.code}: ${error.message}`);
  }
}

function toInstance(instance: Ec2Instance): VmInstance {
  return {
    instanceId: instance.InstanceId,
    state: STATES[instance.State.Name],
    size: instance.InstanceType,
    tags: Object.fromEntries((instance.Tags ?? []).map((tag) => [tag.Key, tag.Value])),
    // Only the private address: the machine is reached inside the provider's network, never from outside it.
    privateAddress: instance.PrivateIpAddress,
    clientToken: instance.ClientToken === "" ? undefined : instance.ClientToken
  };
}

function toTags(tags: Readonly<Record<string, string>>): Ec2Tag[] {
  return Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));
}
