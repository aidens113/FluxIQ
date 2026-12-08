import { request as httpRequest, type ClientRequest, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { ComputeOriginTarget } from "./origin-target.ts";

/** Starts one HTTP(S) request to a decided origin target. */
export function computeOriginRequest(target: ComputeOriginTarget, input: { method: string; path: string; headers: OutgoingHttpHeaders }): ClientRequest {
  const headers = { ...input.headers, Host: target.hostHeader };
  if (!target.secure) return httpRequest({ host: target.host, port: target.port, path: input.path, method: input.method, headers });
  const options = { host: target.host, port: target.port, path: input.path, method: input.method, headers, servername: target.servername };
  return target.ca === undefined ? httpsRequest(options) : httpsRequest({ ...options, ca: target.ca });
}
