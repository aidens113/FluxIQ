import type { HandOffRefusal, HandOffRefusalCode } from "./types.ts";

/** Thrown when a hand-off request is refused before or instead of an answer. `code` is stable text, `message` the plain-English reason. */
export class HandOffRefusalError extends Error {
  readonly code: HandOffRefusalCode;
  readonly refusal: HandOffRefusal;

  constructor(refusal: HandOffRefusal) {
    super(refusal.reason);
    this.name = "HandOffRefusalError";
    this.code = refusal.code;
    this.refusal = refusal;
  }
}
