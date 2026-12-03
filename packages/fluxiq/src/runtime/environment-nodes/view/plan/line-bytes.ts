const ENCODER = new TextEncoder();

/** A line's UTF-8 bytes, with the line break that ends it. */
export function environmentViewLineBytes(text: string): number {
  return ENCODER.encode(text).length + 1;
}
