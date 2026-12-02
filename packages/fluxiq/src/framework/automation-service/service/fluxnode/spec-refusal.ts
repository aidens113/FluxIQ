// A spec handed to the service in process is checked as the contract checks one (t1114 follow-up): the HTTP
// API parses its bodies, but a program in the same process can hand over anything, and a spec the contract
// refuses (a required field gone, such as `runtime`) must be refused in words before it is hashed or
// registered, never reach the spec hash and throw there.

import { parseFluxNodeSpec } from "@fluxiq/contracts/fluxnode";
import type { FluxNodeServiceRefusal } from "./fluxnode-service.ts";

/** Why this spec is not one, at its place in the request body; nothing when it is. */
export function fluxNodeSpecRefusal(spec: unknown): FluxNodeServiceRefusal | undefined {
  const parsed = parseFluxNodeSpec(spec);
  if (parsed.ok) return undefined;
  return { code: "invalid_spec", message: "That spec is not a FluxNode spec.", issues: parsed.issues.map((issue) => ({ ...issue, path: `/spec${issue.path}` })) };
}
