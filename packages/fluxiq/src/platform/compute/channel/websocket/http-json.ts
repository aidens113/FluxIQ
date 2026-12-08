import type { IncomingMessage } from "node:http";
import { computeOriginRequest } from "./origin-request.ts";
import { computeOriginTarget } from "./origin-target.ts";

/** One JSON request to the panel's origin under the same transport rules as the channel; the answer's status and parsed body. */
export async function computeHttpJson(input: { origin: string; authority: string | null; method: "GET" | "POST"; path: string; body?: unknown; bearer?: string; resolve?: (host: string) => Promise<string[]> }): Promise<{ status: number; body: unknown }> {
  const target = await computeOriginTarget(input.origin, input.authority, input.resolve);
  const payload = input.body === undefined ? null : Buffer.from(JSON.stringify(input.body), "utf8");
  const headers: Record<string, string> = { accept: "application/json" };
  if (payload !== null) headers["content-type"] = "application/json";
  if (input.bearer !== undefined) headers["authorization"] = `Bearer ${input.bearer}`;
  const request = computeOriginRequest(target, { method: input.method, path: input.path, headers });
  return new Promise((resolve, reject) => {
    request.on("response", (response: IncomingMessage) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        text += chunk;
      });
      response.on("end", () => {
        try {
          resolve({ status: response.statusCode ?? 0, body: text === "" ? null : JSON.parse(text) });
        } catch {
          reject(new Error(`The server answered ${response.statusCode ?? 0} with something other than JSON.`));
        }
      });
    });
    request.on("error", reject);
    request.end(payload ?? undefined);
  });
}
