import { buildCloudPlan } from "../../plan/index.ts";
import { downComposeDeployment, statusComposeDeployment, upComposeDeployment } from "../compose/index.ts";
import type { DriverContext, PlatformDriver } from "../types.ts";
import { localHost } from "./local-host.ts";

/**
 * The `local-docker` driver: Docker Compose on the machine `fluxiq-cloud`
 * runs on. That is a laptop rehearsing the deployment, or the real server
 * itself, with the same files and a production config.
 */
export function localDockerDriver(context: DriverContext, packageVersion: string): PlatformDriver {
  const host = localHost(context);
  return {
    name: "local-docker",
    engine: host.engine,
    plan: (config) => buildCloudPlan(config, packageVersion),
    up: (plan, options) => upComposeDeployment(plan, options, context, host),
    down: (state, options) => downComposeDeployment(state, options, context, host),
    status: (state) => statusComposeDeployment(state, host)
  };
}
