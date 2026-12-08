import { access } from "node:fs/promises";
import path from "node:path";
import type { DeploymentHost, DriverContext } from "../types.ts";
import { DockerCli } from "./docker-cli.ts";

/**
 * This machine as a deployment's host: its own Docker engine, which also
 * builds the images, and the bundle run where it is written.
 */
export function localHost(context: DriverContext): DeploymentHost {
  const docker = new DockerCli(context.runner);
  return {
    description: "this machine",
    buildsOnEngine: true,
    engine: context.runner,
    unreachable: async () => (await docker.isRunning()) ? null : "Docker is not running. Start Docker Desktop (docker desktop start) or the Docker service.",
    placeBundle: async () => undefined,
    hasBundle: async (state) => exists(path.join(state.composeDir, state.composeEnvFile)),
    removeBundle: async () => 0,
    deliverImages: async () => undefined
  };
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
