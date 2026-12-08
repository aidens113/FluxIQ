import { ENVIRONMENT_ID_PATTERN } from "../../../environments/index.ts";
import { ComputeRefusal } from "../../model/index.ts";

/**
 * Each environment's own bridge network, `<project>-net-<environmentId>`, created by the executor
 * (M3, M4). The check refuses Docker's special networks (`host`, `none`, `container:<id>`) and any
 * name this executor did not derive, so nothing Core sends can put a runner beside another.
 */
export const computeEnvironmentNetwork = Object.freeze({
  name(project: string, environmentId: string): string {
    if (!ENVIRONMENT_ID_PATTERN.test(environmentId)) throw new ComputeRefusal("invalid-request", "Invalid environment id.");
    return `${project}-net-${environmentId}`;
  },
  assertOwn(project: string, network: string): void {
    if (network === "host" || network === "none" || network === "bridge" || network.startsWith("container:")) {
      throw new ComputeRefusal("not-allowed", `The network "${network}" is never used for an environment.`);
    }
    const prefix = `${project}-net-`;
    if (!network.startsWith(prefix) || !ENVIRONMENT_ID_PATTERN.test(network.slice(prefix.length))) {
      throw new ComputeRefusal("not-allowed", `The network "${network}" was not created by this host for an environment.`);
    }
  }
});
