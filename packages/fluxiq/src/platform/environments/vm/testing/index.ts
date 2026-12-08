// Test support for the `vm` driver that ships: an in-memory EC2 with fault injection.
export { FakeEc2Api } from "./fake-ec2-api.ts";
export type { FakeEc2Operation, FakeEc2StopBehaviour } from "./fake-ec2-api.ts";
