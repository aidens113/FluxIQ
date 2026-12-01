// Parses an untrusted value into a server connection, answering with the same issue
// shape every FluxNode parser answers with.

import { z } from "zod";
import type { FluxNodeIssue, FluxNodeParseResult } from "../fluxnode/index.ts";
import { fluxIQServerConnectionSchema, type FluxIQServerConnection } from "./server-connection.ts";

function pointer(path: Array<string | number>): string {
  return path.map((step) => `/${String(step).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");
}

function issuesOf(error: z.ZodError): FluxNodeIssue[] {
  return error.issues.map((issue) => {
    const params = issue.code === z.ZodIssueCode.custom ? issue.params : undefined;
    const code = typeof params?.["code"] === "string" ? params["code"] : issue.code;
    return { path: pointer(issue.path), code, message: issue.message };
  });
}

/** The connection `value` describes, or every reason it is not one. A field given as `undefined` is left out. */
export function parseFluxIQServerConnection(value: unknown): FluxNodeParseResult<FluxIQServerConnection> {
  const parsed = fluxIQServerConnectionSchema.safeParse(value);
  if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error) };
  const connection: FluxIQServerConnection = {};
  if (parsed.data.url !== undefined) connection.url = parsed.data.url;
  if (parsed.data.credential !== undefined) connection.credential = parsed.data.credential;
  return { ok: true, value: connection };
}
