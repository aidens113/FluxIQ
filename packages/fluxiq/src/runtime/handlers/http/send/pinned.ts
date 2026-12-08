import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import { HandOffRefusalError, type HandOffTarget } from "../address/index.ts";
import type { HandOffReply, HandOffSendRequest } from "./types.ts";

/** A resolver that answers every question with the checked IP, so the socket connects there and nowhere else. */
function pinnedLookup(target: HandOffTarget): LookupFunction {
  return (_hostname, lookupOptions, callback) => {
    if (lookupOptions.all === true) callback(null, [{ address: target.ip, family: target.family }]);
    else callback(null, target.ip, target.family);
  };
}

function tooLarge(byteLimit: number): HandOffRefusalError {
  return new HandOffRefusalError({ code: "endpoint.reply_too_large", reason: `The endpoint's answer was longer than the ${byteLimit} bytes FluxIQ reads from a handler.` });
}

/** Reads the answer's body as UTF-8, refusing it once it passes `byteLimit`. The first reason it ends for is the one reported. */
function readBounded(response: IncomingMessage, byteLimit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let ended = false;
    const fail = (error: Error): void => {
      if (ended) return;
      ended = true;
      reject(error);
      response.destroy();
    };
    const declared = Number(response.headers["content-length"]);
    if (Number.isFinite(declared) && declared > byteLimit) {
      fail(tooLarge(byteLimit));
      return;
    }
    const chunks: Buffer[] = [];
    let received = 0;
    response.on("data", (chunk: Buffer) => {
      received += chunk.byteLength;
      if (received > byteLimit) fail(tooLarge(byteLimit));
      else chunks.push(chunk);
    });
    response.on("end", () => {
      if (ended) return;
      ended = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    response.on("error", fail);
    response.on("aborted", () => fail(new Error("The endpoint's answer was cut off.")));
  });
}

/**
 * Sends one POST to a checked target over a fresh connection to its pinned IP. The URL's hostname
 * still names the server for TLS and `Host`; only the lookup is replaced. No pooled socket is
 * reused (`agent: false`), since a pooled socket's IP was never checked. A 3xx answer is refused,
 * never followed, and the body is read up to `byteLimit` as untrusted input.
 */
export function sendHandOffPinned(target: HandOffTarget, request: HandOffSendRequest, byteLimit: number): Promise<HandOffReply> {
  const send = target.url.protocol === "https:" ? httpsRequest : httpRequest;
  const body = Buffer.from(request.body, "utf8");
  const headers = { ...request.headers, "content-length": String(body.byteLength) };
  return new Promise((resolve, reject) => {
    const options = { method: "POST", headers, agent: false, lookup: pinnedLookup(target), signal: request.signal };
    const outgoing = send(target.url, options, (response) => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        response.destroy();
        reject(new HandOffRefusalError({ code: "endpoint.redirect_refused", reason: `The endpoint answered with a redirect (${status}); redirects are refused, never followed.` }));
        return;
      }
      readBounded(response, byteLimit).then((text) => resolve({ status, body: text }), reject);
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}
