import type { JsonObject, JsonValue } from "@fluxiq/contracts/core";
import type { EnvironmentView } from "@fluxiq/contracts/environment-nodes";
import type { ClientGatewayConnectionSender } from "../connection/index.ts";

/**
 * One rule of a test client's world: when `action` is done (optionally on one
 * screen, on one node, with these parameters) the client answers `data`, fails
 * with `error`, or moves to the screen `to`. The first rule that fits wins.
 */
export type TestEnvironmentTransition = {
  /** A declared action's name. */
  action: string;
  /** Only while this screen is showing. */
  from?: string;
  /** Only when the action is done on the node with this ref. */
  target?: string;
  /** Only when these non-node parameters have exactly these values. */
  params?: JsonObject;
  /** The screen the client shows next. */
  to?: string;
  /** What a data action answers. */
  data?: JsonValue;
  /** Answers the action as failed with this code. */
  error?: string;
};

export type TestEnvironmentClientOptions = {
  /** Recorded views by screen name. Secret values are dropped from each, as a real client drops them, and each is then checked against the definition when the client is made. */
  screens: Readonly<Record<string, EnvironmentView>>;
  /** The screen shown first; the first one listed when omitted. */
  start?: string;
  on: readonly TestEnvironmentTransition[];
  clientId?: string;
  name?: string;
};

/** The way out of a test client: any object with the client gateway's `send`, such as Core's in-process mock client. */
export type TestEnvironmentLink = { send: ClientGatewayConnectionSender };

/** A server message as the test client reads it: its type and payload; the envelope's other fields are ignored. */
export type TestEnvironmentServerMessage = { type: string; payload?: unknown };

/** An action the test client carried out, as it was asked. */
export type TestEnvironmentPerformed = { action: string; refs: Record<string, string>; params: JsonObject; screen: string };

export type TestEnvironmentClient = {
  readonly environmentId: string;
  /** The name of the screen showing now. */
  screen(): string;
  /** The view showing now, as it is sent: secret values dropped. */
  view(): EnvironmentView;
  /** Every action carried out, oldest first. */
  performed(): readonly TestEnvironmentPerformed[];
  /** Connects the client to a link and says hello (pass `hello: false` when the link already did). */
  attach(link: TestEnvironmentLink, options?: { hello?: boolean }): Promise<void>;
  /** Sends the view now showing as the newest view. */
  sendView(): Promise<void>;
  /** Hands the client one message from the server: it sends its view when its session is ready and answers each action command. */
  receive(message: TestEnvironmentServerMessage): Promise<void>;
};
