import { CLOUD_PROJECT_LABEL, type CloudPlan } from "../../plan/index.ts";
import type { CloudState } from "../../state/index.ts";
import type { DockerCli } from "../local-docker/index.ts";
import { union } from "./union.ts";

/**
 * Creates the `<project>_runners` network the dedicated browsers' runner
 * containers join, labelled for the project, with traffic between its
 * containers turned off; adopts it when it is already this deployment's and
 * refuses one of the same name that is not.
 */
export async function ensureRunnersNetwork(engine: DockerCli, plan: CloudPlan, state: CloudState, record: (change: Partial<CloudState>) => Promise<void>): Promise<void> {
  const name = plan.networks.runners;
  const owner = await engine.labelOf("network", name);
  if (owner === plan.project) return;
  if (owner !== null) throw new Error(`A network named ${name} exists and is not this deployment's; remove or rename it, or choose another project name.`);
  await engine.must(["network", "create", "--label", `${CLOUD_PROJECT_LABEL}=${plan.project}`, "--label", "com.fluxiq.cloud.role=runners",
    // One customer's browser must never reach another's: no traffic between containers on this network.
    "--opt", "com.docker.network.bridge.enable_icc=false", name], "Creating the runners network");
  await record({ networks: union(state.networks, [name]) });
}
