import { describe, expect, it } from "vitest";
import { COMPUTE_HOST_NAMES, computeHostContainers } from "../index.ts";

const IMAGE = `registry.example.org/fluxiq/compute-host@sha256:${"c".repeat(64)}`;

function mounts(args: string[]): string[] {
  return args.flatMap((arg, index) => (args[index - 1] === "--mount" ? [arg] : []));
}

describe("M5 the host's two containers", () => {
  it("gives the network-facing agent no Docker socket, and the executor the socket but no network", () => {
    const agent = computeHostContainers.agent(IMAGE);
    const executor = computeHostContainers.executor(IMAGE);
    expect(mounts(agent).some((mount) => mount.includes(COMPUTE_HOST_NAMES.dockerSocket))).toBe(false);
    expect(agent).not.toContain("--network");
    expect(mounts(executor)).toContain(`type=bind,source=${COMPUTE_HOST_NAMES.dockerSocket},target=${COMPUTE_HOST_NAMES.dockerSocket}`);
    expect(executor[executor.indexOf("--network") + 1]).toBe("none");
    // The agent's state (its key) is never mounted into the executor; they share only the link volume.
    expect(mounts(executor).some((mount) => mount.includes(`source=${COMPUTE_HOST_NAMES.agentVolume},`))).toBe(false);
    const shared = mounts(agent).filter((mount) => mounts(executor).includes(mount));
    expect(shared).toEqual([`type=volume,source=${COMPUTE_HOST_NAMES.linkVolume},target=/link`]);
    for (const args of [agent, executor]) {
      expect(args).toEqual(expect.arrayContaining(["--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true"]));
      expect(args).not.toContain("--privileged");
    }
  });

  it("M7: the join container takes its token on standard input, never in its arguments or environment", () => {
    const join = computeHostContainers.join(IMAGE, "https://app.example.org");
    expect(join).toContain("--interactive");
    expect(join.filter((arg, index) => join[index - 1] === "--env")).toEqual([`FLUXIQ_COMPUTE_HOST_IMAGE=${IMAGE}`]);
    expect(join.join(" ")).not.toMatch(/fxct1_|token/iu);
  });
});
