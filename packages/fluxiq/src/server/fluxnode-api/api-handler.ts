import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { FluxNodeService } from "../../framework/automation-service/service/fluxnode/index.ts";
import { answerFluxNodeCall } from "./answer-fluxnode-call.ts";
import { checkOpenModeGuards } from "./check-open-mode-guards.ts";
import type { FluxNodeCall } from "./fluxnode-call.ts";
import { FLUXNODE_API_DEFAULTS, type FluxNodeApiOptions } from "./handler-options.ts";
import { FLUXNODE_OPEN_MODE_CALLER } from "./open-mode-caller.ts";
import { readFluxNodeJsonBody } from "./read-fluxnode-json-body.ts";
import { streamFluxNodeEvents } from "./stream-fluxnode-events.ts";
import { writeFluxNodeJson } from "./write-fluxnode-json.ts";
import { writeFluxNodeRefusal } from "./write-fluxnode-refusal.ts";

/**
 * The FluxNode HTTP API (`/api/fluxnode/v1`) in open mode: one Node handler for every path
 * under the base, calling `service` as the open-mode caller. The open-mode guards run first,
 * on every call; no `Access-Control-*` header is ever sent. The headless listener mounts it
 * for paths under `FLUXNODE_API_BASE_PATH`. The panel's mount for signed-in people is
 * `answerFluxNodeRequest`, which never grants the open-mode caller.
 */
export function fluxNodeApiHandler(service: FluxNodeService, options: FluxNodeApiOptions = {}): RequestListener {
  const maxBodyBytes = options.maxBodyBytes ?? FLUXNODE_API_DEFAULTS.maxBodyBytes;
  const keepAliveMs = options.keepAliveMs ?? FLUXNODE_API_DEFAULTS.keepAliveMs;
  return (request, response) => {
    void handle(service, request, response, maxBodyBytes, keepAliveMs).catch((error: unknown) => {
      console.error("[FluxIQ] The FluxNode API could not answer a request:", error);
      writeFluxNodeRefusal(response, { code: "internal", message: "FluxIQ could not answer this request." });
    });
  };
}

async function handle(service: FluxNodeService, request: IncomingMessage, response: ServerResponse, maxBodyBytes: number, keepAliveMs: number): Promise<void> {
  const guard = checkOpenModeGuards(request);
  if (guard) return writeFluxNodeRefusal(response, guard);
  const reply = await answerFluxNodeCall(service, FLUXNODE_OPEN_MODE_CALLER, nodeCall(request), maxBodyBytes);
  if (reply.kind === "refusal") return writeFluxNodeRefusal(response, reply.refusal);
  if (reply.kind === "json") return writeFluxNodeJson(response, 200, reply.body);
  return streamFluxNodeEvents(response, reply.events, reply.controller, keepAliveMs);
}

function nodeCall(request: IncomingMessage): FluxNodeCall {
  return {
    method: request.method ?? "GET",
    url: new URL(request.url ?? "/", "http://127.0.0.1"),
    header: (name) => {
      const value = request.headers[name.toLowerCase()];
      if (value === undefined) return undefined;
      return Array.isArray(value) ? value.join(", ") : value;
    },
    readBody: (limit) => readFluxNodeJsonBody(request, limit)
  };
}
