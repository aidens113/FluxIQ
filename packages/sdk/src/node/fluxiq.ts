// The Node entry's `FluxIQ`: the browser-safe client, connected with the Node
// conveniences (the credential chain and signing keys) as well as every server
// connection the browser-safe entry takes.

import { FluxIQ as FluxIQClient } from "../client/index.ts";
import type { ConnectOptions } from "./connect-options.ts";
import { createLocalConnection } from "./local-client.ts";
import type { LocalFluxIQ, LocalFluxIQOptions } from "./local-types.ts";
import { nodeLink } from "./node-link.ts";

/** A connection to a FluxIQ server from Node. Make one with `FluxIQ.connect()` or `FluxIQ.local()`. */
export class FluxIQ extends FluxIQClient {
  /**
   * Finds the server and the credential and proves a signing key once, so a broken key or an unreachable server
   * fails here. A `credential` is used as given. Otherwise the chain: an explicit `apiKey`, `keyFile` or `profile`,
   * `FLUXIQ_KEY` or `FLUXIQ_KEY_FILE`, `FLUXIQ_KEY_PROFILE`, a profile named in `fluxiq.config.json`, the `[default]`
   * profile of `~/.fluxiq/credentials`, and otherwise open mode (a local engine only).
   */
  static override async connect(options: ConnectOptions = {}): Promise<FluxIQ> {
    return new FluxIQ(await nodeLink(options));
  }

  /** Starts an embedded local FluxIQ engine in-process with zero panel or daemon, connected over loopback HTTP. */
  static async local(options?: LocalFluxIQOptions): Promise<LocalFluxIQ> {
    return await createLocalConnection(options);
  }
}
