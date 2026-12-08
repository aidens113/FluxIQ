import { describe, expect, it } from "vitest";
import { ComputeChannel, COMPUTE_CLOSE } from "../index.ts";
import type { ComputeChannelLogEntry, ComputeChannelOptions } from "../index.ts";
import { ComputeHostKey } from "../../credentials/index.ts";
import { COMPUTE_MAX_CONTROL_FRAME_BYTES, computeFrameCodec } from "../../protocol/index.ts";
import type { ComputeFrame, ComputeHostEvent } from "../../protocol/index.ts";
import { connectTestHost, dialTestStream, joinTestHost, nextFrame } from "../../tests/fake-host.ts";
import { testCredentialDeps } from "../../tests/test-credential-deps.ts";
import type { MemorySocket } from "../../tests/memory-socket-pair.ts";

function setup(placed: Record<string, string[]> = {}, overrides: Partial<ComputeChannelOptions> = {}) {
  const deps = testCredentialDeps();
  const log: ComputeChannelLogEntry[] = [];
  const events: { hostId: string; event: ComputeHostEvent }[] = [];
  const tickets: string[] = [];
  const channel = new ComputeChannel({
    credentials: deps,
    placements: { ownsEnvironment: async (hostId, environmentId) => (placed[hostId] ?? []).includes(environmentId) },
    enrolmentTicket: async (hostId, environmentId) => {
      tickets.push(`${hostId}/${environmentId}`);
      return `ticket-for-${environmentId}`;
    },
    onEvent: (hostId, event) => events.push({ hostId, event }),
    log: (entry) => log.push(entry),
    ...overrides
  });
  return { deps, channel, log, events, tickets };
}

function isClosed(frame: unknown): frame is { closed: { code: number; reason: string } } {
  return typeof frame === "object" && frame !== null && "closed" in frame;
}

