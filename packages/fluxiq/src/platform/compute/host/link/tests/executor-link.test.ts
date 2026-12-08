import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { computeExecutorLinkClient, computeLinkFrames, LINK_FRAME, serveComputeExecutorLink } from "../index.ts";
import type { ComputeLinkFrame } from "../index.ts";
import { ComputeRefusal } from "../../../model/index.ts";
import { COMPUTE_MAX_CONTROL_FRAME_BYTES } from "../../../protocol/index.ts";
import { FakeExecutor } from "../../tests/fake-executor.ts";

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

function linkPath(): string {
  const name = `fleet-link-${randomBytes(6).toString("hex")}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
}

async function link(executor = new FakeExecutor()) {
  const path = linkPath();
  const served = await serveComputeExecutorLink(executor, path);
  closers.push(served.close);
  return { path, executor, client: computeExecutorLinkClient(path) };
}

/** Raw bytes on the link, as a compromised agent could write them; the frames the executor answers. */
function raw(path: string, bytes: Buffer): Promise<ComputeLinkFrame[]> {
  return new Promise((resolve) => {
    const frames: ComputeLinkFrame[] = [];
    const socket = connect(path);
    const read = computeLinkFrames.reader((frame) => frames.push(frame));
    socket.on("data", (chunk: Buffer) => read(chunk));
    socket.on("error", () => {
      /* best-effort: the test reads what arrived before the executor closed */
    });
    socket.on("close", () => resolve(frames));
    socket.write(bytes);
  });
}

describe("the agent-executor link (M5)", () => {
  it("carries a call and its answer, and a refusal with its code", async () => {
    const refusing = new FakeExecutor(undefined, { "environment.stop": () => { throw new ComputeRefusal("not-allowed", "fenced"); } });
    const { client, executor } = await link(refusing);
    await expect(client.call("host.capacity", {})).resolves.toEqual({ reported: { memoryBytes: 1024, cpus: 2, diskBytes: 4096 }, inUse: { memoryBytes: 0, cpus: 0, diskBytes: 0 } });
    await expect(client.call("environment.stop", { environmentId: "env-1", epoch: 1 })).rejects.toMatchObject({ code: "not-allowed", message: "fenced" });
    expect(executor.calls.map((entry) => entry.call)).toEqual(["host.capacity", "environment.stop"]);
  });

  it("streams a profile out and in, and a viewer both ways", async () => {
    const big = randomBytes(300_000);
    const { client, executor } = await link(new FakeExecutor(big));
    const chunks: Buffer[] = [];
    for await (const chunk of client.exportProfile({ environmentId: "env-1", epoch: 2, maxBytes: 1_000_000 })) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(big)).toBe(true);
    await expect(client.importProfile({ environmentId: "env-1", epoch: 2, maxBytes: 1_000_000 }, Readable.from([big.subarray(0, 1000), big.subarray(1000)]))).resolves.toEqual({ bytes: big.length });
    expect(executor.imported[0]?.equals(big)).toBe(true);
    const viewer = client.openViewer({ environmentId: "env-1", epoch: 2 });
    const echoed = new Promise<string>((resolve) => viewer.once("data", (chunk: Buffer) => resolve(chunk.toString())));
    viewer.write("pixels");
    expect(await echoed).toBe("pixels");
    const errors: Error[] = [];
    viewer.on("error", (error: Error) => errors.push(error));
    const closed = new Promise((resolve) => viewer.once("close", resolve));
    viewer.destroy();
    await closed;
    // Destroying a duplex without an error reports an AbortError; nothing else may go wrong.
    expect(errors.map((error) => error.name).filter((name) => name !== "AbortError")).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(executor.viewers[0]?.destroyed).toBe(true);
  });

  it("refuses a link that does not start with a request, or whose request is malformed, without touching the executor", async () => {
    const { path, executor } = await link();
    const outOfOrder = await raw(path, computeLinkFrames.encode(LINK_FRAME.data, Buffer.from("x")));
    const malformed = await raw(path, computeLinkFrames.json(LINK_FRAME.request, { kind: "shell", command: "rm -rf /" }));
    const badArgs = await raw(path, computeLinkFrames.json(LINK_FRAME.request, { kind: "export", args: { environmentId: "../escape", epoch: 1, maxBytes: 1 } }));
    for (const frames of [outOfOrder, malformed, badArgs]) {
      expect(frames).toHaveLength(1);
      expect(JSON.parse(frames[0]!.payload.toString())).toMatchObject({ ok: false });
    }
    expect(executor.calls).toEqual([]);
    expect(executor.transfers).toEqual([]);
  });

  it("refuses a frame longer than a control frame may be", () => {
    const header = Buffer.alloc(5);
    header[0] = LINK_FRAME.request;
    header.writeUInt32BE(COMPUTE_MAX_CONTROL_FRAME_BYTES + 1, 1);
    const read = computeLinkFrames.reader(() => {
      throw new Error("no frame should be read");
    });
    expect(() => read(header)).toThrow(/never writes/u);
  });
});
