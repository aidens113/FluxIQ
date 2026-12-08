/**
 * The slice of Amazon EC2's API the `vm` driver's AWS adapter uses, in EC2's
 * own request and response shapes (Query API names, as the AWS SDK's
 * `EC2Client` commands take them). Injected, so the adapter needs no AWS SDK
 * and is proven against `FakeEc2Api`; a transport that signs and sends these
 * requests is a later decision. A transport throws `Ec2ApiError` with EC2's
 * error code for every failed request, so the adapter can tell throttling
 * from a refusal.
 */
export interface Ec2Api {
  runInstances(input: Ec2RunInstancesInput): Promise<Ec2RunInstancesOutput>;
  describeInstances(input: Ec2DescribeInstancesInput): Promise<Ec2DescribeInstancesOutput>;
  startInstances(input: { InstanceIds: string[] }): Promise<unknown>;
  stopInstances(input: { InstanceIds: string[]; Force: boolean }): Promise<unknown>;
  modifyInstanceAttribute(input: { InstanceId: string; InstanceType: { Value: string } }): Promise<unknown>;
  terminateInstances(input: { InstanceIds: string[] }): Promise<unknown>;
  createTags(input: { Resources: string[]; Tags: Ec2Tag[] }): Promise<unknown>;
}

export type Ec2Tag = { Key: string; Value: string };

export type Ec2InstanceStateName = "pending" | "running" | "stopping" | "stopped" | "shutting-down" | "terminated";

export type Ec2Instance = {
  InstanceId: string;
  InstanceType: string;
  State: { Name: Ec2InstanceStateName };
  Tags?: Ec2Tag[];
  PrivateIpAddress?: string;
  PublicIpAddress?: string;
  ClientToken?: string;
};

export type Ec2RunInstancesInput = {
  ImageId: string;
  InstanceType: string;
  MinCount: 1;
  MaxCount: 1;
  ClientToken: string;
  NetworkInterfaces: Array<{
    DeviceIndex: 0;
    SubnetId: string;
    Groups: string[];
    AssociatePublicIpAddress: false;
    DeleteOnTermination: true;
  }>;
  IamInstanceProfile: { Arn: string };
  MetadataOptions: { HttpTokens: "required"; HttpEndpoint: "enabled" };
  InstanceInitiatedShutdownBehavior: "stop";
  TagSpecifications: Array<{ ResourceType: "instance" | "volume" | "network-interface"; Tags: Ec2Tag[] }>;
};

export type Ec2RunInstancesOutput = { Instances?: Ec2Instance[] };

export type Ec2Filter = { Name: string; Values: string[] };

export type Ec2DescribeInstancesInput = {
  InstanceIds?: string[];
  Filters?: Ec2Filter[];
  NextToken?: string;
};

export type Ec2DescribeInstancesOutput = {
  Reservations?: Array<{ Instances?: Ec2Instance[] }>;
  NextToken?: string;
};

/**
 * Where an environment's machine runs. The subnet and security groups are a
 * network that admits only the tenant gateways' traffic; the instance
 * profile is the machine identity its agent opens its outbound channel with.
 * No public address is ever requested.
 */
export type AwsVmLaunch = {
  /** The machine image (`ami-...`) with the runner and its agent installed. */
  imageId: string;
  subnetId: string;
  securityGroupIds: readonly string[];
  instanceProfileArn: string;
};
