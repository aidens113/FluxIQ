import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverComputePoolsSchema, serverIntSchema, serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

/** Compute hosts: where the channel they dial listens, and the pools an operator declares in the file. */
export const SERVER_COMPUTE_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...SERVER,
    key: "server.compute.channel.port",
    schema: serverIntSchema(1, 65_535),
    default: 4780,
    description: "Port the compute channel listens on for compute hosts' outbound connections. Never 4000."
  },
  {
    ...SERVER,
    key: "server.compute.pools",
    schema: serverComputePoolsSchema(),
    default: undefined,
    derivedDefault: "none: pools come from the panel, and a self-hosted install with none has one pool of its own enrolled hosts.",
    description: "Pools of compute hosts set by this file; the panel shows them read-only. Enrolled pools hold machines people run; provisioned pools grow and shrink in a cloud account."
  },
  {
    ...SERVER,
    key: "server.compute.environment.memoryBytes",
    schema: serverIntSchema(1),
    default: 1_073_741_824,
    description: "Memory, in bytes, every environment on a compute host is given and placed by."
  },
  {
    ...SERVER,
    key: "server.compute.environment.cpus",
    schema: serverIntSchema(1),
    default: 1,
    description: "Whole CPUs every environment on a compute host is given and placed by."
  },
  {
    ...SERVER,
    key: "server.compute.environment.diskBytes",
    schema: serverIntSchema(1),
    default: 2_147_483_648,
    description: "Disk, in bytes, every environment on a compute host is given; its saved profile may not be larger."
  },
  {
    ...SERVER,
    key: "server.compute.release.manifestFile",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none: hosts can join but take no environments until the release names its signed images.",
    description: "Path to the signed release manifest naming the compute host agent and runner images by digest, with their release-key signatures."
  }
]);
