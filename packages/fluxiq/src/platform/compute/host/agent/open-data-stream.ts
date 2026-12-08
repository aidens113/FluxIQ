import type { ComputeSocket } from "../../channel/index.ts";
import { computeSecretDigest } from "../../credentials/index.ts";
import { ComputeRefusal } from "../../model/index.ts";
import { COMPUTE_STREAM_PATH, computeFrameCodec } from "../../protocol/index.ts";
import type { ComputeFrame } from "../../protocol/index.ts";
import type { ComputeHostAgentOptions } from "./types.ts";

/**
 * Dials the data connection Core named for one stream and proves it: the current credential, and a
 * signature over the install, the dialled origin, the host, the credential's digest, the stream id
 * and the challenge this connection was sent. A challenge naming another install is refused (L1).
 * The connection is handed over, paused, once Core's `welcome` says the stream was claimed, so no
 * byte is sent before Core listens and none Core sends after its welcome is lost before the
 * caller's reader takes it; that reader resumes it.
 */
export function openComputeDataStream(options: ComputeHostAgentOptions, credential: string, streamId: string): Promise<ComputeSocket> {
  const { state, key } = options;
  return options.dial(`${COMPUTE_STREAM_PATH}/${streamId}`, { Authorization: `FluxIQ-Host ${credential}` }).then((socket) => new Promise((resolve, reject) => {
    let phase: "challenge" | "welcome" | "handed" = "challenge";
    const refuse = (error: Error): void => {
      socket.close(1008, "data connection refused");
      reject(error);
    };
    const take = (frame: ComputeFrame): void => {
      if (phase === "challenge") {
        if (frame.kind !== "challenge" || frame.installId !== state.installId || frame.origin !== state.origin) throw new ComputeRefusal("proof-invalid", "The data connection's challenge was not this install's.");
        const signature = key.sign("fluxiq.compute.stream.v1", [state.installId, state.origin, state.hostId, computeSecretDigest(credential), streamId, frame.nonce]);
        socket.sendText(computeFrameCodec.encode({ v: 1, kind: "stream", hostId: state.hostId, streamId, signature }));
        phase = "welcome";
        return;
      }
      if (phase === "welcome" && frame.kind === "welcome" && frame.mode === "full") {
        phase = "handed";
        socket.pause();
        resolve(socket);
        return;
      }
      throw new ComputeRefusal("invalid-request", "The data connection sent a frame out of order.");
    };
    socket.listen({
      text: (message) => {
        try {
          take(computeFrameCodec.decode(message));
        } catch (error) {
          refuse(error instanceof Error ? error : new Error(String(error)));
        }
      },
      close: () => reject(new ComputeRefusal("host-offline", "The data connection closed before Core admitted the stream."))
    });
  }));
}
