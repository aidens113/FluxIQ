import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import type { AutomationStudioHandOffs } from "../hand-offs/index.ts";
import { readAutomationStudioHandOffOutcomePath } from "./path.ts";
import { settleAutomationStudioHandOff } from "./settle.ts";

/** The bytes of a callback body read; a callback is a small JSON object, so this guards untrusted input and cuts nothing. */
const CALLBACK_BODY_BYTE_LIMIT = 16 * 1024;

/** The body as text, or `undefined` once it passes the bound (the rest is not read). */
async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let received = 0;
  for await (const chunk of request) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    received += bytes.byteLength;
    if (received > CALLBACK_BODY_BYTE_LIMIT) return undefined;
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function headerText(value: string | string[] | undefined): string | null {
  if (value === undefined) return null;
  return Array.isArray(value) ? value.join(", ") : value;
}

function reply(response: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...extra });
  response.end(JSON.stringify(body));
}

async function answer(handOffs: AutomationStudioHandOffs, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const handOffId = readAutomationStudioHandOffOutcomePath(request.url ?? "/");
  if (handOffId === null) return reply(response, 404, { error: "Not found." });
  if (request.method !== "POST") return reply(response, 405, { error: "Method not allowed." }, { allow: "POST" });
  const rawBody = await readBody(request);
  if (rawBody === undefined) return reply(response, 413, { error: "The body is larger than a hand-off answer can be." }, { connection: "close" });
  const settled = settleAutomationStudioHandOff(handOffs, {
    handOffId,
    authorization: headerText(request.headers.authorization),
    signature: headerText(request.headers["fluxiq-signature"]),
    rawBody
  });
  reply(response, settled.status, settled.body);
}

/**
 * A thin Node listener for `POST /api/handlers/v1/hand-offs/{handOffId}/outcome`: it reads the
 * body (bounded), hands it to `settleAutomationStudioHandOff`, and answers JSON. Authenticated by
 * the hand-off's own token and signature, not by a session or IAM. Any other path is 404.
 */
export function automationStudioHandOffOutcomeListener(handOffs: AutomationStudioHandOffs): RequestListener {
  return (request, response) => {
    answer(handOffs, request, response).catch((error: unknown) => {
      console.error("[FluxIQ] A hand-off callback could not be answered:", error);
      reply(response, 500, { error: "FluxIQ could not answer this callback." });
    });
  };
}
