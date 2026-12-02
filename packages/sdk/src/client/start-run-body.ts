// The body of a start-run call: the request with the client settings (the connection's,
// then the run's own `context.clientSettings` over them, field by field) in
// `context.clientSettings`, checked against the contracts. A pipeline run takes no
// context, so the connection's settings do not go with it.

import type { FluxIQClientSettings } from "@fluxiq/contracts/connection";
import { parseFluxNodeRunRequest, type FluxNodeRunRequest, type FluxNodeRunRequestInput } from "@fluxiq/contracts/fluxnode";
import { checkedClientSettings } from "../connection/index.ts";
import { SdkError } from "../errors/index.ts";

/** The body that starts `request` on a connection holding `settings`. A request the contracts refuse is an `SdkError` before any call. */
export function startRunBody(request: FluxNodeRunRequestInput, settings: FluxIQClientSettings | undefined): FluxNodeRunRequest {
  let body = request;
  if (request.pipeline === undefined) {
    const asked = request.context?.clientSettings;
    const merged = checkedClientSettings(asked === undefined ? settings : { ...settings, ...asked });
    if (merged !== undefined) body = { ...request, context: { ...request.context, clientSettings: merged } };
  }
  const checked = parseFluxNodeRunRequest(body);
  if (!checked.ok) {
    const lines = checked.issues.map((issue) => `${issue.path === "" ? "(request)" : issue.path}: ${issue.message}`);
    throw new SdkError("invalid_inputs", `The run request is not valid:\n  ${lines.join("\n  ")}`, { issues: checked.issues });
  }
  return checked.value;
}
