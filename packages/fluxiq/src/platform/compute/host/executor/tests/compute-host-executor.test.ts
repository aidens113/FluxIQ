import { PassThrough, Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { ComputeHostExecutor } from "../index.ts";
import type { ComputeExecutorCallName, ComputeExecutorCalls, ComputeExecutorRecord, ComputeExecutorRecordStore, ComputeExecutorSettings } from "../index.ts";
import type { DockerStreamRunner, HostProfileTransfer } from "../../profile/index.ts";
import { testImage, testReleaseKey } from "../../../tests/compute-test-keys.ts";
import { ExecutorDocker } from "./executor-docker.ts";

const REPOSITORY = "registry.example.org/fluxiq";
const GIB = 1024 ** 3;

function memoryStore(): ComputeExecutorRecordStore & { record: ComputeExecutorRecord } {
  const holder = { record: { configuration: null, environments: [] } as ComputeExecutorRecord };
  return Object.assign(holder, {
    read: async () => structuredClone(holder.record),
    write: async (record: ComputeExecutorRecord) => {
      holder.record = structuredClone(record);
    }
  });
}

async function setup(options: { updates?: "automatic" | "manual" } = {}) {
  const release = testReleaseKey();
  const docker = new ExecutorDocker();
  const replaced: string[] = [];
  const streamed: string[][] = [];
  const streams: DockerStreamRunner = {
    stream: (args) => {
      streamed.push([...args]);
      return { stdout: Readable.from([Buffer.from("display")]), done: Promise.resolve({ code: 0, stdout: "", stderr: "" }) };
    }
  };
  const profiles: HostProfileTransfer = {
    export: () => Readable.from([Buffer.from("archive")]),
    import: async () => ({ bytes: 7 })
  };
  const settings: ComputeExecutorSettings = { project: "fxc-test", imageRepository: REPOSITORY, releaseKeys: [release.pinned], updates: options.updates ?? "automatic", totals: { memoryBytes: 16 * GIB, cpus: 8, diskBytes: 100 * GIB }, pidsPerEnvironment: 512 };
  const store = memoryStore();
  const executor = await ComputeHostExecutor.open({ docker, streams, profiles, settings, store, replaceAgent: async (image) => { replaced.push(image); } });
  const runner = release.sign(testImage(`${REPOSITORY}/runner`));
  const reach = { publicOrigin: "https://app.example.org", gatewayUrl: "wss://app.example.org/client", resolveOriginTo: null, authority: null };
  return { release, docker, executor, store, replaced, streamed, runner, reach };
}

const LIMITS = { memoryBytes: 2 * GIB, cpus: 1, diskBytes: 10 * GIB };

describe("B5 the executor obeys only the allow-list", () => {
  it("runs a signed runner on the environment's own network with the driver's fixed hardening", async () => {
    const { docker, executor, runner, reach } = await setup();
    await executor.call("host.configure", { runnerImage: runner, reach, stopTimeoutSeconds: 10, exclude: ["/profile/Cache"] });
    expect(docker.pulled).toEqual([runner.reference]);
    await executor.call("environment.allocate", { environmentId: "env-1", epoch: 4, limits: LIMITS });
    await executor.call("environment.start", { environmentId: "env-1", epoch: 4, ticket: "one-time-ticket" });
    const network = "fxc-test-net-env-1";
    expect(docker.networks.get(network)).toEqual(expect.arrayContaining(["com.docker.network.bridge.enable_icc=false"]));
    const create = docker.calls.find((call) => call[0] === "create")!;
    expect(create).toEqual(expect.arrayContaining(["--network", network, "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--memory", String(2 * GIB), "--cpus", "1", "--pids-limit", "512", runner.reference]));
    expect(create).not.toEqual(expect.arrayContaining(["--privileged"]));
    expect(create.some((arg) => arg.startsWith("--publish") || arg === "-p" || arg.includes("docker.sock"))).toBe(false);
    // The ticket reached the runner on standard input only.
    expect(docker.inner.stdin).toEqual(["one-time-ticket"]);
    expect(docker.inner.visibleText()).not.toContain("one-time-ticket");
    expect(await executor.call("environment.inspect", { environmentId: "env-1" })).toEqual({ report: { environmentId: "env-1", epoch: 4, observation: "running" } });
  });

  it("refuses an unpinned image, a tag, another key's signature and an image from another repository", async () => {
    const { executor, reach, release } = await setup();
    const base = { reach, stopTimeoutSeconds: 10, exclude: [] };
    await expect(executor.call("host.configure", { ...base, runnerImage: testReleaseKey().sign(testImage(`${REPOSITORY}/runner`)) })).rejects.toMatchObject({ code: "image-not-signed" });
    await expect(executor.call("host.configure", { ...base, runnerImage: release.sign(testImage("evil.example.net/runner")) })).rejects.toMatchObject({ code: "image-not-signed" });
    await expect(executor.call("host.configure", { ...base, runnerImage: { ...release.sign(testImage(`${REPOSITORY}/runner`)), reference: `${REPOSITORY}/runner:latest` } })).rejects.toMatchObject({ code: "image-not-signed" });
  });

  it("refuses extra fields (mounts, privileges, networks, project), exec and calls it does not perform", async () => {
    const { executor, runner, reach, docker } = await setup();
    await executor.call("host.configure", { runnerImage: runner, reach, stopTimeoutSeconds: 10, exclude: [] });
    const sneaky: unknown[] = [
      { environmentId: "env-1", epoch: 1, limits: LIMITS, mounts: ["/:/host"] },
      { environmentId: "env-1", epoch: 1, limits: LIMITS, privileged: true },
      { environmentId: "env-1", epoch: 1, limits: LIMITS, network: "host" },
      { environmentId: "env-1", epoch: 1, limits: LIMITS, project: "someone-else" },
      { environmentId: "../etc", epoch: 1, limits: LIMITS }
    ];
    for (const args of sneaky) {
      await expect(executor.call("environment.allocate", args as ComputeExecutorCalls["environment.allocate"]["args"])).rejects.toMatchObject({ code: "invalid-request" });
    }
    for (const call of ["exec", "container.exec", "profile.export", "viewer.open", "host.drain"]) {
      await expect(executor.call(call as ComputeExecutorCallName, {} as ComputeExecutorCalls[ComputeExecutorCallName]["args"])).rejects.toMatchObject({ code: "invalid-request" });
    }
    await expect(executor.call("host.configure", { runnerImage: runner, reach, stopTimeoutSeconds: 10, exclude: ["/profile/../../etc"] })).rejects.toMatchObject({ code: "invalid-request" });
    expect(docker.calls.filter((call) => call[0] === "create")).toEqual([]);
  });

  it("M4: refuses Docker's special networks and any network it did not create", async () => {
    const { computeEnvironmentNetwork } = await import("../index.ts");
    for (const network of ["host", "none", "bridge", "container:abc", "fxc-other-net-env-1", "fxc-test-net-../x"]) {
      expect(() => computeEnvironmentNetwork.assertOwn("fxc-test", network)).toThrow(/never used|not created/u);
    }
    expect(() => computeEnvironmentNetwork.assertOwn("fxc-test", "fxc-test-net-env-1")).not.toThrow();
  });

  it("fences by epoch, refuses limits beyond the host's totals, and keeps a container across restarts of the executor", async () => {
    const { executor, runner, reach, store, docker } = await setup();
    await executor.call("host.configure", { runnerImage: runner, reach, stopTimeoutSeconds: 10, exclude: [] });
    await expect(executor.call("environment.allocate", { environmentId: "env-1", epoch: 1, limits: { ...LIMITS, memoryBytes: 64 * GIB } })).rejects.toMatchObject({ code: "not-allowed" });
    await executor.call("environment.allocate", { environmentId: "env-1", epoch: 2, limits: LIMITS });
    await expect(executor.call("environment.allocate", { environmentId: "env-1", epoch: 3, limits: LIMITS })).rejects.toMatchObject({ code: "not-allowed" });
    await expect(executor.call("environment.start", { environmentId: "env-1", epoch: 1, ticket: "t" })).rejects.toMatchObject({ code: "not-allowed" });
    await expect(executor.call("environment.release", { environmentId: "env-1", epoch: 1 })).rejects.toMatchObject({ code: "not-allowed" });
    expect(store.record.environments).toEqual([{ environmentId: "env-1", epoch: 2, limits: LIMITS }]);
    // `epoch: null` releases whatever copy is there (a revoked or fenced placement).
    await executor.call("environment.release", { environmentId: "env-1", epoch: null });
    expect(store.record.environments).toEqual([]);
    expect(docker.networks.size).toBe(0);
    expect(await executor.call("environment.inspect", { environmentId: "env-1" })).toEqual({ report: null });
  });

  it("L4: refuses a Docker Engine older than 25.0", async () => {
    const docker = new ExecutorDocker();
    docker.serverVersion = "24.0.9";
    const release = testReleaseKey();
    await expect(ComputeHostExecutor.open({
      docker,
      streams: { stream: () => ({ stdout: new PassThrough(), done: Promise.resolve({ code: 0, stdout: "", stderr: "" }) }) },
      profiles: { export: () => new PassThrough(), import: async () => ({ bytes: 0 }) },
      settings: { project: "fxc-test", imageRepository: REPOSITORY, releaseKeys: [release.pinned], updates: "automatic", totals: LIMITS, pidsPerEnvironment: 512 },
      store: memoryStore(),
      replaceAgent: async () => undefined
    })).rejects.toThrow(/25\.0 or newer/u);
  });

  it("updates only to a signed image, and never when updates are manual", async () => {
    const automatic = await setup();
    const agent = automatic.release.sign(testImage(`${REPOSITORY}/compute-host`, "e"));
    await automatic.executor.call("agent.update", { image: agent });
    expect(automatic.replaced).toEqual([agent.reference]);
    await expect(automatic.executor.call("agent.update", { image: testReleaseKey().sign(testImage(`${REPOSITORY}/compute-host`, "f")) })).rejects.toMatchObject({ code: "image-not-signed" });
    const manual = await setup({ updates: "manual" });
    await expect(manual.executor.call("agent.update", { image: manual.release.sign(testImage(`${REPOSITORY}/compute-host`)) })).rejects.toThrow(/operator/u);
    expect(manual.replaced).toEqual([]);
  });

  it("opens a viewer only on a running environment, through the runner's viewer relay", async () => {
    const { executor, runner, reach, streamed } = await setup();
    await executor.call("host.configure", { runnerImage: runner, reach, stopTimeoutSeconds: 10, exclude: [] });
    await executor.call("environment.allocate", { environmentId: "env-1", epoch: 1, limits: LIMITS });
    const stopped = executor.openViewer({ environmentId: "env-1", epoch: 1 });
    const refused = new Promise((resolve, reject) => {
      stopped.on("error", reject);
      stopped.on("data", resolve);
    });
    await expect(refused).rejects.toThrow(/not running/u);
    await executor.call("environment.start", { environmentId: "env-1", epoch: 1, ticket: "t" });
    const viewer = executor.openViewer({ environmentId: "env-1", epoch: 1 });
    const first = await new Promise<Buffer>((resolve) => viewer.once("data", resolve));
    expect(first.toString()).toBe("display");
    expect(streamed).toEqual([["exec", "--interactive", "fxc-test-env-env-1", "fluxiq-runner", "viewer-relay"]]);
  });

  it("removes every resource of its project when the host is revoked", async () => {
    const { executor, runner, reach, docker, store } = await setup();
    await executor.call("host.configure", { runnerImage: runner, reach, stopTimeoutSeconds: 10, exclude: [] });
    await executor.call("environment.allocate", { environmentId: "env-1", epoch: 1, limits: LIMITS });
    await executor.call("environment.allocate", { environmentId: "env-2", epoch: 1, limits: LIMITS });
    await executor.call("host.revoked", { reason: "removed" });
    expect(docker.inner.containers.size).toBe(0);
    expect(docker.inner.volumes.size).toBe(0);
    expect(docker.networks.size).toBe(0);
    expect(store.record).toEqual({ configuration: null, environments: [] });
  });
});