/** Plays the host's side of one Core call: reads the call frame and answers it. */
async function answerNextCall(socket: MemorySocket, result: unknown): Promise<Extract<ComputeFrame, { kind: "call" }>> {
  const frame = await nextFrame(socket);
  if (isClosed(frame) || frame.kind !== "call") throw new Error(`expected a call, got ${JSON.stringify(frame)}`);
  socket.sendText(computeFrameCodec.encode({ v: 1, kind: "result", id: frame.id, ok: true, result }));
  return frame;
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

describe("the control handshake", () => {
  it("admits a host proving its credential and key, marks it online and calls it", async () => {
    const { deps, channel } = setup();
    const host = await joinTestHost(deps);
    const { socket, first } = await connectTestHost(channel, deps, host);
    expect(first).toEqual({ v: 1, kind: "welcome", mode: "full" });
    expect(channel.isOnline(host.hostId)).toBe(true);
    expect((await deps.registry.getHost(host.hostId))?.connection).toBe("online");
    const result = channel.call(host.hostId, "host.drain", { draining: true });
    await answerNextCall(socket, { ok: true });
    await expect(result).resolves.toEqual({ ok: true });
  });

  it("refuses a hello signed by another key, or naming another install", async () => {
    const { deps, channel } = setup();
    const host = await joinTestHost(deps);
    expect((await connectTestHost(channel, deps, host, { signWith: ComputeHostKey.generate() })).first).toEqual({ closed: { code: COMPUTE_CLOSE.refused, reason: "proof-invalid" } });
    expect((await connectTestHost(channel, deps, host, { installId: "install-b" })).first).toEqual({ closed: { code: COMPUTE_CLOSE.refused, reason: "proof-invalid" } });
    expect(channel.isOnline(host.hostId)).toBe(false);
  });

  it("M6: a second connection for a connected host is refused, both close and the host is marked suspect", async () => {
    const { deps, channel } = setup();
    const host = await joinTestHost(deps);
    const original = await connectTestHost(channel, deps, host);
    const firstClosed = nextFrame(original.socket);
    const copy = await connectTestHost(channel, deps, host);
    expect(copy.first).toEqual({ closed: { code: COMPUTE_CLOSE.refused, reason: "host-suspect" } });
    expect(await firstClosed).toEqual({ closed: { code: COMPUTE_CLOSE.refused, reason: "host-suspect" } });
    expect((await deps.registry.getHost(host.hostId))?.suspectReason).toMatch(/second control connection/u);
    expect((await connectTestHost(channel, deps, host)).first).toEqual({ closed: { code: COMPUTE_CLOSE.refused, reason: "host-suspect" } });
  });

  it("admits a host on another protocol version in update-only mode, where only agent.update may be called", async () => {
    const { deps, channel } = setup();
    const host = await joinTestHost(deps);
    const { socket, first } = await connectTestHost(channel, deps, host, { protocol: 99 });
    expect(first).toEqual({ v: 1, kind: "welcome", mode: "update-only" });
    await expect(channel.call(host.hostId, "environment.stop", { environmentId: "env-1", epoch: 1 })).rejects.toMatchObject({ code: "protocol-mismatch" });
    const image = { reference: `registry.example.org/fluxiq/compute-host@sha256:${"d".repeat(64)}`, keyId: "k", signature: "sig" };
    const update = channel.call(host.hostId, "agent.update", { image });
    expect((await answerNextCall(socket, { ok: true })).call).toBe("agent.update");
    await expect(update).resolves.toEqual({ ok: true });
  });

  it("ends a connection whose host stops answering pings (two missed pongs)", async () => {
    const { deps, channel } = setup({}, { pingEveryMs: 10 });
    const host = await joinTestHost(deps);
    const { socket } = await connectTestHost(channel, deps, host);
    socket.answerPings = false;
    const closed = await nextFrame(socket);
    expect(closed).toEqual({ closed: { code: COMPUTE_CLOSE.liveness, reason: "no answer to pings" } });
    await settle();
    expect((await deps.registry.getHost(host.hostId))?.connection).toBe("reconnecting");
  });
});

describe("B4 a malicious agent", () => {
  it("cannot call Core's host calls, unknown calls or another host's environment's ticket", async () => {
    const { deps, channel, tickets } = setup({});
    const host = await joinTestHost(deps);
    const { socket } = await connectTestHost(channel, deps, host);
    const answers: unknown[] = [];
    socket.listen({ text: (message) => answers.push(computeFrameCodec.decode(message)) });
    socket.sendText(computeFrameCodec.encode({ v: 1, kind: "call", id: "a1", call: "environment.allocate", args: { environmentId: "env-1", epoch: 1, limits: { memoryBytes: 1, cpus: 1, diskBytes: 1 } } }));
    socket.sendText(computeFrameCodec.encode({ v: 1, kind: "call", id: "a2", call: "enrolment.ticket", args: { environmentId: "env-of-someone-else", epoch: 1 } }));
    await settle();
    expect(answers).toEqual([
      expect.objectContaining({ kind: "result", id: "a1", ok: false, error: expect.objectContaining({ code: "not-allowed" }) }),
      expect.objectContaining({ kind: "result", id: "a2", ok: false, error: expect.objectContaining({ code: "not-allowed" }) })
    ]);
    expect(tickets).toEqual([]);
    socket.sendText(JSON.stringify({ v: 1, kind: "call", id: "a3", call: "exec", args: { command: ["sh"] } }));
    expect(await nextFrame(socket)).toEqual({ closed: { code: COMPUTE_CLOSE.violation, reason: "protocol violation" } });
  });

  it("is closed for an oversized frame or a frame out of place", async () => {
    const { deps, channel, log } = setup();
    const host = await joinTestHost(deps);
    const first = await connectTestHost(channel, deps, host);
    first.socket.sendText(`"${"x".repeat(COMPUTE_MAX_CONTROL_FRAME_BYTES)}"`);
    expect(await nextFrame(first.socket)).toEqual({ closed: { code: COMPUTE_CLOSE.violation, reason: "protocol violation" } });
    await settle();
    const second = await connectTestHost(channel, deps, host);
    second.socket.sendText(computeFrameCodec.encode({ v: 1, kind: "welcome", mode: "full" }));
    expect(await nextFrame(second.socket)).toEqual({ closed: { code: COMPUTE_CLOSE.violation, reason: "protocol violation" } });
    expect(log.filter((entry) => entry.kind === "violation")).toHaveLength(2);
  });

  it("speaks only for its own environments: inventory claiming others' is cut to its own and recorded", async () => {
    const placed: Record<string, string[]> = {};
    const { deps, channel, events, log } = setup(placed);
    const host = await joinTestHost(deps);
    const other = await joinTestHost(deps);
    placed[host.hostId] = ["env-mine"];
    placed[other.hostId] = ["env-theirs"];
    const { socket } = await connectTestHost(channel, deps, host);
    socket.sendText(computeFrameCodec.encode({ v: 1, kind: "event", event: "inventory", data: { full: true, environments: [
      { environmentId: "env-mine", epoch: 1, observation: "running" },
      { environmentId: "env-theirs", epoch: 7, observation: "absent" }
    ] } }));
    await settle();
    expect(events).toEqual([{ hostId: host.hostId, event: { event: "inventory", data: { full: true, environments: [{ environmentId: "env-mine", epoch: 1, observation: "running" }] } } }]);
    expect(log.some((entry) => entry.kind === "ignored" && entry.detail.includes("env-theirs"))).toBe(true);
  });

  it("gets a runner ticket only for an environment placed on it", async () => {
    const placed: Record<string, string[]> = {};
    const { deps, channel, tickets } = setup(placed);
    const host = await joinTestHost(deps);
    placed[host.hostId] = ["env-mine"];
    const { socket } = await connectTestHost(channel, deps, host);
    const answer = nextFrame(socket);
    socket.sendText(computeFrameCodec.encode({ v: 1, kind: "call", id: "t1", call: "enrolment.ticket", args: { environmentId: "env-mine", epoch: 3 } }));
    expect(await answer).toEqual({ v: 1, kind: "result", id: "t1", ok: true, result: { ticket: "ticket-for-env-mine" } });
    expect(tickets).toEqual([`${host.hostId}/env-mine`]);
  });
});

describe("B10 data streams", () => {
  it("binds a stream id to its host and to one use", async () => {
    const { deps, channel } = setup({});
    const host = await joinTestHost(deps);
    const intruder = await joinTestHost(deps);
    const { socket } = await connectTestHost(channel, deps, host);
    const viewer = channel.openViewer(host.hostId, { environmentId: "env-1", epoch: 1 });
    const call = await nextFrame(socket);
    if (isClosed(call) || call.kind !== "call") throw new Error("expected viewer.open");
    const { streamId } = call.args as { streamId: string };
    const stolen = await dialTestStream(channel, intruder, streamId);
    expect(await stolen.closed).toEqual({ code: COMPUTE_CLOSE.refused, reason: "not-allowed" });
    const mismatched = await dialTestStream(channel, host, streamId, { claimed: "another-stream-id-0000" });
    expect(await mismatched.closed).toEqual({ code: COMPUTE_CLOSE.refused, reason: "not-allowed" });
    const real = await dialTestStream(channel, host, streamId);
    socket.sendText(computeFrameCodec.encode({ v: 1, kind: "result", id: call.id, ok: true, result: { ok: true } }));
    const duplex = await viewer;
    const received: Buffer[] = [];
    duplex.on("data", (chunk: Buffer) => received.push(chunk));
    await real.socket.sendBinary(Buffer.from("frame-bytes"));
    await settle();
    expect(Buffer.concat(received).toString()).toBe("frame-bytes");
    const again = await dialTestStream(channel, host, streamId);
    expect(await again.closed).toEqual({ code: COMPUTE_CLOSE.refused, reason: "not-allowed" });
  });
});

describe("B6 revocation", () => {
  it("revokes the environments' trust first, then closes the control and every data connection at once, and refuses a reconnect", async () => {
    const order: string[] = [];
    const { deps, channel } = setup({}, { onHostRevoked: async (hostId) => { order.push(`trust:${hostId}`); } });
    const host = await joinTestHost(deps);
    const { socket } = await connectTestHost(channel, deps, host);
    const viewer = channel.openViewer(host.hostId, { environmentId: "env-1", epoch: 1 });
    const call = await nextFrame(socket);
    if (isClosed(call) || call.kind !== "call") throw new Error("expected viewer.open");
    const stream = await dialTestStream(channel, host, (call.args as { streamId: string }).streamId);
    socket.sendText(computeFrameCodec.encode({ v: 1, kind: "result", id: call.id, ok: true, result: { ok: true } }));
    await viewer;
    const pendingExport = channel.exportProfile(host.hostId, { environmentId: "env-1", epoch: 1, maxBytes: 1024 });
    const exportFailure = pendingExport.then(() => null, (error: unknown) => error);
    const controlClosed = new Promise<{ code: number; reason: string }>((resolve) => socket.listen({ close: (code, reason) => resolve({ code, reason }) }));
    expect(await channel.revokeHost(host.hostId, "removed by an admin")).toBe(true);
    order.push("revoked");
    expect(order).toEqual([`trust:${host.hostId}`, "revoked"]);
    expect(await controlClosed).toEqual({ code: COMPUTE_CLOSE.revoked, reason: "host-revoked" });
    expect(await stream.closed).toEqual({ code: COMPUTE_CLOSE.revoked, reason: "host-revoked" });
    expect(await exportFailure).toMatchObject({ code: "host-offline" });
    expect((await connectTestHost(channel, deps, host)).first).toEqual({ closed: { code: COMPUTE_CLOSE.refused, reason: "host-revoked" } });
  });
});
