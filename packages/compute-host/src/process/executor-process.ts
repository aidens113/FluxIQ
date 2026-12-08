import { rm } from "node:fs/promises";
import { ComputeHostExecutor, DockerProfileTransfer, computeExecutorFileStore, computeHostContainers, nodeDockerCommandRunner, nodeDockerStreamRunner, serveComputeExecutorLink } from "fluxiq/platform";
import { measureComputeHost } from "./measure-host.ts";
import { ComputeHostStateFiles } from "./state-files.ts";

/** `executor`: holds the Docker socket, has no network, and serves the agent over `/link/executor.sock`. */
export async function runComputeExecutor(log: (line: string) => void): Promise<number> {
  const files = new ComputeHostStateFiles("/state");
  const settings = await files.readExecutorSettings();
  const docker = nodeDockerCommandRunner();
  const streams = nodeDockerStreamRunner();
  const executor = await ComputeHostExecutor.open({
    docker,
    streams,
    profiles: new DockerProfileTransfer({ docker: streams }),
    settings: { ...settings, totals: await measureComputeHost(docker, "/state") },
    store: computeExecutorFileStore("/state/record.json"),
    replaceAgent: async (image) => {
      const started = await docker.run(computeHostContainers.updater(image));
      if (started.code !== 0) throw new Error(`Starting the update failed (docker exited ${started.code}).`);
    }
  });
  await rm("/link/executor.sock", { force: true });
  const link = await serveComputeExecutorLink(executor, "/link/executor.sock");
  log("The compute host executor is ready.");
  await new Promise<void>((resolve) => process.once("SIGTERM", () => resolve()));
  await link.close();
  return 0;
}
