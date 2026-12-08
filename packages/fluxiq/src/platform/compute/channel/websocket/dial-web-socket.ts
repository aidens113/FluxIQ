import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WEBSOCKET_ACCEPT_GUID } from "./accept-web-socket.ts";
import { ComputeWebSocket } from "./compute-web-socket.ts";
import { computeOriginRequest } from "./origin-request.ts";
import { computeOriginTarget } from "./origin-target.ts";

export type ComputeDialOptions = {
  /** `https://...`, or `http://` to a name that resolves only to loopback. */
  origin: string;
  path: string;
  headers: Readonly<Record<string, string>>;
  /** A public root certificate (PEM) trusted besides the public ones, from `--ca`; never a secret. */
  authority: string | null;
  /** For tests; `dns.lookup` by default. */
  resolve?: (host: string) => Promise<string[]>;
};

/** The refusal a dial meets before the connection opens: an HTTP status and its body text. */
export class ComputeDialRefused extends Error {
  constructor(readonly status: number, readonly body: string) {
    super(`The server answered ${status} instead of opening the connection.`);
    this.name = "ComputeDialRefused";
  }
}

/** Opens a client WebSocket to the panel's origin (TLS, or plain only to loopback, L4). */
export async function dialComputeWebSocket(options: ComputeDialOptions): Promise<ComputeWebSocket> {
  const target = await computeOriginTarget(options.origin, options.authority, options.resolve);
  const key = randomBytes(16).toString("base64");
  const request = computeOriginRequest(target, {
    method: "GET",
    path: options.path,
    headers: { ...options.headers, Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13" }
  });
  return new Promise((resolve, reject) => {
    request.on("upgrade", (response: IncomingMessage, socket: Duplex, head: Buffer) => {
      const expected = createHash("sha1").update(`${key}${WEBSOCKET_ACCEPT_GUID}`).digest("base64");
      if (response.headers["sec-websocket-accept"] !== expected) {
        socket.destroy();
        reject(new Error("The server's WebSocket answer did not match the request."));
        return;
      }
      resolve(new ComputeWebSocket(socket, "client", head));
    });
    request.on("response", (response: IncomingMessage) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
      });
      response.on("end", () => reject(new ComputeDialRefused(response.statusCode ?? 0, body)));
    });
    request.on("error", reject);
    request.end();
  });
}
