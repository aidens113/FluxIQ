import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { ComputeAgentConnection, ComputeHostAgent, computeReconnectDelay } from "../index.ts";
import type { ComputeAgentState, ComputeHostAgentOptions } from "../index.ts";
import { ComputeChannel } from "../../../channel/index.ts";
import type { ComputeChannelLogEntry, ComputeSocket } from "../../../channel/index.ts";
import { ComputeHostKey, computeHostRoutes } from "../../../credentials/index.ts";
import { COMPUTE_CHANNEL_PATH, COMPUTE_STREAM_PATH, computeFrameCodec } from "../../../protocol/index.ts";
import type { ComputeHostEvent } from "../../../protocol/index.ts";
import { joinTestHost, nextFrame } from "../../../tests/fake-host.ts";
import { memorySocketPair } from "../../../tests/memory-socket-pair.ts";
import { TEST_FACTS, testCredentialDeps } from "../../../tests/test-credential-deps.ts";
import { FakeExecutor } from "../../tests/fake-executor.ts";

type Deps = ReturnType<typeof testCredentialDeps>;

function waitFor(condition: () => boolean, what: string): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = (): void => {
      if (condition()) resolve();
      else if (Date.now() - started > 5000) reject(new Error(`never happened: ${what}`));
      else setTimeout(check, 5);
    };
    check();
  });
}

/** A Core with a real channel and real credential routes, reached in memory; it keeps every secret it hands out. */
function core(placed: Record<string, string[]> = {}, deps: Deps = testCredentialDeps()) {
  const log: string[] = [];
  const secrets: string[] = [];
  const events: ComputeHostEvent[] = [];
  const channel = new ComputeChannel({
    credentials: deps,
    placements: { ownsEnvironment: async (hostId, environmentId) => (placed[hostId] ?? []).includes(environmentId) },
    enrolmentTicket: async (_hostId, environmentId) => {
      const ticket = `ticket-${environmentId}-secret`;
      secrets.push(ticket);
      return ticket;
    },
    onEvent: (_hostId, event) => events.push(event),
    log: (entry: ComputeChannelLogEntry) => log.push(`${entry.kind}: ${entry.detail}`)
  });
  const http: ComputeHostAgentOptions["http"] = {
    get: async (path) => {
      expect(path).toBe("/api/platform/v1/compute/challenge");
      return computeHostRoutes.challenge(deps);
    },
    post: async (path, body) => {
      const hostId = /^\/api\/platform\/v1\/compute\/hosts\/([^/]+)\/credential$/u.exec(path)?.[1] ?? "";
      const answer = await computeHostRoutes.credential(deps, hostId, body);
      const issued = answer.body as { credential?: string };
      if (typeof issued.credential === "string") secrets.push(issued.credential);
      return answer;
    }
  };
  const dial: ComputeHostAgentOptions["dial"] = async (path, headers) => {
    const credential = /^FluxIQ-Host (\S+)$/u.exec(headers["Authorization"] ?? "")?.[1] ?? "";
    const [hostEnd, coreEnd] = memorySocketPair();
    if (path === COMPUTE_CHANNEL_PATH) void channel.acceptControl(coreEnd, credential);
    else void channel.acceptStream(coreEnd, path.slice(COMPUTE_STREAM_PATH.length + 1), credential);
    return hostEnd;
  };
  return { deps, channel, http, dial, log, secrets, events };
}

