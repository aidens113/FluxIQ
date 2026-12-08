import type { SettingDefinition } from "@fluxiq/contracts/settings";
import { serverEnumSchema, serverIntSchema, serverStringSchema } from "../schemas/index.ts";

const SERVER = { kind: "server", layers: ["default", "server"], merge: "replace", carrier: "none" } as const;

/** Hosted environment allocation driver and runner container settings. */
export const SERVER_ENVIRONMENT_SETTINGS: readonly SettingDefinition<unknown>[] = Object.freeze([
  {
    ...SERVER,
    key: "server.environments.driver",
    schema: serverEnumSchema(["compute", "docker", "fake"]),
    default: undefined,
    derivedDefault: "none (unset refuses hosted environment allocation).",
    description: "Driver used to allocate hosted environments: compute (on compute hosts, which also starts the compute channel), docker or fake."
  },
  {
    ...SERVER,
    key: "server.environments.clientDomain",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none; required when hosted environments are enabled.",
    description: "Domain identifier declared by dedicated environment clients."
  },
  {
    ...SERVER,
    key: "server.environments.docker.project",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none; required by the docker driver.",
    description: "Docker project label applied to allocated runner containers."
  },
  {
    ...SERVER,
    key: "server.environments.docker.image",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none; required by the docker driver.",
    description: "Container image run for each dedicated environment."
  },
  {
    ...SERVER,
    key: "server.environments.docker.network",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none; required by the docker driver.",
    description: "Docker network attached to allocated runner containers."
  },
  {
    ...SERVER,
    key: "server.environments.runner.authorityFile",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none.",
    description: "Path to the TLS certificate authority file trusted by runner containers."
  },
  {
    ...SERVER,
    key: "server.environments.runner.resolveTo",
    schema: serverStringSchema(),
    default: undefined,
    derivedDefault: "none.",
    description: "Host address the public origin resolves to inside runner containers."
  },
  {
    ...SERVER,
    key: "server.environments.runner.memory",
    schema: serverStringSchema(),
    default: "1g",
    description: "Memory limit applied to each runner container."
  },
  {
    ...SERVER,
    key: "server.environments.runner.cpus",
    schema: serverStringSchema(),
    default: "1",
    description: "CPU quota applied to each runner container."
  },
  {
    ...SERVER,
    key: "server.environments.runner.pids",
    schema: serverIntSchema(1),
    default: 512,
    description: "Process count limit applied to each runner container."
  },
  {
    ...SERVER,
    key: "server.environments.runner.stopSeconds",
    schema: serverIntSchema(1),
    default: 20,
    description: "Seconds to wait before force-stopping a runner container."
  }
]);
