import type { JsonObject } from "@fluxiq/contracts/core";
import type { EnvironmentRecordingEvent, EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayConnectionState, ClientGatewayConnectionTokenStorage } from "../connection/index.ts";
import type { ClientGatewayStorageArea } from "../storage-area/index.ts";
import type { FluxIQWebSocketConstructor } from "../types.ts";
import type { EnvironmentActionOutcome } from "./action-outcome.ts";
import type { FluxIQServerConnection } from "./server-connection.ts";

/** Sends one recorded act of a person to the server. It rejects when the environment declares no recording mapper for `eventType`. */
export type EnvironmentRecordEmit = (event: EnvironmentRecordingEvent) => Promise<void>;

export type EnvironmentClientOptions = {
  /** Where the server is and how this client proves who it is. */
  connection: FluxIQServerConnection;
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
  /** A stable id for this client, so the server recognises it after a restart. */
  clientId?: string;
  /** What a person sees this client called. */
  name?: string;
  /** Where the server's token is kept between connections; memory only when omitted. */
  tokenStorage?: ClientGatewayConnectionTokenStorage;
  /**
   * Where the client keeps the record of each command in flight and the ids it
   * received (Core's command reconciliation), each until Core retires it;
   * memory only when omitted. Mark an area that outlives the process
   * `durable: true`: a restarted client then reports a command it lost in
   * flight and still vouches for every id it received. Without that mark the
   * client never tells Core a command sent before it started did not reach it;
   * it says it cannot know, so Core holds back any act that can last.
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
