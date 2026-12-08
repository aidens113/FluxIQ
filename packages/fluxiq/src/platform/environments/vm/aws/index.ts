// The AWS adapter of the `vm` driver's provider port, over an injected EC2
// transport; no AWS SDK.
export { awsVmProvider } from "./aws-vm-provider.ts";
export { Ec2ApiError } from "./ec2-api-error.ts";
export type {
  AwsVmLaunch,
  Ec2Api,
  Ec2DescribeInstancesInput,
  Ec2DescribeInstancesOutput,
  Ec2Filter,
  Ec2Instance,
  Ec2InstanceStateName,
  Ec2RunInstancesInput,
  Ec2RunInstancesOutput,
  Ec2Tag
} from "./types.ts";
