import { createInterface } from "node:readline";
import { COMPUTE_RELEASE_KEYS, ComputeHostKey, computeHostContainers, computeHttpJson, computeJoinEnvelope, joinComputeHost, nodeDockerCommandRunner } from "fluxiq/platform";
import { COMPUTE_AGENT_VERSION } from "./agent-version.ts";
import { measureComputeHostFacts } from "./measure-host.ts";
import { ComputeHostStateFiles } from "./state-files.ts";

async function firstLine(): Promise<string> {
  const lines = createInterface({ input: process.stdin, terminal: false });
  for await (const line of lines) {
    lines.close();
    return line;
  }
  throw new Error("No join token arrived on standard input.");
}

/**
 * `join <origin>`, the one-shot container: reads the token (or the launcher's envelope) from its
 * standard input, makes a new key in the agent's state volume, enrols, writes both state volumes and
 * starts the agent and executor containers from this same image. The token is never written down.
 */
export async function runComputeJoin(args: readonly string[], log: (line: string) => void): Promise<number> {
  const origin = args[0];
  if (origin === undefined) {
    log("Usage: join <server address>, with the join token on standard input.");
    return 2;
  }
  const image = process.env["FLUXIQ_COMPUTE_HOST_IMAGE"];
  if (image === undefined || !image.includes("@sha256:")) {
    log("This join container was started without its own image digest (FLUXIQ_COMPUTE_HOST_IMAGE).");
    return 1;
  }
  const envelope = computeJoinEnvelope.decode(await firstLine());
  const releaseKeys = envelope.releaseKeys.length > 0 ? envelope.releaseKeys : [...COMPUTE_RELEASE_KEYS];
  const docker = nodeDockerCommandRunner();
  const agentFiles = new ComputeHostStateFiles("/state/agent");
  const executorFiles = new ComputeHostStateFiles("/state/executor");
  const key = ComputeHostKey.generate();
  const facts = await measureComputeHostFacts(docker, "/state/executor", COMPUTE_AGENT_VERSION);
  const http = {
    get: (path: string) => computeHttpJson({ origin, authority: envelope.authority, method: "GET", path }),
    post: (path: string, body: unknown) => computeHttpJson({ origin, authority: envelope.authority, method: "POST", path, body })
  };
  const state = await joinComputeHost({ origin, token: envelope.token, authority: envelope.authority, releaseKeys, updates: envelope.updates, key, facts, http });
  await agentFiles.writeKeyPem(key.toPem());
  await agentFiles.writeAgentState(state);
  await agentFiles.writeFacts(facts);
  await executorFiles.writeExecutorSettings({ project: state.project, imageRepository: state.imageRepository, releaseKeys, updates: state.updates, pidsPerEnvironment: 512 });
  await docker.run(computeHostContainers.remove());
  for (const run of [computeHostContainers.executor(image), computeHostContainers.agent(image)]) {
    const started = await docker.run(run);
    if (started.code !== 0) throw new Error(`Starting the compute host's containers failed (docker exited ${started.code}).`);
  }
  log(`Joined as host ${state.hostId}.`);
  return 0;
}
