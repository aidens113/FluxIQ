import type { FluxNodeRunEvent } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeHttpRefusal } from "./http-refusal.ts";
import type { FluxNodeBodyRead } from "./read-fluxnode-json-body.ts";

/**
 * One FluxNode API call as any server read it: Node's `http` listener (open mode) and a
 * web-standard `Request` (the panel's mount) both answer through `answerFluxNodeCall`.
 */
export type FluxNodeCall = {
  method: string;
  url: URL;
  /** One header's value, several joined by ", ", or undefined. */
  header(name: string): string | undefined;
  /** The body as JSON, stopping at `limit` bytes. */
  readBody(limit: number): Promise<FluxNodeBodyRead>;
};

/**
 * What a call is answered with, for the server to write: a JSON success, a refusal in the
 * contracts' error shape, or a run's events as a server-sent event stream that ends when
 * `controller` aborts (the client went away; the run goes on).
 */
export type FluxNodeReply =
  | { kind: "json"; body: unknown }
  | { kind: "refusal"; refusal: FluxNodeHttpRefusal }
  | { kind: "events"; events: AsyncIterable<FluxNodeRunEvent>; controller: AbortController };
