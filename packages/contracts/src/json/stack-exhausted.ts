/** Whether an error says that calls were nested deeper than the engine's stack goes: what one that calls itself per level answers on too deep a value. */
export function isStackExhausted(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "InternalError" || (error instanceof RangeError && /call stack/iu.test(error.message));
}
