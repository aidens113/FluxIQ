/** The names a compute host's own Docker resources have; none carries an install's project label. */
export const COMPUTE_HOST_NAMES = Object.freeze({
  agent: "fluxiq-compute-host",
  executor: "fluxiq-compute-executor",
  updater: "fluxiq-compute-updater",
  /** The agent's state: its key (0600) and `state.json`. Never mounted into the executor. */
  agentVolume: "fluxiq-compute-host",
  /** The executor's state: its settings and record. */
  executorVolume: "fluxiq-compute-executor",
  /** Holds only the Unix socket between the two. */
  linkVolume: "fluxiq-compute-link",
  roleLabel: "com.fluxiq.compute.role",
  dockerSocket: "/var/run/docker.sock"
});

const N = COMPUTE_HOST_NAMES;
const HARDENING = ["--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--tmpfs", "/tmp:rw,nosuid,nodev,size=64m"];

/**
 * The `docker run` arguments of a host's two long-running containers (M5) and of the one-shot
 * updater. The agent faces the network and holds no Docker socket; the executor holds the socket
 * and has no network (`--network none`); they share only the link volume. No token is anywhere in
 * these arguments (M7).
 */
export const computeHostContainers = Object.freeze({
  agent(image: string): string[] {
    return ["run", "--detach", "--name", N.agent, "--restart", "unless-stopped", "--label", `${N.roleLabel}=agent`, ...HARDENING,
      "--mount", `type=volume,source=${N.agentVolume},target=/state`, "--mount", `type=volume,source=${N.linkVolume},target=/link`, image, "agent"];
  },
  executor(image: string): string[] {
    return ["run", "--detach", "--name", N.executor, "--restart", "unless-stopped", "--label", `${N.roleLabel}=executor`, ...HARDENING, "--network", "none",
      "--mount", `type=bind,source=${N.dockerSocket},target=${N.dockerSocket}`,
      "--mount", `type=volume,source=${N.executorVolume},target=/state`, "--mount", `type=volume,source=${N.linkVolume},target=/link`, image, "executor"];
  },
  /** Replaces both containers with `image` (verified and pulled already), from a container of that image. */
  updater(image: string): string[] {
    return ["run", "--detach", "--rm", "--name", N.updater, "--label", `${N.roleLabel}=updater`, "--network", "none",
      "--mount", `type=bind,source=${N.dockerSocket},target=${N.dockerSocket}`, image, "replace", image];
  },
  /** The one-shot join: it reads the token on standard input, writes both state volumes and starts the two containers. */
  join(image: string, origin: string): string[] {
    return ["run", "--rm", "--interactive", "--label", `${N.roleLabel}=join`, "--env", `FLUXIQ_COMPUTE_HOST_IMAGE=${image}`,
      "--mount", `type=bind,source=${N.dockerSocket},target=${N.dockerSocket}`,
      "--mount", `type=volume,source=${N.agentVolume},target=/state/agent`, "--mount", `type=volume,source=${N.executorVolume},target=/state/executor`, image, "join", origin];
  },
  /** Removes the agent and executor containers (their volumes stay). */
  remove(): string[] {
    return ["rm", "--force", N.agent, N.executor];
  }
});
