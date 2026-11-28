/** Exact counts are mandatory; overflow fails instead of dropping data. */
export function datasetCaptureInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new TypeError("capture.invalid_count");
  return value;
}
