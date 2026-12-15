// Opt-in WebSocket client gateway + managed-client HTTP listener + host enrolment controller for `fluxiq/local`.

import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseClientGatewayOriginAllowlist } from "@fluxiq/contracts/platform";
import type { FluxIQ as FluxIQRuntime } from "../framework/index.ts";
import {
  createClientGatewayOriginPolicy,
  isLoopbackHost,
  startClientGatewayWebSocketServer,
  type ClientGatewayWebSocketServerHandle
} from "../server/client-gateway-websocket/index.ts";
import { programApiListener } from "../server/headless/index.ts";
import type { LocalClientGateway, LocalClientGatewayOptions } from "./types.ts";

const HIGHEST_PORT = 0xffff;

export type LocalClientGatewayController = {
  readonly clientGateway: LocalClientGateway;
  close(): Promise<void>;
};

function normalizeBindHost(value: string | undefined, label: string, fallback: string): string {
  const resolved = (value ?? fallback).trim();
  if (!resolved) {
    throw new Error(`local.clientGateway.${label} must not be empty.`);
  }
  return resolved;
}

function validatePort(value: number | undefined, label: string): number {
  const port = value ?? 0;
  if (!Number.isInteger(port) || port < 0 || port > HIGHEST_PORT) {
    throw new Error(`local.clientGateway.${label} must be an integer between 0 and ${HIGHEST_PORT}.`);
  }
  return port;
}

function formatConnectHost(bindHost: string): string {
  if (bindHost === "0.0.0.0") return "127.0.0.1";
  if (bindHost === "::") return "[::1]";
  return bindHost.includes(":") && !bindHost.startsWith("[") ? `[${bindHost}]` : bindHost;
}

async function waitForListening(server: HttpServer): Promise<void> {
  if (server.listening) return;
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
  });
}

async function listenHttpServer(server: HttpServer, port: number, host: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

/** Validates `local.clientGateway` options before opening files or binding sockets (fail-closed). */
export function validateLocalClientGatewayOptions(options: LocalClientGatewayOptions): {
  wsHost: string;
  wsPort: number;
  httpHost: string;
  httpPort: number;
  allowedOrigins: string[] | undefined;
} {
  const wsHost = normalizeBindHost(options.host, "host", "127.0.0.1");
  const wsPort = validatePort(options.port, "port");
  const httpHost = normalizeBindHost(options.httpHost, "httpHost", wsHost);
  const httpPort = validatePort(options.httpPort, "httpPort");
  const allowPublicBind = options.allowPublicBind === true;

  if (!allowPublicBind) {
    if (!isLoopbackHost(wsHost)) {
      throw new Error(
        `Refusing to bind local clientGateway WebSocket listener on non-loopback host "${wsHost}" without allowPublicBind: true.`
      );
    }
    if (!isLoopbackHost(httpHost)) {
      throw new Error(
        `Refusing to bind local clientGateway HTTP listener on non-loopback host "${httpHost}" without allowPublicBind: true.`
      );
    }
  }

  let allowedOrigins: string[] | undefined;
  if (options.allowedOrigins !== undefined) {
    const entries = [...options.allowedOrigins];
    const parsed = parseClientGatewayOriginAllowlist(entries);
    if (parsed.refused.length > 0) {
      throw new Error(
        `Invalid local.clientGateway.allowedOrigins entries: ${parsed.refused.join(", ")}. Entries must be exact http/https origins, chrome-extension://<32-char-id>, moz-extension://<uuid>, or moz-extension://*.`
      );
    }
    if (parsed.rules.length === 0) {
      throw new Error("local.clientGateway.allowedOrigins must include at least one valid origin when provided.");
    }
    allowedOrigins = entries;
  }

  createClientGatewayOriginPolicy({
    profile: "local",
    host: wsHost,
    allowedOrigins,
    warn: () => undefined
  });

  return { wsHost, wsPort, httpHost, httpPort, allowedOrigins };
}

/** Starts `fluxiq/local`'s opt-in WS client gateway and managed-client/program HTTP server. */
export async function startLocalClientGateway(
  runtime: FluxIQRuntime,
  options: LocalClientGatewayOptions
): Promise<LocalClientGatewayController> {
  const validated = validateLocalClientGatewayOptions(options);
  const gatewayService = runtime.programs.clientGateway;

  let wsHandle: ClientGatewayWebSocketServerHandle | undefined;
  let httpServer: HttpServer | undefined;
  let closed = false;
  let closePromise: Promise<void> | undefined;

  const shutdownServers = async (): Promise<void> => {
    closed = true;
    const errors: unknown[] = [];
    if (httpServer) {
      try {
        httpServer.closeAllConnections();
        await new Promise<void>((resolve, reject) => {
          httpServer!.close((error) => (error ? reject(error) : resolve()));
        });
      } catch (error) {
        errors.push(error);
      }
    }
    if (wsHandle) {
      try {
        await wsHandle.close();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "local_fluxiq.client_gateway_close_failed");
  };

  try {
    wsHandle = startClientGatewayWebSocketServer({
      gateway: gatewayService,
      host: validated.wsHost,
      port: validated.wsPort,
      path: "/client",
      ...(validated.allowedOrigins === undefined ? {} : { allowedOrigins: validated.allowedOrigins }),
      profile: "local"
    });
    await waitForListening(wsHandle.server);

    // Deliberately omit `fluxNodes`: `/api/fluxnode/v1/*` stays strictly loopback-only on the internal listener.
    httpServer = createServer(programApiListener({ fluxiq: runtime }, undefined));
    await listenHttpServer(httpServer, validated.httpPort, validated.httpHost);

    const wsAddress = wsHandle.server.address() as AddressInfo;
    const httpAddress = httpServer.address() as AddressInfo;
    const gatewayUrl = new URL(`ws://${formatConnectHost(validated.wsHost)}:${wsAddress.port}${wsHandle.path}`).href;
    const coreApiUrl = new URL(`http://${formatConnectHost(validated.httpHost)}:${httpAddress.port}`).origin;

    const assertOpen = (): void => {
      if (closed) {
        throw new Error("Local FluxIQ clientGateway is closed.");
      }
    };

    const clientGateway: LocalClientGateway = {
      gatewayUrl,
      coreApiUrl,
      issueHostEnrolment: async (input) => {
        assertOpen();
        await gatewayService.ready();
        return gatewayService.managedHosts.issueHostEnrolment(input);
      },
      revokeManagedHost: async (hostId, reason) => {
        assertOpen();
        await gatewayService.ready();
        return await gatewayService.managedHosts.revokeManagedHost(hostId, reason);
      },
      listConnectedClients: async () => {
        assertOpen();
        await gatewayService.ready();
        return gatewayService.snapshot().sessions.filter((session) => session.disconnectedAt === undefined);
      }
    };

    return {
      clientGateway,
      close: () => {
        closePromise ??= shutdownServers();
        return closePromise;
      }
    };
  } catch (error) {
    try {
      await shutdownServers();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "local_fluxiq.client_gateway_start_failed");
    }
    throw error;
  }
}
