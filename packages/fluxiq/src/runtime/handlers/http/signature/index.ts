// Barrel for the hand-off signature: HMAC-SHA256 over `t + "." + body`, both ways.
export { handOffSignatureHeader } from "./sign.ts";
export { verifyHandOffSignature } from "./verify.ts";
