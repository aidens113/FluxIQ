import type { CloudConfig } from "../../config/index.ts";
import { buildCloudPlan } from "../../plan/index.ts";
import { downComposeDeployment, statusComposeDeployment, upComposeDeployment } from "../compose/index.ts";
import type { DriverContext, PlatformDriver } from "../types.ts";
import { remoteHost } from "./remote-host.ts";

/**
 * The `remote` driver: the same bundle `render` writes, run with Docker
 * Compose on a Linux host reached over SSH (the config's remote section),
 * from the operator's machine. Images are built here and sent there; secrets
 * are read here and reach the host's secrets volume on ssh's standard input
 * only. A local rehearsal of it targets a Docker-in-Docker host with sshd
 * (packages/cloud/rehearsal/remote-host).
 */
export function remoteDriver(config: CloudConfig, context: DriverContext, packageVersion: string): PlatformDriver {
  if (config.remote === null) throw new Error("The remote driver needs the config's remote section.");
  const host = remoteHost(config.remote, context);
  return {
    name: "remote",
    engine: host.engine,
    plan: (planned) => buildCloudPlan(planned, packageVersion),
    up: (plan, options) => upComposeDeployment(plan, options, context, host),
    down: (state, options) => downComposeDeployment(state, options, context, host),
    status: (state) => statusComposeDeployment(state, host)
  };
}
