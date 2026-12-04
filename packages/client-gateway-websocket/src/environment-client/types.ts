import type { FluxIQServerConnection } from "@fluxiq/contracts/connection";
import type { JsonObject } from "@fluxiq/contracts/core";
import type { EnvironmentRecordingEvent, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayConnectionState, ClientGatewayConnectionTokenStorage } from "../connection/index.ts";
import type { ClientGatewayStorageArea } from "../storage-area/index.ts";
import type { FluxIQWebSocketConstructor } from "../types.ts";
import type { EnvironmentActionOutcome } from "./action-outcome.ts";

/** Sends one recorded act of a person to the server. It rejects when the environment declares no recording mapper for `eventType`. */
export type EnvironmentRecordEmit = (event: EnvironmentRecordingEvent) => Promise<void>;

export type EnvironmentClientOptions = {
  /** Where the server is and how this client proves who it is. */
  connection: FluxIQServerConnection;
  /**
   * `true` lets a plain `ws:` or `http:` address name another machine. Off by
   * default, and never allowed with an API key: such an address is then
   * refused (`environment_client.insecure_url`). The token crosses the network
   * in clear, so it is for a trusted local network only.
   */
  allowUnencryptedConnection?: boolean;
  /** The environment as it stands now. The helper checks it before it is sent. */
  capture(): EnvironmentView | Promise<EnvironmentView>;
  /**
   * Does one declared action. `refs` holds this client's own ref for each
   * node-id parameter, `params` every other parameter, already checked against
   * the action's declared parameters. A throw becomes a failed result.
   */
  perform(action: string, refs: Record<string, string>, params: JsonObject): EnvironmentActionOutcome | Promise<EnvironmentActionOutcome>;
  /**
   * Called once when the client starts, with the function that reports a
   * person's own act. May return a function that stops listening.
   */
  record?(emit: EnvironmentRecordEmit): void | (() => void);
  /** Required. A stable name for this installation, kept the same across restarts, so the server recognises the client and does not ask a person to approve it again each time it reconnects. 1 to 128 characters, no space at either end. */
  clientId: string;
  /** What a person sees this client called. */
  name?: string;
  /** Where the server's token is kept between connections; memory only when omitted. */
  tokenStorage?: ClientGatewayConnectionTokenStorage;
  /**
   * Where the client keeps the record of each command in flight, the ids it
   * received and the sessions it held (Core's command reconciliation), each
   * until Core retires it or declares it will never ask about it; memory only
   * when omitted. An area that outlives the process lets a restarted client
   * report a command it lost in flight and vouch for what it received on the
   * sessions the area recorded. For a command sent on any other session, or
   * after the area was emptied, the client says it cannot know, so Core holds
   * back any act that can last.
   */
  storage?: ClientGatewayStorageArea;
  /** Hears the reference code a person approves when the client asks to be paired. */
  onPairing?(referenceCode: string | undefined, reason: string): void;
  /** Hears a connection failure, worded for a person. */
  onError?(message: string): void;
  /** Reconnect after a drop (default true). */
  autoReconnect?: boolean;
  /** A WebSocket implementation where the platform has none. */
  WebSocketImpl?: FluxIQWebSocketConstructor;
};

export type EnvironmentClient = {
  /** Opens the connection and keeps it open until `stop`. */
  start(): Promise<void>;
  /** Closes the connection and stops listening for recorded acts. */
  stop(): Promise<void>;
  /** Captures the environment, checks it, and sends it as the newest view. Rejects with the issues when the view fails its check. */
  refresh(): Promise<void>;
  state(): ClientGatewayConnectionState;
};
