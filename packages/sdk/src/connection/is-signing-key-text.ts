// A FluxIQ signing key is a private key: PEM text, or the one-line `fxkey1.` form. It
// proves itself by signing and must never be sent, so it is told apart from a bearer key.

/** True when `key` is a private signing key rather than a key that is sent as it is. */
export function isSigningKeyText(key: string): boolean {
  const text = key.trim();
  return text.startsWith("fxkey1.") || /^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u.test(text);
}
