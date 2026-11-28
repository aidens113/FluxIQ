/** Bounded identifiers are metadata validation, never a bound on captured content. */
export function datasetCaptureIdentifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/u.test(value) || value === "." || value === "..") throw new TypeError("capture.invalid_identifier");
  return value;
}
