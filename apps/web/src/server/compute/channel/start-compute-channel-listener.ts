import { serverSetting } from "fluxiq";
import { serveComputeChannel } from "fluxiq/platform";
import type { ComputeChannelServer } from "fluxiq/platform";
import type { ComputeChannelServices } from "./compute-channel-services";

/** The channel's port when `server.compute.channel.port` is unset; never 4000 (NoMachine's on the operator's machine). */
const DEFAULT_CHANNEL_PORT = 4780;
const RESERVED_PORT = 4000;

/**
 * Starts the panel's compute channel listener, its own HTTP server beside the panel as the viewer
 * socket has. It binds loopback by default; a container deployment passes its internal address, and
 * the public origin reaches it through the proxy block `handle /api/platform/v1/compute/channel*`.
 */
export function startComputeChannelListener(services: ComputeChannelServices, options: { host?: string; port?: number } = {}): Promise<ComputeChannelServer> {
  const configured = serverSetting<number>("server.compute.channel.port");
  const port = options.port ?? configured ?? DEFAULT_CHANNEL_PORT;
  if (!Number.isSafeInteger(port) || port < 0 || port === RESERVED_PORT) throw new Error(`compute.channel_port_invalid: the compute channel cannot listen on port ${String(port)}.`);
  return serveComputeChannel(services.channel, { host: options.host ?? "127.0.0.1", port });
}