async function agentFor(world: ReturnType<typeof core>, executor = new FakeExecutor()) {
  const host = await joinTestHost(world.deps);
  world.secrets.push(host.credential);
  const state: ComputeAgentState = { hostId: host.hostId, installId: world.deps.installId, origin: world.deps.origin, authority: null, counter: host.counter, imageRepository: world.deps.imageRepository, project: "fxc-test", releaseKeys: [], updates: "automatic" };
  const saved: number[] = [];
  const agentLog: string[] = [];
  let forgotten = false;
  const sleeps: number[] = [];
  const agent = new ComputeHostAgent({
    state,
    key: host.key,
    executor,
    facts: async () => TEST_FACTS,
    http: world.http,
    dial: world.dial,
    saveCounter: async (counter) => {
      saved.push(counter);
    },
    forgetKey: async () => {
      forgotten = true;
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    log: (line) => agentLog.push(line)
  });
  return { host, state, agent, executor, saved, agentLog, sleeps, forgotten: () => forgotten };
}

describe("reconnecting", () => {
  it("waits a random time between zero and 1 s * 2^attempt, never more than 60 s, and tries forever", () => {
    expect(computeReconnectDelay(0, () => 0.9999)).toBeLessThan(1000);
    expect(computeReconnectDelay(3, () => 0.5)).toBe(4000);
    expect(computeReconnectDelay(6, () => 0.9999)).toBeLessThan(60_000);
    expect(computeReconnectDelay(6, () => 0.9999)).toBeGreaterThan(59_000);
    expect(computeReconnectDelay(5000, () => 0.9999)).toBe(59_994);
    expect(computeReconnectDelay(5000, () => 0)).toBe(0);
  });

  it("keeps trying while Core is unreachable, its waits growing", async () => {
    const world = core();
    const { agent, sleeps } = await agentFor({ ...world, http: { get: async () => Promise.reject(new Error("connection refused")), post: world.http.post } });
    const stop = new AbortController();
    const running = agent.run(stop.signal);
    await waitFor(() => sleeps.length >= 8, "eight retries");
    stop.abort();
    expect(await running).toBe("stopped");
    expect(sleeps.every((ms) => ms >= 0 && ms <= 60_000)).toBe(true);
  });
});

describe("the agent against a real channel", () => {
  it("connects, reports, starts with a relayed ticket, streams a profile, renews and is removed by revocation", async () => {
    const placed: Record<string, string[]> = {};
    const world = core(placed, { ...testCredentialDeps(), credentialMinutes: 0.01 });
    const { host, agent, executor, saved, agentLog, forgotten } = await agentFor(world);
    placed[host.hostId] = ["env-mine"];
    const stop = new AbortController();
    const running = agent.run(stop.signal);
    await waitFor(() => world.channel.isOnline(host.hostId), "the host online");
    await waitFor(() => world.events.length === 2, "the opening reports");
    expect(world.events.map((event) => event.event)).toEqual(["inventory", "capacity"]);

    await expect(world.channel.call(host.hostId, "environment.start", { environmentId: "env-mine", epoch: 3 })).resolves.toEqual({ ok: true });
    expect(executor.calls.find((entry) => entry.call === "environment.start")?.args).toEqual({ environmentId: "env-mine", epoch: 3, ticket: "ticket-env-mine-secret" });

    const { stream, result } = await world.channel.exportProfile(host.hostId, { environmentId: "env-mine", epoch: 3, maxBytes: 1024 });
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("profile-bytes");
    await expect(result).resolves.toEqual({ bytes: 13, sha256: createHash("sha256").update("profile-bytes").digest("hex") });

    await expect(world.channel.importProfile(host.hostId, { environmentId: "env-mine", epoch: 3, maxBytes: 1024 }, Readable.from([Buffer.from("restored")]))).resolves.toEqual({ bytes: 8 });
    expect(executor.imported.map(String)).toEqual(["restored"]);

    // The credential lives 600 ms here; Core challenges at two thirds of it and the agent renews in-band.
    await waitFor(() => saved.length >= 3, "two in-band renewals");
    expect(saved).toEqual(saved.map((_, index) => host.counter + 1 + index));
    expect(world.channel.isOnline(host.hostId)).toBe(true);
    expect((await world.deps.registry.getHost(host.hostId))?.suspectReason).toBeNull();

    await world.channel.revokeHost(host.hostId, "removed by an admin");
    expect(await running).toBe("revoked");
    expect(executor.calls.some((entry) => entry.call === "host.revoked")).toBe(true);
    expect(forgotten()).toBe(true);

    // B12: no token, credential or ticket in anything either side logged.
    const everything = [...world.log, ...agentLog].join("\n");
    expect(world.secrets.length).toBeGreaterThanOrEqual(3);
    for (const secret of world.secrets) expect(everything).not.toContain(secret);
  });

  it("a refused start is answered as a refusal; the executor never sees a ticket for another host's environment", async () => {
    const world = core({});
    const { host, agent, executor } = await agentFor(world);
    const stop = new AbortController();
    const running = agent.run(stop.signal);
    await waitFor(() => world.channel.isOnline(host.hostId), "the host online");
    await expect(world.channel.call(host.hostId, "environment.start", { environmentId: "env-someone-else", epoch: 1 })).rejects.toMatchObject({ code: "not-allowed" });
    expect(executor.calls.some((entry) => entry.call === "environment.start")).toBe(false);
    stop.abort();
    expect(await running).toBe("stopped");
  });

  it("stops for good when Core marked the host suspect", async () => {
    const world = core();
    const { host, agent, agentLog } = await agentFor(world);
    await world.deps.registry.updateHost(host.hostId, { suspectReason: "copied" });
    expect(await agent.run(new AbortController().signal)).toBe("suspect");
    expect(agentLog.join("\n")).toMatch(/Join it again/u);
  });

  it("removes its environments and key when it finds itself revoked on reconnecting", async () => {
    const world = core();
    const { host, agent, executor, forgotten } = await agentFor(world);
    await world.deps.registry.revokeHost(host.hostId, world.deps.now());
    expect(await agent.run(new AbortController().signal)).toBe("revoked");
    expect(executor.calls.map((entry) => entry.call)).toEqual(["host.revoked"]);
    expect(forgotten()).toBe(true);
  });
});

describe("L1 a compromised or impersonating Core", () => {
  it("is refused when its credential challenge names another install", async () => {
    const world = core();
    const other = testCredentialDeps({ installId: "install-b" });
    const { agent, agentLog, saved } = await agentFor({ ...world, http: { get: async () => computeHostRoutes.challenge(other), post: world.http.post } });
    const stop = new AbortController();
    const running = agent.run(stop.signal);
    await waitFor(() => agentLog.some((line) => line.includes("another install")), "the refusal");
    stop.abort();
    expect(await running).toBe("stopped");
    expect(saved).toEqual([]);
  });

  it("gets no hello when its connection challenge names another origin, and the agent closes", async () => {
    const world = core();
    let coreEnd: ComputeSocket | null = null;
    const hostLog: string[] = [];
    const { agent, agentLog } = await agentFor({
      ...world,
      dial: async () => {
        const [hostEnd, impostor] = memorySocketPair();
        coreEnd = impostor;
        impostor.listen({ text: (message) => hostLog.push(message) });
        impostor.sendText(computeFrameCodec.encode({ v: 1, kind: "challenge", nonce: "n0nce-from-the-impostor", installId: world.deps.installId, origin: "https://elsewhere.example.org" }));
        return hostEnd;
      }
    });
    const stop = new AbortController();
    const running = agent.run(stop.signal);
    await waitFor(() => agentLog.some((line) => line.includes("another install or origin")), "the refusal");
    stop.abort();
    expect(await running).toBe("stopped");
    expect(hostLog).toEqual([]);
    expect(coreEnd).not.toBeNull();
  });

  it("can call only the allow-listed host calls, each read strictly; nothing else reaches the executor", async () => {
    const world = core();
    const executor = new FakeExecutor();
    const [hostEnd, impostor] = memorySocketPair();
    const answers: unknown[] = [];
    impostor.listen({ text: (message) => answers.push(computeFrameCodec.decode(message)) });
    const connection = new ComputeAgentConnection(hostEnd, "full", {
      state: { hostId: "host-1", installId: world.deps.installId, origin: world.deps.origin, authority: null, counter: 1, imageRepository: "r", project: "p", releaseKeys: [], updates: "automatic" },
      key: ComputeHostKey.generate(),
      executor,
      facts: async () => TEST_FACTS,
      http: world.http,
      dial: world.dial,
      saveCounter: async () => {},
      forgetKey: async () => {}
    }, { credential: "c", expiresAtMs: Number.MAX_SAFE_INTEGER }, () => {}, () => {});
    expect(connection.revoked).toBe(false);
    const send = (id: string, call: string, args: unknown): void => impostor.sendText(JSON.stringify({ v: 1, kind: "call", id, call, args }));
    send("c1", "enrolment.ticket", { environmentId: "env-1", epoch: 1 });
    send("c2", "environment.allocate", { environmentId: "env-1", epoch: 1, limits: { memoryBytes: 1, cpus: 1, diskBytes: 1 }, network: "host" });
    send("c3", "host.configure", { runnerImage: { reference: "evil.example/runner:latest", keyId: "k", signature: "s" }, reach: { publicOrigin: "https://a", gatewayUrl: "https://b" }, stopTimeoutSeconds: 5, exclude: [] });
    send("c4", "environment.stop", { environmentId: "../../etc", epoch: 1 });
    await waitFor(() => answers.length === 4, "four answers");
    expect(answers).toEqual([
      expect.objectContaining({ id: "c1", ok: false, error: expect.objectContaining({ code: "not-allowed" }) }),
      expect.objectContaining({ id: "c2", ok: false, error: expect.objectContaining({ code: "invalid-request" }) }),
      expect.objectContaining({ id: "c3", ok: false, error: expect.objectContaining({ code: "image-not-signed" }) }),
      expect.objectContaining({ id: "c4", ok: false, error: expect.objectContaining({ code: "invalid-request" }) })
    ]);
    expect(executor.calls).toEqual([]);
    // A call no protocol names is not refused but treated as a broken connection: it is closed.
    send("c5", "docker.run", { image: "anything" });
    expect(await nextFrame(impostor)).toEqual({ closed: { code: 1008, reason: "protocol violation" } });
    expect(executor.calls).toEqual([]);
  });

  it("in update-only mode answers only agent.update", async () => {
    const world = core();
    const executor = new FakeExecutor();
    const [hostEnd, impostor] = memorySocketPair();
    const answers: unknown[] = [];
    impostor.listen({ text: (message) => answers.push(computeFrameCodec.decode(message)) });
    new ComputeAgentConnection(hostEnd, "update-only", {
      state: { hostId: "host-1", installId: world.deps.installId, origin: world.deps.origin, authority: null, counter: 1, imageRepository: "r", project: "p", releaseKeys: [], updates: "automatic" },
      key: ComputeHostKey.generate(),
      executor,
      facts: async () => TEST_FACTS,
      http: world.http,
      dial: world.dial,
      saveCounter: async () => {},
      forgetKey: async () => {}
    }, { credential: "c", expiresAtMs: Number.MAX_SAFE_INTEGER }, () => {}, () => {});
    impostor.sendText(computeFrameCodec.encode({ v: 1, kind: "call", id: "u1", call: "environment.stop", args: { environmentId: "env-1", epoch: 1 } }));
    const image = { reference: `registry.example.org/fluxiq/compute-host@sha256:${"e".repeat(64)}`, keyId: "k", signature: "sig" };
    impostor.sendText(computeFrameCodec.encode({ v: 1, kind: "call", id: "u2", call: "agent.update", args: { image } }));
    await waitFor(() => answers.length === 2, "two answers");
    expect(answers).toEqual([
      expect.objectContaining({ id: "u1", ok: false, error: expect.objectContaining({ code: "protocol-mismatch" }) }),
      expect.objectContaining({ id: "u2", ok: true })
    ]);
    expect(executor.calls).toEqual([{ call: "agent.update", args: { image } }]);
  });
});

