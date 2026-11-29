/** Canonical base64 validation without Node globals or UTF-8 decoding. */
export function captureReadbackBase64Length(value: unknown): number | undefined {
  if (typeof value !== "string" || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(value)) return undefined;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  if (padding && (alphabet.indexOf(value[value.length - padding - 1]!) & (padding === 2 ? 15 : 3)) !== 0) return undefined;
  return value.length / 4 * 3 - padding;
}
