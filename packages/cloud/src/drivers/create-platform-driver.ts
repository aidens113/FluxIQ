import type { CloudConfig } from "../config/index.ts";
import { localDockerDriver } from "./local-docker/index.ts";
import { remoteDriver } from "./remote/index.ts";
import type { DriverContext, PlatformDriver } from "./types.ts";
import { unbuiltDriver } from "./unbuilt-driver.ts";

/** The driver a config's `driver` names: local-docker, or remote over SSH. The clouds refuse. */
export function createPlatformDriver(config: CloudConfig, context: DriverContext, packageVersion: string): PlatformDriver {
  if (config.driver === "local-docker") return localDockerDriver(context, packageVersion);
  if (config.driver === "remote") return remoteDriver(config, context, packageVersion);
  return unbuiltDriver(config.driver);
}
