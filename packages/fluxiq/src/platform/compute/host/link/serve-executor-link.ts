import { createServer, type Server, type Socket } from "node:net";
import { PassThrough, type Duplex, type Readable } from "node:stream";
import { ComputeRefusal } from "../../model/index.ts";
import { computeFrameFields as f } from "../../protocol/index.ts";
import type { ComputeExecutorCallName, ComputeExecutorCalls, ComputeExecutorPort, ComputeTransferArgs } from "../executor/index.ts";
import { computeLinkFrames, LINK_FRAME, type ComputeLinkFrame } from "./link-frames.ts";

function transferArgs(value: unknown): ComputeTransferArgs {
  const bag = f.record(value, ["environmentId", "epoch", "maxBytes"], "transfer");
  return { environmentId: f.environmentId(bag, "environmentId", "transfer"), epoch: f.count(bag, "epoch", "transfer"), maxBytes: f.count(bag, "maxBytes", "transfer") };
}

function viewerArgs(value: unknown): { environmentId: string; epoch: number } {
  const bag = f.record(value, ["environmentId", "epoch"], "viewer");
  return { environmentId: f.environmentId(bag, "environmentId", "viewer"), epoch: f.count(bag, "epoch", "viewer") };
}

function failure(error: unknown): { ok: false; error: { code: string; message: string } } {
  if (error instanceof ComputeRefusal) return { ok: false, error: { code: error.code, message: error.message } };
  return { ok: false, error: { code: "failed", message: error instanceof Error ? error.message : String(error) } };
}

function pump(source: Readable, socket: Socket): void {
  source.on("data", (chunk: Buffer) => {
    if (!socket.write(computeLinkFrames.encode(LINK_FRAME.data, chunk))) {
      source.pause();
      socket.once("drain", () => source.resume());
    }
  });
}

/** Serves one link connection: exactly one request, then its answer or its stream. */
function serveConnection(executor: ComputeExecutorPort, socket: Socket): void {
  let inbound: PassThrough | Duplex | null = null;
  let started = false;
  const answer = (value: unknown): void => {
    socket.end(computeLinkFrames.json(LINK_FRAME.answer, value));
  };
  const start = (frame: ComputeLinkFrame): void => {
    const request = f.record(JSON.parse(frame.payload.toString("utf8")), ["kind", "call", "args"], "link");
    const kind = f.oneOf(request, "kind", "link", ["call", "export", "import", "viewer"]);
    if (kind === "call") {
      executor.call(f.text(request, "call", "link") as ComputeExecutorCallName, request["args"] as ComputeExecutorCalls[ComputeExecutorCallName]["args"]).then((result) => answer({ ok: true, result }), (error: unknown) => answer(failure(error)));
    } else if (kind === "export") {
      const exported = executor.exportProfile(transferArgs(request["args"]));
      pump(exported, socket);
      exported.on("end", () => socket.end(computeLinkFrames.json(LINK_FRAME.end, { ok: true })));
      exported.on("error", (error) => socket.end(computeLinkFrames.json(LINK_FRAME.end, failure(error))));
    } else if (kind === "import") {
      const source = new PassThrough();
      inbound = source;
      executor.importProfile(transferArgs(request["args"]), source).then((result) => answer({ ok: true, result }), (error: unknown) => answer(failure(error)));
    } else {
      const viewer = executor.openViewer(viewerArgs(request["args"]));
      inbound = viewer;
      pump(viewer, socket);
      viewer.on("end", () => socket.end());
      viewer.on("error", () => socket.destroy());
      socket.on("close", () => viewer.destroy());
    }
  };
  const read = computeLinkFrames.reader((frame) => {
    if (!started) {
      if (frame.type !== LINK_FRAME.request) throw new Error("The link must start with a request.");
      started = true;
      start(frame);
      return;
    }
    if (inbound === null) throw new Error("The link sent data to an operation that takes none.");
    if (frame.type === LINK_FRAME.data) inbound.write(frame.payload);
    else if (frame.type === LINK_FRAME.end) inbound.end();
    else throw new Error("The link sent a frame out of order.");
  });
  socket.on("data", (chunk: Buffer) => {
    try {
      read(chunk);
    } catch (error) {
      socket.end(computeLinkFrames.json(LINK_FRAME.answer, failure(error)));
    }
  });
  socket.on("error", () => socket.destroy());
}

/**
 * The executor's side of the agent link (M5): a Unix socket in the volume both containers share.
 * Every connection carries one operation; the executor reads its arguments itself.
 */
export function serveComputeExecutorLink(executor: ComputeExecutorPort, path: string): Promise<{ server: Server; close(): Promise<void> }> {
  const server = createServer((socket) => serveConnection(executor, socket));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, () => {
      server.off("error", reject);
      resolve({ server, close: () => new Promise<void>((done) => server.close(() => done())) });
    });
  });
}
