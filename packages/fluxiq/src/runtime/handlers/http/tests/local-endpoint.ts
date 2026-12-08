import { createServer, type IncomingHttpHeaders, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";

// Test support: a developer's endpoint on 127.0.0.1 and an ephemeral port (never 4000), recording
// every request it receives, and a server for the callback listener. Closed by each test.

export type ReceivedRequest = { method: string; url: string; headers: IncomingHttpHeaders; body: string };

export type EndpointAnswer = { status: number; body?: string; headers?: Record<string, string> };

export type LocalServer = { port: number; base: string; received: ReceivedRequest[]; close(): Promise<void> };

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  if (port === 4000) throw new Error("Port 4000 is never used.");
  return port;
}

function closer(server: Server): () => Promise<void> {
  return () =>
    new Promise<void>((resolve, reject) => {
      server.closeAllConnections();
      server.close((error) => (error ? reject(error) : resolve()));
    });
}

/** An endpoint that answers each request with `answer(request, index)`. */
export async function startEndpoint(answer: (request: ReceivedRequest, index: number) => EndpointAnswer | Promise<EndpointAnswer>): Promise<LocalServer> {
  const received: ReceivedRequest[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const entry = { method: request.method ?? "", url: request.url ?? "", headers: request.headers, body: Buffer.concat(chunks).toString("utf8") };
      received.push(entry);
      void Promise.resolve(answer(entry, received.length - 1)).then((reply) => {
        response.writeHead(reply.status, { "content-type": "application/json", ...reply.headers });
        response.end(reply.body ?? "");
      });
    });
  });
  const port = await listen(server);
  return { port, base: `http://localhost:${port}`, received, close: closer(server) };
}

/** A server for a Node request listener, such as the callback listener. */
export async function startListener(listener: RequestListener): Promise<LocalServer> {
  const server = createServer(listener);
  const port = await listen(server);
  return { port, base: `http://127.0.0.1:${port}`, received: [], close: closer(server) };
}
