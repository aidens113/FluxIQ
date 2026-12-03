// The public key a person pastes, from `owner.pub` (`fluxiq init`) or any Ed25519 public key: PEM text,
// or the base64url SPKI DER the route takes. Private key text is refused here, before anything is sent,
// so a person who pastes the wrong half never sends it to the server.

/** The route's form of the key, or the reason it cannot be used. The server checks the key itself again. */
export function readPublicKeyText(text: string): { ok: true; publicKey: string } | { ok: false; reason: string } {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "Paste the public key first." };
  if (trimmed.startsWith("fxkey1.") || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u.test(trimmed)) {
    return { ok: false, reason: "That is a private key. Keep it to yourself and paste the public half instead (the .pub file)." };
  }
  const pem = /^-----BEGIN PUBLIC KEY-----([\s\S]*?)-----END PUBLIC KEY-----$/u.exec(trimmed);
  const body = (pem ? pem[1] ?? "" : trimmed).replace(/\s+/gu, "");
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/u.test(body)) return { ok: false, reason: "That is not a public key. Paste the whole of the .pub file, including its BEGIN and END lines." };
  const publicKey = body.replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
  // An Ed25519 SPKI DER is 44 bytes, which is 59 base64url characters.
  if (publicKey.length !== 59) return { ok: false, reason: "That is not an Ed25519 public key. FluxIQ API keys are Ed25519, as `fluxiq init` makes them." };
  return { ok: true, publicKey };
}
