import type { FluxNodeService } from "../../../framework/automation-service/service/fluxnode/index.ts";
import { answerFluxNodeCall } from "../answer-fluxnode-call.ts";
import { FLUXNODE_API_DEFAULTS, type FluxNodeApiOptions } from "../handler-options.ts";
import { fluxNodeEventStreamResponse } from "./event-stream-response.ts";
import type { FluxNodeCall } from "../fluxnode-call.ts";
import type { FluxNodePersonCaller } from "./person-caller.ts";
import { readRequestJsonBody } from "./read-request-json-body.ts";
import { fluxNodeRefusalResponse } from "./refusal-response.ts";

const JSON_CONTENT_TYPE = /^application\/json\s*(?:;.*)?$/iu;

export type FluxNodeRequestAnswer = {
  service: FluxNodeService;
  /** Who the call acts as: always a person the server authenticated. The open-mode owner is never granted here. */
  caller: FluxNodePersonCaller;
  options?: FluxNodeApiOptions | undefined;
  /** Asked before each streamed event; false ends the stream (the person's authority lapsed). */
  stillAllowed?: (() => Promise<boolean>) | undefined;
  /** Called once the response is produced: at once for a JSON answer or a refusal, when the stream ends for events. */
  onEnd?: (() => void) | undefined;
};

/**
 * The FluxNode HTTP API for an authenticated person, over a web-standard request: what the
 * panel's mount (`/api/fluxnode/v1/...` in the web server) answers once it knows who calls.
 * A POST must carry a JSON body, which a cross-site form cannot send. No `Access-Control-*`
 * header is ever set.
 */
export async function answerFluxNodeRequest(request: Request, input: FluxNodeRequestAnswer): Promise<Response> {
  let streaming = false;
  try {
    const maxBodyBytes = input.options?.maxBodyBytes ?? FLUXNODE_API_DEFAULTS.maxBodyBytes;
    if (request.method === "POST" && !JSON_CONTENT_TYPE.test(request.headers.get("content-type") ?? "")) {
      return fluxNodeRefusalResponse({ code: "invalid_request", message: "Send POST bodies as content-type: application/json." });
    }
    const reply = await answerFluxNodeCall(input.service, input.caller, requestCall(request), maxBodyBytes);
    if (reply.kind === "refusal") return fluxNodeRefusalResponse(reply.refusal);
    if (reply.kind === "json") return new Response(JSON.stringify(reply.body), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    streaming = true;
    return fluxNodeEventStreamResponse({
      events: reply.events,
      controller: reply.controller,
      keepAliveMs: input.options?.keepAliveMs ?? FLUXNODE_API_DEFAULTS.keepAliveMs,
      signal: request.signal,
      stillAllowed: input.stillAllowed,
      onEnd: input.onEnd
    });
  } finally {
    if (!streaming) input.onEnd?.();
  }
}

function requestCall(request: Request): FluxNodeCall {
  return {
    method: request.method,
    url: new URL(request.url),
    header: (name) => request.headers.get(name) ?? undefined,
    readBody: (limit) => readRequestJsonBody(request, limit)
  };
}
