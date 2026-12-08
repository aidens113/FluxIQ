import { statfs } from "node:fs/promises";
import { hostname } from "node:os";
import type { ComputeHostFacts, ComputeResources, DockerCommandRunner } from "fluxiq/platform";

async function dockerText(docker: DockerCommandRunner, format: string): Promise<string> {
  const result = await docker.run(["info", "--format", format]);
  if (result.code !== 0) throw new Error(`Docker did not answer (exit ${result.code}). Start Docker and try again.`);
  return result.stdout.trim();
}

/** The machine's totals as Docker sees them, and the free space of the volume that holds `diskPath`. */
export async function measureComputeHost(docker: DockerCommandRunner, diskPath: string): Promise<ComputeResources> {
  const cpus = Number(await dockerText(docker, "{{.NCPU}}"));
  const memoryBytes = Number(await dockerText(docker, "{{.MemTotal}}"));
  const disk = await statfs(diskPath);
  if (!Number.isFinite(cpus) || !Number.isSafeInteger(memoryBytes)) throw new Error("Docker reported this machine's size in a form this host cannot read.");
  return { cpus, memoryBytes, diskBytes: disk.bavail * disk.bsize };
}

/** What a host reports about itself at join: a claim until an admin confirms it. */
export async function measureComputeHostFacts(docker: DockerCommandRunner, diskPath: string, agentVersion: string): Promise<ComputeHostFacts> {
  const version = await docker.run(["version", "--format", "{{.Server.Version}}"]);
  if (version.code !== 0) throw new Error("Docker did not answer. Start Docker and try again.");
  return {
    name: hostname(),
    os: await dockerText(docker, "{{.OperatingSystem}}"),
    arch: await dockerText(docker, "{{.Architecture}}"),
    dockerVersion: version.stdout.trim(),
    agentVersion,
    reported: await measureComputeHost(docker, diskPath)
  };
}
