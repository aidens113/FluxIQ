import { connect, type Socket } from "node:net";
import { Duplex, PassThrough, Readable } from "node:stream";
import { ComputeRefusal } from "../../model/index.ts";
import type { ComputeRefusalCode } from "../../model/index.ts";
import type { ComputeExecutorCallName, ComputeExecutorCalls, ComputeExecutorPort, ComputeTransferArgs } from "../executor/index.ts";
import { computeLinkFrames, LINK_FRAME, type ComputeLinkFrame } from "./link-frames.ts";

type Answer = { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };

function refusal(answer: Extract<Answer, { ok: false }>): ComputeRefusal {
  return new ComputeRefusal(answer.error.code as ComputeRefusalCode, answer.error.message);
}

function open(path: string, request: unknown, onFrame: (frame: ComputeLinkFrame) => void, onClose: () => void): Socket {
  const socket = connect(path);
  const read = computeLinkFrames.reader(onFrame);
  socket.on("data", (chunk: Buffer) => {
    try {
      read(chunk);
    } catch (error) {
      socket.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  });
  socket.on("close", onClose);
  socket.on("error", () => {
    /* best-effort: every failure also closes the socket, and the close handler settles the operation */
  });
  socket.write(computeLinkFrames.json(LINK_FRAME.request, request));
  return socket;
}

function answerOf(frame: ComputeLinkFrame): Answer {
  return JSON.parse(frame.payload.toString("utf8")) as Answer;
}

function send(source: Readable, socket: Socket): void {
  source.on("data", (chunk: Buffer) => {
    if (!socket.write(computeLinkFrames.encode(LINK_FRAME.data, chunk))) {
      source.pause();
      socket.once("drain", () => source.resume());
    }
  });
  source.on("end", () => socket.write(computeLinkFrames.encode(LINK_FRAME.end, Buffer.alloc(0))));
  source.on("error", () => socket.destroy());
}

/** The agent's side of the link to its executor: each operation on its own Unix socket connection. */
export function computeExecutorLinkClient(path: string): ComputeExecutorPort {
  return {
    call<N extends ComputeExecutorCallName>(call: N, args: ComputeExecutorCalls[N]["args"]): Promise<ComputeExecutorCalls[N]["result"]> {
      return new Promise((resolve, reject) => {
        let settled = false;
        open(path, { kind: "call", call, args }, (frame) => {
          if (frame.type !== LINK_FRAME.answer) return;
          settled = true;
          const answer = answerOf(frame);
          if (answer.ok) resolve(answer.result as ComputeExecutorCalls[N]["result"]);
          else reject(refusal(answer));
        }, () => {
          if (!settled) reject(new Error("The executor link closed without an answer."));
        });
      });
    },
    exportProfile(args: ComputeTransferArgs): Readable {
      const out = new PassThrough();
      let ended = false;
      const socket = open(path, { kind: "export", args }, (frame) => {
        if (frame.type === LINK_FRAME.data) {
          if (!out.write(frame.payload)) {
            socket.pause();
            out.once("drain", () => socket.resume());
          }
          return;
        }
        ended = true;
        const answer = answerOf(frame);
        if (frame.type === LINK_FRAME.end && answer.ok) out.end();
        else out.destroy(answer.ok ? new Error("The executor answered out of order.") : refusal(answer));
      }, () => {
        if (!ended) out.destroy(new Error("The executor link closed before the export ended."));
      });
      return out;
    },
    importProfile(args: ComputeTransferArgs, source: Readable): Promise<{ bytes: number }> {
      return new Promise((resolve, reject) => {
        let settled = false;
        const socket = open(path, { kind: "import", args }, (frame) => {
          if (frame.type !== LINK_FRAME.answer) return;
          settled = true;
          const answer = answerOf(frame);
          if (answer.ok) resolve(answer.result as { bytes: number });
          else reject(refusal(answer));
        }, () => {
          if (!settled) reject(new Error("The executor link closed without an answer."));
        });
        send(source, socket);
      });
    },
    openViewer(args: { environmentId: string; epoch: number }): Duplex {
      const output = new PassThrough();
      const input = new PassThrough();
      const socket = open(path, { kind: "viewer", args }, (frame) => {
        if (frame.type === LINK_FRAME.data) output.write(frame.payload);
        else output.destroy(new Error("The viewer was refused."));
      }, () => output.end());
      send(input, socket);
      const viewer = Duplex.from({ readable: output, writable: input });
      // A viewer closed or destroyed on this side ends the link, so the executor's relay process ends too.
      viewer.on("close", () => socket.destroy());
      return viewer;
    }
  };
}
