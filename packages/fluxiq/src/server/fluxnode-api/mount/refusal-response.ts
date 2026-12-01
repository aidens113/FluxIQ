import { FLUXNODE_ERROR_HTTP_STATUS, type FluxNodeErrorBody } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeHttpRefusal } from "../http-refusal.ts";

/** A refused call as a web-standard response, in the contracts' error body shape. Never sets an Access-Control header. */
export function fluxNodeRefusalResponse(refusal: FluxNodeHttpRefusal): Response {
  const body: FluxNodeErrorBody = {
    error: {
      code: refusal.code,
      message: refusal.message,
      ...(refusal.issues && refusal.issues.length > 0 ? { issues: refusal.issues.slice(0, 200) } : {})
    }
  };
  return new Response(JSON.stringify(body), {
    status: refusal.status ?? FLUXNODE_ERROR_HTTP_STATUS[refusal.code],
    headers: { "content-type": "application/json", "cache-control": "no-store", ...refusal.headers }
  });
}
