import { randomBytes } from "node:crypto";
import { createServer, connect, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ComputeDialRefused, ComputeWebSocket, computeOriginTarget, dialComputeWebSocket, webSocketFrames } from "../index.ts";
import type { ComputeSocket } from "../index.ts";
import { ComputeChannel, COMPUTE_CLOSE, serveComputeChannel } from "../../index.ts";
import { computeSecretDigest } from "../../../credentials/index.ts";
import { COMPUTE_CHANNEL_PATH, COMPUTE_MAX_CONTROL_FRAME_BYTES, COMPUTE_PROTOCOL_VERSION, COMPUTE_STREAM_PATH, computeFrameCodec } from "../../../protocol/index.ts";
import type { ComputeFrame } from "../../../protocol/index.ts";
import { joinTestHost } from "../../../tests/fake-host.ts";
import { TEST_FACTS, testCredentialDeps } from "../../../tests/test-credential-deps.ts";

const closers: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

type Heard = { frames: ComputeFrame[]; binary: Buffer[]; closed: Promise<{ code: number; reason: string }> };

function hear(socket: ComputeSocket): Heard {
  const frames: ComputeFrame[] = [];
  const binary: Buffer[] = [];
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.listen({ text: (message) => frames.push(computeFrameCodec.decode(message)), binary: (chunk) => binary.push(chunk), close: (code, reason) => resolve({ code, reason }) });
  });
  return { frames, binary, closed };
}

function until<T>(read: () => T | undefined, what: string): Promise<T> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = (): void => {
      const value = read();
      if (value !== undefined) resolve(value);
      else if (Date.now() - started > 5000) reject(new Error(`never happened: ${what}`));
      else setTimeout(check, 5);
    };
    check();
  });
}

async function listening() {
  const deps = testCredentialDeps();
  const channel = new ComputeChannel({ credentials: deps, placements: { ownsEnvironment: async () => true }, enrolmentTicket: async () => "ticket" });
  const served = await serveComputeChannel(channel, { host: "127.0.0.1", port: 0 });
  closers.push(served.close);
  return { deps, channel, origin: `http://127.0.0.1:${served.port}` };
}

describe("the channel over real WebSockets on loopback", () => {
  it("answers 401 without a host credential, 404 off its paths and 426 to plain HTTP", async () => {
    const { origin } = await listening();
    await expect(dialComputeWebSocket({ origin, path: COMPUTE_CHANNEL_PATH, headers: {}, authority: null })).rejects.toMatchObject({ status: 401 });
    const offPath = dialComputeWebSocket({ origin, path: "/api/platform/v1/compute/elsewhere", headers: { Authorization: `FluxIQ-Host ${"c".repeat(43)}` }, authority: null });
    await expect(offPath).rejects.toBeInstanceOf(ComputeDialRefused);
    await expect(offPath).rejects.toMatchObject({ status: 404 });
    expect((await fetch(`${origin}${COMPUTE_CHANNEL_PATH}`)).status).toBe(426);
  });

  it("admits a proved host, carries calls and a large binary stream, and revocation closes both connections", async () => {
    const { deps, channel, origin } = await listening();
    const host = await joinTestHost(deps);
    const headers = { Authorization: `FluxIQ-Host ${host.credential}` };
    const control = await dialComputeWebSocket({ origin, path: COMPUTE_CHANNEL_PATH, headers, authority: null });
    const heard = hear(control);
    const challenge = await until(() => heard.frames.find((frame) => frame.kind === "challenge"), "a challenge");
    if (challenge.kind !== "challenge") throw new Error("expected a challenge");
    expect(challenge).toMatchObject({ installId: deps.installId, origin: deps.origin });
    control.sendText(computeFrameCodec.encode({ v: 1, kind: "hello", protocol: COMPUTE_PROTOCOL_VERSION, hostId: host.hostId, facts: TEST_FACTS, counter: host.counter, signature: host.key.sign("fluxiq.compute.channel.v1", [deps.installId, deps.origin, host.hostId, computeSecretDigest(host.credential), challenge.nonce]) }));
    await until(() => heard.frames.find((frame) => frame.kind === "welcome"), "the welcome");
    expect(channel.isOnline(host.hostId)).toBe(true);

    const viewer = channel.openViewer(host.hostId, { environmentId: "env-1", epoch: 1 });
    const call = await until(() => heard.frames.find((frame) => frame.kind === "call"), "viewer.open");
    if (call.kind !== "call") throw new Error("expected a call");
    const streamId = (call.args as { streamId: string }).streamId;
    const data = await dialComputeWebSocket({ origin, path: `${COMPUTE_STREAM_PATH}/${streamId}`, headers, authority: null });
    const dataHeard = hear(data);
    const streamChallenge = await until(() => dataHeard.frames.find((frame) => frame.kind === "challenge"), "the stream's challenge");
    if (streamChallenge.kind !== "challenge") throw new Error("expected a challenge");
    data.sendText(computeFrameCodec.encode({ v: 1, kind: "stream", hostId: host.hostId, streamId, signature: host.key.sign("fluxiq.compute.stream.v1", [deps.installId, deps.origin, host.hostId, computeSecretDigest(host.credential), streamId, streamChallenge.nonce]) }));
    control.sendText(computeFrameCodec.encode({ v: 1, kind: "result", id: call.id, ok: true, result: { ok: true } }));
    const duplex = await viewer;
    const received: Buffer[] = [];
    duplex.on("data", (chunk: Buffer) => received.push(chunk));
    const sent = randomBytes(600_000);
    for (let at = 0; at < sent.length; at += 200_000) await data.sendBinary(sent.subarray(at, at + 200_000));
    await until(() => (Buffer.concat(received).length === sent.length ? true : undefined), "every byte");
    expect(Buffer.concat(received).equals(sent)).toBe(true);
    duplex.write(Buffer.from("input"));
    await until(() => (dataHeard.binary.length > 0 ? true : undefined), "bytes the other way");
    expect(Buffer.concat(dataHeard.binary).toString()).toBe("input");

    await channel.revokeHost(host.hostId, "removed");
    expect(await heard.closed).toEqual({ code: COMPUTE_CLOSE.revoked, reason: "host-revoked" });
    expect(await dataHeard.closed).toEqual({ code: COMPUTE_CLOSE.revoked, reason: "host-revoked" });
  });
});

