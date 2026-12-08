import { ComputeRefusal } from "../model/index.ts";
import { computeFrameCodec } from "../protocol/index.ts";
import type { ComputeFrame } from "../protocol/index.ts";
import type { ComputeSocket } from "./websocket/index.ts";

type AnswerKind = "hello" | "stream";

/**
 * Sends a connection its challenge and waits for the one frame that answers it: `hello` on a control
 * connection, `stream` on a data connection. The wait lasts as long as the challenge can be answered
 * (its own expiry), so an unauthenticated connection never stays open past it.
 */
export function awaitComputeAnswer<K extends AnswerKind>(socket: ComputeSocket, input: { kind: K; nonce: string; expiresAtMs: number; installId: string; origin: string; now: () => number }): Promise<Extract<ComputeFrame, { kind: K }>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ComputeRefusal("proof-invalid", "The challenge was not answered in time.")), Math.max(0, input.expiresAtMs - input.now()));
    timer.unref();
    const settle = (action: () => void): void => {
      clearTimeout(timer);
      action();
    };
    socket.listen({
      text: (message) => settle(() => {
        try {
          const frame = computeFrameCodec.decode(message);
          if (frame.kind !== input.kind) throw new ComputeRefusal("invalid-request", `Expected a ${input.kind} frame.`);
          resolve(frame as Extract<ComputeFrame, { kind: K }>);
        } catch (error) {
          reject(error);
        }
      }),
      binary: () => settle(() => reject(new ComputeRefusal("invalid-request", "Binary data before authentication."))),
      close: () => settle(() => reject(new ComputeRefusal("host-offline", "The connection closed during its handshake.")))
    });
    socket.sendText(computeFrameCodec.encode({ v: 1, kind: "challenge", nonce: input.nonce, installId: input.installId, origin: input.origin }));
  });
}
