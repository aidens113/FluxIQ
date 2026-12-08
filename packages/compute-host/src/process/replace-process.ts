import { computeHostContainers, nodeDockerCommandRunner } from "fluxiq/platform";

/**
 * `replace <image>`: the one-shot updater, run from the new (verified, pulled) image. It removes the
 * agent and executor containers and starts them again from `image`, on the same volumes. Environment
 * containers are left as they are.
 */
export async function runComputeReplace(args: readonly string[], log: (line: string) => void): Promise<number> {
  const image = args[0];
  if (image === undefined || !image.includes("@sha256:")) {
    log("Usage: replace <image by digest>.");
    return 2;
  }
  const docker = nodeDockerCommandRunner();
  await docker.run(computeHostContainers.remove());
  for (const run of [computeHostContainers.executor(image), computeHostContainers.agent(image)]) {
    const started = await docker.run(run);
    if (started.code !== 0) throw new Error(`Starting the updated compute host failed (docker exited ${started.code}).`);
  }
  log(`Updated to ${image}.`);
  return 0;
}
