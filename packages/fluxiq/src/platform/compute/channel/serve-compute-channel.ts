import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { COMPUTE_CHANNEL_PATH, COMPUTE_STREAM_PATH } from "../protocol/index.ts";
import type { ComputeChannel } from "./compute-channel.ts";
import { acceptComputeWebSocket } from "./websocket/index.ts";

const AUTHORIZATION = /^FluxIQ-Host ([A-Za-z0-9_-]{16,512})$/u;
const STREAM_ID = /^[A-Za-z0-9_-]{16,512}$/u;

export type ComputeChannelServer = { server: Server; host: string; port: number; close(): Promise<void> };

function refuse(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function route(channel: ComputeChannel, request: IncomingMessage, socket: Duplex, head: Buffer): void {
  const path = new URL(request.url ?? "/", "http://channel.invalid").pathname;
  const credential = AUTHORIZATION.exec(request.headers.authorization ?? "")?.[1];
  if (credential === undefined) {
    refuse(socket, 401, "Unauthorized");
    return;
  }
  if (path === COMPUTE_CHANNEL_PATH) {
    const accepted = acceptComputeWebSocket(request, socket, head);
    if (accepted !== null) void channel.acceptControl(accepted, credential);
    return;
  }
  const streamId = path.startsWith(`${COMPUTE_STREAM_PATH}/`) ? path.slice(COMPUTE_STREAM_PATH.length + 1) : "";
  if (!STREAM_ID.test(streamId)) {
    refuse(socket, 404, "Not Found");
    return;
  }
  const accepted = acceptComputeWebSocket(request, socket, head);
  if (accepted !== null) void channel.acceptStream(accepted, streamId, credential);
}

/**
 * The panel's compute channel listener (`server.compute.channel.port`, 4780 by default; never 4000):
 * the control connection at `COMPUTE_CHANNEL_PATH` and data connections under `COMPUTE_STREAM_PATH`.
 * A request without `Authorization: FluxIQ-Host <credential>` is answered 401 before any upgrade;
 * everything else about trust is decided by the channel after the upgrade.
 */
export function serveComputeChannel(channel: ComputeChannel, options: { host: string; port: number }): Promise<ComputeChannelServer> {
  const server = createServer((_request, response) => {
    response.writeHead(426, { "content-type": "text/plain", connection: "close" });
    response.end("This address takes compute host connections only.");
  });
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => route(channel, request, socket, head));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      const address = server.address() as AddressInfo;
      resolve({
        server,
        host: options.host,
        port: address.port,
        close: () => new Promise<void>((done) => {
          channel.close();
          server.close(() => done());
          server.closeAllConnections();
        })
      });
    });
  });
}