describe("the WebSocket connection itself", () => {
  async function rawPair(): Promise<{ server: ComputeWebSocket; client: Socket }> {
    const accepted = new Promise<Socket>((resolve) => {
      const listener = createServer(resolve);
      listener.listen(0, "127.0.0.1", () => {
        const address = listener.address();
        if (address === null || typeof address === "string") throw new Error("no port");
        const client = connect(address.port, "127.0.0.1");
        client.on("error", () => {
          /* best-effort: the test reads the server side's close */
        });
        clients.push(client);
      });
      closers.push(() => new Promise<void>((done) => listener.close(() => done())));
    });
    const clients: Socket[] = [];
    const socket = await accepted;
    closers.push(() => clients.forEach((client) => client.destroy()));
    return { server: new ComputeWebSocket(socket, "server"), client: await until(() => clients[0], "the client") };
  }

  it("closes with 1009 on a frame declared larger than a control frame, before reading its payload", async () => {
    const { server, client } = await rawPair();
    const heard = hear(server);
    const header = Buffer.alloc(10);
    header[0] = 0x82;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(COMPUTE_MAX_CONTROL_FRAME_BYTES + 1), 2);
    client.write(header);
    expect(await heard.closed).toEqual({ code: 1009, reason: "frame too large" });
  });

  it("closes with 1003 on a fragmented frame", async () => {
    const { server, client } = await rawPair();
    const heard = hear(server);
    const frame = webSocketFrames.encode(1, Buffer.from("half"), true);
    frame[0] = frame[0]! & 0x7f;
    client.write(frame);
    expect(await heard.closed).toEqual({ code: 1003, reason: "fragmented frames are not used" });
  });

  it("reads masked and unmasked frames of every length form", () => {
    for (const size of [0, 125, 126, 65_535, 65_536]) {
      for (const masked of [true, false]) {
        const payload = randomBytes(size);
        const read = webSocketFrames.read(webSocketFrames.encode(2, payload, masked), COMPUTE_MAX_CONTROL_FRAME_BYTES);
        expect(read.kind).toBe("frame");
        if (read.kind === "frame") expect(read.frame.payload.equals(payload)).toBe(true);
      }
    }
  });
});

describe("L4 where a host may dial", () => {
  it("uses TLS for https, adding a company root to the public ones", async () => {
    const target = await computeOriginTarget("https://app.example.org:8443", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n");
    expect(target).toMatchObject({ secure: true, host: "app.example.org", port: 8443, servername: "app.example.org" });
    if (target.secure) expect(target.ca?.length).toBeGreaterThan(1);
  });

  it("allows plain http only to a name whose every address is loopback, and dials that address", async () => {
    await expect(computeOriginTarget("http://localhost:4780", null, async () => ["127.0.0.1", "::1"])).resolves.toMatchObject({ secure: false, host: "127.0.0.1", port: 4780 });
    await expect(computeOriginTarget("http://panel.example.org", null, async () => ["127.0.0.1", "203.0.113.4"])).rejects.toThrow(/only allowed to this machine/u);
    await expect(computeOriginTarget("http://203.0.113.4", null)).rejects.toThrow(/only allowed to this machine/u);
    await expect(computeOriginTarget("ftp://app.example.org", null)).rejects.toThrow(/https/u);
  });
});
